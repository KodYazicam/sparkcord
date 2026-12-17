import { statSync } from "node:fs";
import { loadCommands } from "./loaders/files.js";
import { CommandRegistry } from "./handlers/registry.js";
import { isKnownPermission } from "./utils/discord-permissions.js";
import { isDiscordLocale } from "./utils/locales.js";
import type { CommandDefinition, CommandOption } from "./types.js";

export interface ValidationIssue {
  path: string;
  message: string;
}

/**
 * Discord's cap on CHAT_INPUT commands per scope (global or one guild).
 * Exceeding any per-type cap rejects the whole bulk overwrite, so no command
 * is registered.
 */
export const MAX_SLASH_COMMANDS = 100;
/** Discord's per-scope cap on USER context menu commands. */
export const MAX_USER_COMMANDS = 15;
/** Discord's per-scope cap on MESSAGE context menu commands. */
export const MAX_MESSAGE_COMMANDS = 15;

/** How many application commands of each Discord type a payload holds. */
export interface CommandTypeCounts {
  chat: number;
  user: number;
  message: number;
}

/**
 * Discord caps each command type separately (100 CHAT_INPUT, 15 USER and
 * 15 MESSAGE per scope), not their sum. Returns one message per exceeded type.
 */
export function commandLimitIssues(counts: CommandTypeCounts): string[] {
  const issues: string[] = [];
  if (counts.chat > MAX_SLASH_COMMANDS) {
    issues.push(
      `${counts.chat} CHAT_INPUT commands found, but Discord allows at most ${MAX_SLASH_COMMANDS} per scope; mark some commands kind: "prefix" or remove them`,
    );
  }
  if (counts.user > MAX_USER_COMMANDS) {
    issues.push(
      `${counts.user} USER commands found, but Discord allows at most ${MAX_USER_COMMANDS} per scope; remove some commands`,
    );
  }
  if (counts.message > MAX_MESSAGE_COMMANDS) {
    issues.push(
      `${counts.message} MESSAGE commands found, but Discord allows at most ${MAX_MESSAGE_COMMANDS} per scope; remove some commands`,
    );
  }
  return issues;
}

// Aliases are a sparkcord-only prefix shortcut and are never sent to Discord,
// so they keep the simple ASCII form the prefix parser and docs describe.
const ALIAS_PATTERN = /^[a-z0-9_-]{1,32}$/;
// Discord's name rule for CHAT_INPUT command names, their options and every
// `name_localizations` value: letters, numbers, Devanagari, Thai, "-", "_" and
// U+02BC, 1-32 characters, and lowercase whenever a lowercase variant exists.
// https://discord.com/developers/docs/interactions/application-commands#application-command-object-application-command-naming
const DISCORD_NAME_PATTERN = /^[-_\u02BC\p{L}\p{N}\p{sc=Deva}\p{sc=Thai}]{1,32}$/u;
const OPTION_TYPES = new Set([
  "string",
  "integer",
  "boolean",
  "user",
  "channel",
  "role",
  "mentionable",
  "number",
  "attachment",
  "subcommand",
  "subcommandGroup",
]);
// Discord's application-command limits. Violating any of them makes
// commands.set() fail with 50035 and silently drops every command, so
// validate must catch them before the bot starts.
const CHOICE_TYPES = new Set(["string", "integer", "number"]);
// Discord rejects autocomplete on any other option type.
const AUTOCOMPLETE_TYPES = new Set(["string", "integer", "number"]);
const MAX_OPTIONS = 25;
const MAX_CHOICES = 25;
const MAX_TEXT = 100;
// Discord allows at most two levels of nesting (a subcommand, or a group with
// subcommands). Anything deeper is already reported as invalid, so this
// generous cap only keeps a malformed or cyclic tree from recursing until the
// stack overflows. It is a safety limit, not a Discord rule.
const MAX_OPTION_DEPTH = 8;
// Discord's cap on a string option's max_length; min_length shares the range.
const MAX_LENGTH = 6000;
// Discord caps the combined name, description and value characters of one
// chat-input command (its options, subcommands and choices included) at 8000.
// Only the longest localization of each field counts, the default included.
const MAX_COMMAND_TOTAL = 8000;
// Discord types each choice value after the option type. INTEGER accepts only
// whole numbers in the safe-integer range; NUMBER accepts any double within
// ±2^53 (the boundary itself is allowed, unlike for INTEGER).
const MIN_INTEGER = Number.MIN_SAFE_INTEGER;
const MAX_INTEGER = Number.MAX_SAFE_INTEGER;
const MAX_NUMBER = 2 ** 53;
// Discord's channel type numbers (guild text/voice/category, DM, threads,
// stage, directory, forum, media). A channel option may restrict its picker to
// a subset; anything else makes commands.set() reject the payload.
const CHANNEL_TYPES = new Set([0, 1, 2, 3, 4, 5, 10, 11, 12, 13, 14, 15, 16]);
// Interaction contexts Discord accepts in `contexts` and the installation
// contexts it accepts in `integration_types`.
const CONTEXTS = new Set(["guild", "botDm", "privateChannel"]);
const INTEGRATION_TYPES = new Set(["guildInstall", "userInstall"]);
// Contexts that only exist outside a guild, where guild permissions do not.
const DM_CONTEXTS = new Set(["botDm", "privateChannel"]);

/**
 * Formats a value for an issue message without ever throwing. Command modules
 * are untyped .js, so a BigInt, a cycle, or an object with a hostile toJSON can
 * reach here; `JSON.stringify` would abort the whole validate run instead of
 * reporting one issue.
 */
function show(value: unknown): string {
  try {
    return JSON.stringify(value) ?? String(value);
  } catch {
    try {
      return String(value);
    } catch {
      return Object.prototype.toString.call(value);
    }
  }
}

/**
 * Formats a thrown value for an issue message without ever throwing itself.
 * Command modules are untyped .js: they can throw null, undefined, a symbol,
 * or an object with a hostile toString, and the catch block must still report.
 */
function describeError(error: unknown): string {
  try {
    if (error instanceof Error) return error.message || error.name || "unknown error";
    return String(error) || "unknown error";
  } catch {
    return "unknown error";
  }
}

/**
 * Discord's name rule: the documented character set plus the lowercase
 * requirement ("if there is a lowercase variant of any letters used, you must
 * use those"). Command names, option names and every localized name share it;
 * USER/MESSAGE command names are free-form titles instead.
 */
function isDiscordName(value: string): boolean {
  return DISCORD_NAME_PATTERN.test(value) && value === value.toLowerCase();
}

/**
 * Checks one `nameLocalizations` / `descriptionLocalizations` map.
 *
 * Discord accepts only its fixed locale codes, each mapped to a non-empty
 * string no longer than the field it localizes (32 for a name, 100 for a
 * description). An unknown code or a non-string value would make the bulk
 * registration fail with 50035, so it is reported per command file.
 */
function checkLocalizations(
  value: unknown,
  path: string,
  where: string,
  field: "nameLocalizations" | "descriptionLocalizations",
  maxLength: number,
  issues: ValidationIssue[],
  requireNameShape = false,
): void {
  if (value === undefined) return;
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    issues.push({
      path,
      message: `${where} ${field} must be an object mapping Discord locale codes to strings`,
    });
    return;
  }
  for (const [locale, text] of Object.entries(value)) {
    if (!isDiscordLocale(locale)) {
      issues.push({ path, message: `${where} ${field} has unknown Discord locale ${show(locale)}` });
      continue;
    }
    if (typeof text !== "string") {
      issues.push({
        path,
        message: `${where} ${field}[${locale}] must be a string (got ${show(text)})`,
      });
      continue;
    }
    if (!text || text.length > maxLength) {
      issues.push({
        path,
        message: `${where} ${field}[${locale}] must be 1-${maxLength} characters (got ${text.length})`,
      });
      continue;
    }
    if (requireNameShape && !isDiscordName(text)) {
      issues.push({
        path,
        message: `${where} ${field}[${locale}] must be a Discord name: 1-32 lowercase letters, numbers, "-", "_" or "ʼ"`,
      });
    }
  }
}

function choiceValueProblem(
  type: "string" | "integer" | "number",
  value: string | number | undefined,
): string | null {
  if (type === "string") {
    return typeof value === "string" ? null : "must be a string because the option type is string";
  }
  if (type === "integer") {
    const whole =
      typeof value === "number" &&
      Number.isInteger(value) &&
      value >= MIN_INTEGER &&
      value <= MAX_INTEGER;
    return whole ? null : `must be a whole number within ${MIN_INTEGER}..${MAX_INTEGER} because the option type is integer`;
  }
  return typeof value === "number" && Number.isFinite(value) && Math.abs(value) <= MAX_NUMBER
    ? null
    : "must be a number within -2^53..2^53 because the option type is number";
}

function checkOption(
  option: CommandOption,
  path: string,
  issues: ValidationIssue[],
  depth = 0,
  ancestors: Set<object> = new Set(),
): void {
  const where = `${path} option ${show(option?.name ?? "")}`;
  if (!option || typeof option !== "object") {
    issues.push({ path, message: "option entry is not an object" });
    return;
  }
  // A definition built in code can point back at one of its own ancestors.
  // Recursing into it would overflow the stack and abort the whole validate
  // run, so report the cycle and stop descending this branch instead. Only the
  // current path counts: the same option object in two sibling branches is a
  // shared subtree, not a cycle.
  if (ancestors.has(option)) {
    issues.push({ path, message: `${where} option tree contains a cycle` });
    return;
  }
  if (depth > MAX_OPTION_DEPTH) {
    issues.push({ path, message: `${where} is nested too deeply` });
    return;
  }
  const nameMessage = `${where} needs a Discord name of 1-32 lowercase letters, numbers, "-", "_" or "ʼ"`;
  if (typeof option.name !== "string") {
    issues.push({
      path,
      message: option.name ? `${where} name must be a string (got ${show(option.name)})` : nameMessage,
    });
  } else if (!option.name || !isDiscordName(option.name)) {
    issues.push({ path, message: nameMessage });
  }
  if (typeof option.description !== "string") {
    issues.push({
      path,
      message: option.description
        ? `${where} description must be a string (got ${show(option.description)})`
        : `${where} needs a description`,
    });
  } else if (!option.description) {
    issues.push({ path, message: `${where} needs a description` });
  } else if (option.description.length > MAX_TEXT) {
    issues.push({
      path,
      message: `${where} description is ${option.description.length} chars; Discord allows at most ${MAX_TEXT}`,
    });
  }
  checkLocalizations(option.nameLocalizations, path, where, "nameLocalizations", 32, issues, true);
  checkLocalizations(
    option.descriptionLocalizations,
    path,
    where,
    "descriptionLocalizations",
    MAX_TEXT,
    issues,
  );
  if (option.type !== undefined && !OPTION_TYPES.has(option.type)) {
    issues.push({
      path,
      message: `${where} has unknown type ${show(option.type)} (allowed: ${[...OPTION_TYPES].join(", ")})`,
    });
  }
  if (option.type === "subcommand" || option.type === "subcommandGroup") {
    ancestors.add(option);
    try {
      checkSubcommandOption(option, path, issues, depth, where, ancestors);
    } finally {
      ancestors.delete(option);
    }
    return;
  }
  if (option.options !== undefined) {
    issues.push({ path, message: `${where} only subcommands can nest options` });
  }
  if (option.required !== undefined && typeof option.required !== "boolean") {
    issues.push({
      path,
      message: `${where} required must be a boolean (got ${typeof option.required})`,
    });
  }
  if (option.autocomplete !== undefined) {
    if (typeof option.autocomplete !== "boolean") {
      issues.push({ path, message: `${where} autocomplete must be a boolean` });
    } else if (option.autocomplete) {
      const type = option.type ?? "string";
      if (!AUTOCOMPLETE_TYPES.has(type)) {
        issues.push({
          path,
          message: `${where} cannot autocomplete a ${type} option; Discord only allows autocomplete on string, integer, and number options`,
        });
      }
      if (option.choices !== undefined) {
        issues.push({
          path,
          message: `${where} cannot set both autocomplete and choices; Discord rejects the command`,
        });
      }
    }
  }
  // Discord's min/max value and length bounds. A constraint on the wrong
  // option type, a non-numeric bound, or min > max makes commands.set() fail
  // with 50035 and drops every command, so each is reported per option here.
  const optionType = option.type ?? "string";
  const bounds: Array<{ field: "minValue" | "maxValue" | "minLength" | "maxLength"; value: unknown }> = [
    { field: "minValue", value: option.minValue },
    { field: "maxValue", value: option.maxValue },
    { field: "minLength", value: option.minLength },
    { field: "maxLength", value: option.maxLength },
  ];
  for (const { field, value } of bounds) {
    if (value === undefined) continue;
    const numeric = field === "minValue" || field === "maxValue";
    if (typeof value !== "number" || !Number.isFinite(value)) {
      issues.push({ path, message: `${where} ${field} must be a finite number (got ${show(value)})` });
      continue;
    }
    if (numeric && optionType !== "integer" && optionType !== "number") {
      issues.push({
        path,
        message: `${where} ${field} is only allowed on integer and number options`,
      });
      continue;
    }
    if (!numeric && optionType !== "string") {
      issues.push({ path, message: `${where} ${field} is only allowed on string options` });
      continue;
    }
    if (numeric) {
      // NUMBER allows the ±2^53 boundary itself; INTEGER stops one below it.
      const limit = optionType === "integer" ? MAX_INTEGER : MAX_NUMBER;
      if (value < -limit || value > limit) {
        issues.push({
          path,
          message: `${where} ${field} must be within ${-limit}..${limit} (got ${value})`,
        });
      }
      if (optionType === "integer" && !Number.isInteger(value)) {
        issues.push({
          path,
          message: `${where} ${field} must be a whole number because the option type is integer (got ${value})`,
        });
      }
      continue;
    }
    if (!Number.isInteger(value) || value < 0) {
      issues.push({ path, message: `${where} ${field} must be a non-negative whole number (got ${value})` });
    } else if (value > MAX_LENGTH) {
      // Discord caps both ends of a string option at 6000: min_length shares
      // max_length's range, so a minLength above it is rejected too.
      issues.push({ path, message: `${where} ${field} must be at most ${MAX_LENGTH} (got ${value})` });
    } else if (field === "maxLength" && value < 1) {
      // max_length is 1..6000: 0 would leave no acceptable value.
      issues.push({ path, message: `${where} maxLength must be at least 1 (got ${value})` });
    }
  }
  if (
    typeof option.minValue === "number" &&
    typeof option.maxValue === "number" &&
    option.minValue > option.maxValue
  ) {
    issues.push({
      path,
      message: `${where} minValue (${option.minValue}) must not exceed maxValue (${option.maxValue})`,
    });
  }
  if (
    typeof option.minLength === "number" &&
    typeof option.maxLength === "number" &&
    option.minLength > option.maxLength
  ) {
    issues.push({
      path,
      message: `${where} minLength (${option.minLength}) must not exceed maxLength (${option.maxLength})`,
    });
  }
  // Discord only accepts channel_types on a CHANNEL option, and an empty list
  // would hide every channel from the picker.
  if (option.channelTypes !== undefined) {
    if (optionType !== "channel") {
      issues.push({ path, message: `${where} channelTypes is only allowed on channel options` });
    } else if (!Array.isArray(option.channelTypes)) {
      issues.push({
        path,
        message: `${where} channelTypes must be an array of Discord channel type numbers`,
      });
    } else if (!option.channelTypes.length) {
      issues.push({ path, message: `${where} channelTypes must list at least one channel type` });
    } else {
      for (const value of option.channelTypes) {
        if (typeof value !== "number" || !Number.isInteger(value) || !CHANNEL_TYPES.has(value)) {
          issues.push({
            path,
            message: `${where} channelTypes has unknown channel type ${show(value)} (allowed: ${[...CHANNEL_TYPES].join(", ")})`,
          });
        }
      }
    }
  }
  if (option.choices === undefined) return;
  if (!Array.isArray(option.choices)) {
    issues.push({ path, message: `${where} choices must be an array` });
    return;
  }
  if (option.choices.length > MAX_CHOICES) {
    issues.push({
      path,
      message: `${where} has ${option.choices.length} choices; Discord allows at most ${MAX_CHOICES}`,
    });
  }
  if (option.type !== undefined && OPTION_TYPES.has(option.type) && !CHOICE_TYPES.has(option.type)) {
    issues.push({
      path,
      message: `${where} cannot carry choices: Discord only allows them on string, integer, and number options`,
    });
  }
  for (const choice of option.choices) {
    if (typeof choice?.name !== "string" || !choice.name) {
      issues.push({ path, message: `${where} has a choice without a name` });
    } else if (choice.name.length > MAX_TEXT) {
      issues.push({
        path,
        message: `${where} has a choice name of ${choice.name.length} chars; Discord allows at most ${MAX_TEXT}`,
      });
    }
    // Choice names are display text, not command names: any 1-100 chars per
    // locale, the same length Discord allows for the canonical name.
    checkLocalizations(
      choice?.nameLocalizations,
      path,
      `${where} choice ${show(choice?.name ?? "")}`,
      "nameLocalizations",
      MAX_TEXT,
      issues,
    );
    if (typeof choice?.value !== "string" && typeof choice?.value !== "number") {
      issues.push({ path, message: `${where} has a choice value that is not a string or number` });
    } else if (typeof choice.value === "string" && (!choice.value || choice.value.length > MAX_TEXT)) {
      // A string choice value is 1..100 characters: an empty value is rejected
      // by Discord just like an overlong one.
      issues.push({
        path,
        message: `${where} has a choice value of ${choice.value.length} chars; Discord allows 1-${MAX_TEXT}`,
      });
    }
    const type = option.type ?? "string";
    if (CHOICE_TYPES.has(type)) {
      const problem = choiceValueProblem(type as "string" | "integer" | "number", choice?.value);
      if (problem) {
        issues.push({
          path,
          message: `${where} choice ${show(choice?.name ?? "")} ${problem}`,
        });
      }
    }
  }
}

/**
 * Discord only allows two levels of nesting: a top-level subcommand, or a
 * top-level group containing subcommands. Everything else (a group inside a
 * subcommand, a subcommand inside a subcommand) is rejected by the API.
 */
function checkSubcommandOption(
  option: CommandOption,
  path: string,
  issues: ValidationIssue[],
  depth: number,
  where: string,
  ancestors: Set<object>,
): void {
  if (option.type === "subcommandGroup" && depth > 0) {
    issues.push({ path, message: `${where} subcommand groups are only allowed at the top level` });
  }
  if (option.type === "subcommand" && depth > 1) {
    issues.push({ path, message: `${where} subcommands cannot be nested inside another subcommand` });
  }
  if (option.required !== undefined) {
    issues.push({
      path,
      message: `${where} subcommands cannot be required; Discord always treats them as optional`,
    });
  }
  if (option.choices !== undefined) {
    issues.push({ path, message: `${where} subcommands cannot have choices` });
  }
  if (option.autocomplete !== undefined) {
    issues.push({ path, message: `${where} subcommands cannot have autocomplete` });
  }
  for (const field of ["minValue", "maxValue", "minLength", "maxLength"] as const) {
    if (option[field] !== undefined) {
      issues.push({ path, message: `${where} subcommands cannot have ${field}` });
    }
  }
  if (option.channelTypes !== undefined) {
    issues.push({ path, message: `${where} subcommands cannot have channelTypes` });
  }
  const children: unknown = option.options;
  if (children === undefined) {
    if (option.type === "subcommandGroup") {
      issues.push({ path, message: `${where} subcommand group needs at least one subcommand` });
    }
    return;
  }
  if (!Array.isArray(children)) {
    issues.push({ path, message: `${where} options must be an array` });
    return;
  }
  if (option.type === "subcommandGroup") {
    if (!children.length) {
      issues.push({ path, message: `${where} subcommand group needs at least one subcommand` });
    }
    for (const child of children) {
      if (child?.type !== "subcommand") {
        issues.push({
          path,
          message: `${where} subcommand groups may only contain subcommands (got ${show(child?.type ?? "string")})`,
        });
      }
    }
  } else if (children.some((child) => child?.type === "subcommand" || child?.type === "subcommandGroup")) {
    // Depth alone cannot catch this: a subcommand inside a subcommand sits at
    // the same depth as one inside a group, and only the group is legal.
    issues.push({ path, message: `${where} subcommands cannot contain other subcommands` });
  }
  checkOptions(children, path, issues, depth + 1, ancestors);
}

function checkOptions(
  options: unknown,
  path: string,
  issues: ValidationIssue[],
  depth: number,
  ancestors: Set<object> = new Set(),
): void {
  if (!Array.isArray(options)) {
    issues.push({ path, message: "options must be an array" });
    return;
  }
  if (options.length > MAX_OPTIONS) {
    issues.push({
      path,
      message: `${depth ? "subcommand has" : "command has"} ${options.length} options; Discord allows at most ${MAX_OPTIONS}`,
    });
  }
  // Discord rejects the whole payload when a required option follows an
  // optional one, so report every offender instead of the first.
  let sawOptional = false;
  // Discord requires option names to be unique within one command.
  const seenOptionNames = new Set<string>();
  let sawSubcommand = false;
  let sawPlain = false;
  for (const option of options) {
    checkOption(option, path, issues, depth, ancestors);
    if (typeof option?.name === "string" && option.name) {
      if (seenOptionNames.has(option.name)) {
        issues.push({
          path,
          message: `option ${show(option.name)} name is duplicated; Discord requires option names to be unique within one command`,
        });
      } else {
        seenOptionNames.add(option.name);
      }
    }
    if (option?.type === "subcommand" || option?.type === "subcommandGroup") sawSubcommand = true;
    else sawPlain = true;
    if (option?.required === true) {
      if (sawOptional) {
        issues.push({
          path,
          message: `${path} option ${show(option.name ?? "")} is required but comes after an optional option; Discord requires required options first`,
        });
      }
    } else {
      sawOptional = true;
    }
  }
  if (sawSubcommand && sawPlain) {
    issues.push({
      path,
      message:
        "cannot mix subcommands with regular options at the same level; Discord renders the command as one or the other",
    });
  }
}

/**
 * Characters one field contributes to Discord's 8000-char command budget: the
 * longest of the default value and its localizations.
 */
function longestField(defaultValue: unknown, localizations: unknown): number {
  let longest = typeof defaultValue === "string" ? defaultValue.length : 0;
  if (localizations && typeof localizations === "object" && !Array.isArray(localizations)) {
    for (const value of Object.values(localizations)) {
      if (typeof value === "string" && value.length > longest) longest = value.length;
    }
  }
  return longest;
}

/**
 * Discord's 8000-character budget for one CHAT_INPUT command: the combined
 * length of every name, description and choice value across the command, its
 * options (subcommands and groups included) and choices. Numeric choice values
 * are not text and are not counted; only the longest localization of a field
 * counts, the default included.
 */
function commandTotalLength(definition: CommandDefinition): number {
  let total =
    longestField(definition.name, definition.nameLocalizations) +
    longestField(definition.description, definition.descriptionLocalizations);
  const walk = (options: unknown, ancestors: Set<object>, depth: number): void => {
    if (!Array.isArray(options) || depth > MAX_OPTION_DEPTH) return;
    for (const option of options as CommandOption[]) {
      // The same cycle guard as checkOption(): count a shared subtree once per
      // occurrence, but never follow a branch back into its own ancestor.
      if (!option || typeof option !== "object" || ancestors.has(option)) continue;
      total += longestField(option.name, option.nameLocalizations);
      total += longestField(option.description, option.descriptionLocalizations);
      if (Array.isArray(option.choices)) {
        for (const choice of option.choices) {
          if (!choice || typeof choice !== "object") continue;
          total += longestField(choice.name, choice.nameLocalizations);
          if (typeof choice.value === "string") total += choice.value.length;
        }
      }
      ancestors.add(option);
      walk(option.options, ancestors, depth + 1);
      ancestors.delete(option);
    }
  };
  walk(definition.options, new Set(), 0);
  return total;
}

/**
 * Static checks on one command definition. No Discord token, no client, no run().
 *
 * Command modules are untyped `.js` at runtime, so a definition can carry a
 * getter that throws. The checks read many fields one by one; report the
 * unreadable definition as a single issue instead of aborting the whole run.
 */
export function validateDefinition(definition: CommandDefinition, path: string): ValidationIssue[] {
  try {
    return validateDefinitionUnchecked(definition, path);
  } catch (error) {
    return [{ path, message: `could not validate command: ${describeError(error)}` }];
  }
}

function validateDefinitionUnchecked(definition: CommandDefinition, path: string): ValidationIssue[] {
  const issues: ValidationIssue[] = [];
  if (!definition || typeof definition !== "object") {
    return [{ path, message: "module must export a command object" }];
  }
  const rawType: unknown = definition.type;
  if (rawType !== undefined && rawType !== "chat" && rawType !== "user" && rawType !== "message") {
    issues.push({ path, message: `type must be chat, user, or message (got ${show(rawType)})` });
  }
  // An invalid type falls back to chat-input rules, so the definition is still
  // checked for the fields a slash command needs.
  const commandType = rawType === "user" || rawType === "message" ? rawType : "chat";
  const isContextMenu = commandType !== "chat";
  const nameMessage = `name must be a Discord name of 1-32 lowercase letters, numbers, "-", "_" or "ʼ" (got ${show(definition.name)})`;
  if (typeof definition.name !== "string") {
    issues.push({
      path,
      message: definition.name ? `name must be a string (got ${show(definition.name)})` : nameMessage,
    });
  } else if (isContextMenu) {
    // Discord renders USER/MESSAGE command names as a title, so spaces and
    // capitals are allowed - unlike the lowercase CHAT_INPUT name pattern.
    if (!definition.name.trim() || definition.name.length > 32) {
      issues.push({
        path,
        message: `context menu name must be 1-32 characters (got ${definition.name.length})`,
      });
    }
  } else if (!definition.name || !isDiscordName(definition.name)) {
    issues.push({ path, message: nameMessage });
  }
  if (!isContextMenu) {
    // Discord never sends a description for a context menu command, so it is
    // only required (and only checked) for chat-input commands.
    const descriptionMessage = `description is required and must be 1-100 chars (got ${definition.description?.length ?? 0})`;
    if (typeof definition.description !== "string") {
      issues.push({
        path,
        message: definition.description
          ? `description must be a string (got ${show(definition.description)})`
          : descriptionMessage,
      });
    } else if (!definition.description || definition.description.length > 100) {
      issues.push({ path, message: descriptionMessage });
    }
  }
  const commandWhere = `command ${show(definition.name ?? "")}`;
  // Context menu names are free-form titles, so only chat-input names follow
  // Discord's command-name shape.
  checkLocalizations(
    definition.nameLocalizations,
    path,
    commandWhere,
    "nameLocalizations",
    32,
    issues,
    !isContextMenu,
  );
  if (isContextMenu) {
    // Discord has no description for USER/MESSAGE commands, so localized
    // descriptions would be rejected by the API. An empty map is harmless:
    // the payload builder never sends one.
    const localizations: unknown = definition.descriptionLocalizations;
    if (localizations !== undefined) {
      if (!localizations || typeof localizations !== "object" || Array.isArray(localizations)) {
        issues.push({
          path,
          message: "descriptionLocalizations must be an object mapping Discord locale codes to strings",
        });
      } else if (Object.keys(localizations).length) {
        issues.push({
          path,
          message:
            "context menu commands cannot have descriptionLocalizations: Discord never shows a description for them",
        });
      }
    }
  } else {
    checkLocalizations(
      definition.descriptionLocalizations,
      path,
      commandWhere,
      "descriptionLocalizations",
      MAX_TEXT,
      issues,
    );
  }
  if (definition.kind !== undefined && !["slash", "prefix", "both"].includes(definition.kind)) {
    issues.push({ path, message: `kind must be slash, prefix, or both (got ${show(definition.kind)})` });
  } else if (isContextMenu && definition.kind === "prefix") {
    issues.push({ path, message: "context menu commands are slash-only; kind cannot be prefix" });
  }
  if (definition.cooldown !== undefined && (!Number.isFinite(definition.cooldown) || definition.cooldown <= 0)) {
    issues.push({ path, message: `cooldown must be a positive number of seconds (got ${show(definition.cooldown)})` });
  }
  if (definition.cooldownScope !== undefined && !["user", "guild", "channel"].includes(definition.cooldownScope)) {
    issues.push({
      path,
      message: `cooldownScope must be user, guild, or channel (got ${show(definition.cooldownScope)})`,
    });
  }
  if (definition.guildOnly !== undefined && typeof definition.guildOnly !== "boolean") {
    issues.push({ path, message: "guildOnly must be a boolean" });
  }
  if (definition.ownerOnly !== undefined && typeof definition.ownerOnly !== "boolean") {
    issues.push({ path, message: "ownerOnly must be a boolean" });
  }
  // Discord only accepts nsfw on CHAT_INPUT commands. A false value on a
  // context menu is harmless (the payload never sends it), but true would be
  // silently dropped, so report it instead.
  if (definition.nsfw !== undefined && typeof definition.nsfw !== "boolean") {
    issues.push({ path, message: "nsfw must be a boolean" });
  } else if (isContextMenu && definition.nsfw === true) {
    issues.push({
      path,
      message: "nsfw is only available for chat-input commands; Discord ignores it on context menu commands",
    });
  }
  // `contexts` supersedes `dm_permission`. Discord rejects an empty or
  // duplicated list, and a DM context combined with a gate the runtime only
  // applies inside a guild would show a command that can never run there.
  if (definition.contexts !== undefined) {
    if (!Array.isArray(definition.contexts)) {
      issues.push({
        path,
        message: 'contexts must be an array of "guild", "botDm" or "privateChannel"',
      });
    } else if (!definition.contexts.length) {
      issues.push({
        path,
        message: "contexts must list at least one context; Discord rejects an empty array",
      });
    } else {
      const seen = new Set<unknown>();
      for (const context of definition.contexts) {
        if (typeof context !== "string" || !CONTEXTS.has(context)) {
          issues.push({
            path,
            message: `unknown context ${show(context)} (allowed: guild, botDm, privateChannel)`,
          });
        } else if (seen.has(context)) {
          issues.push({ path, message: `context ${show(context)} is duplicated` });
        }
        seen.add(context);
      }
      const dmContexts = definition.contexts.filter(
        (context) => typeof context === "string" && DM_CONTEXTS.has(context),
      );
      if (dmContexts.length && definition.guildOnly === true) {
        issues.push({
          path,
          message: `contexts ${dmContexts.map(show).join(", ")} include a DM context but guildOnly is true; the command would always be denied there`,
        });
      }
      const guildOnlyGate =
        (Array.isArray(definition.permissions) && definition.permissions.length > 0) ||
        (Array.isArray(definition.botPermissions) && definition.botPermissions.length > 0);
      if (dmContexts.length && guildOnlyGate) {
        issues.push({
          path,
          message: `contexts ${dmContexts.map(show).join(", ")} include a DM context but permissions are guild-only; the command would always be denied there`,
        });
      }
    }
  }
  if (definition.integrationTypes !== undefined) {
    if (!Array.isArray(definition.integrationTypes)) {
      issues.push({
        path,
        message: 'integrationTypes must be an array of "guildInstall" or "userInstall"',
      });
    } else if (!definition.integrationTypes.length) {
      issues.push({
        path,
        message: "integrationTypes must list at least one type; Discord rejects an empty array",
      });
    } else {
      const seen = new Set<unknown>();
      for (const integrationType of definition.integrationTypes) {
        if (typeof integrationType !== "string" || !INTEGRATION_TYPES.has(integrationType)) {
          issues.push({
            path,
            message: `unknown integration type ${show(integrationType)} (allowed: guildInstall, userInstall)`,
          });
        } else if (seen.has(integrationType)) {
          issues.push({ path, message: `integration type ${show(integrationType)} is duplicated` });
        }
        seen.add(integrationType);
      }
    }
  }
  // `permissions` and `botPermissions` are both guild-only gates: a DM context
  // combined with either would show a command that can never run there.
  for (const field of ["permissions", "botPermissions"] as const) {
    const value: unknown = definition[field];
    if (value !== undefined && !Array.isArray(value)) {
      issues.push({ path, message: `${field} must be an array of permission names` });
    } else if (Array.isArray(value)) {
      for (const name of value) {
        if (typeof name !== "string" || !isKnownPermission(name)) {
          issues.push({
            path,
            message: `unknown Discord permission ${show(name)} in ${field}`,
          });
        }
      }
    }
  }
  // `aliases` comes from untyped .js command modules, so validate must check the
  // container as well as the entries: a string used to be iterated as
  // characters (aliases h/e/l/p) and a number threw a TypeError that aborted
  // the whole validate run instead of reporting one issue.
  if (definition.aliases !== undefined && !Array.isArray(definition.aliases)) {
    issues.push({ path, message: "aliases must be an array of lowercase alias names" });
  } else if (Array.isArray(definition.aliases)) {
    const seenAliases = new Set<string>();
    const commandName = typeof definition.name === "string" ? definition.name.toLowerCase() : "";
    for (const alias of definition.aliases) {
      if (typeof alias !== "string" || !ALIAS_PATTERN.test(alias)) {
        issues.push({
          path,
          message: `alias ${show(alias)} must be a lowercase name of 1-32 chars [a-z0-9_-]`,
        });
        continue;
      }
      // CommandRegistry lowercases every alias and rejects one that repeats
      // the command's own name or an earlier alias of the same command. Without
      // these checks validate reported the file as OK while load() threw.
      if (commandName && alias === commandName) {
        issues.push({
          path,
          message: `alias ${show(alias)} repeats the command name; the registry rejects it as a duplicate`,
        });
      } else if (seenAliases.has(alias)) {
        issues.push({
          path,
          message: `alias ${show(alias)} is duplicated; aliases are matched case-insensitively`,
        });
      }
      seenAliases.add(alias);
    }
  }
  if (isContextMenu && Array.isArray(definition.aliases) && definition.aliases.length) {
    issues.push({
      path,
      message: "context menu commands cannot be invoked with a prefix, so aliases are not supported",
    });
  }
  if (isContextMenu) {
    // Discord rejects options on USER/MESSAGE commands; an empty array is
    // harmless because the payload builder never sends it.
    const options: unknown = definition.options;
    if (options !== undefined && (!Array.isArray(options) || options.length)) {
      issues.push({ path, message: "context menu commands cannot have options" });
    }
  } else if (definition.options !== undefined) {
    checkOptions(definition.options, path, issues, 0);
  }
  if (!isContextMenu) {
    // Discord rejects the whole bulk overwrite when one command exceeds this
    // budget, even if every individual field is legal.
    const total = commandTotalLength(definition);
    if (total > MAX_COMMAND_TOTAL) {
      issues.push({
        path,
        message: `command names, descriptions and choice values total ${total} characters; Discord allows at most ${MAX_COMMAND_TOTAL} for one command`,
      });
    }
  }
  if (typeof definition.run !== "function") {
    issues.push({ path, message: "run must be a function" });
  }
  return issues;
}

export interface ValidateResult {
  issues: ValidationIssue[];
  commands: number;
}

/**
 * Loads a commands directory exactly like SparkBot.load() would (real imports,
 * real module unwrapping), then applies static checks and duplicate detection.
 * Never touches Discord.
 */
export async function validateCommands(
  dir: string,
  importer?: (url: string) => Promise<unknown>,
): Promise<ValidateResult> {
  const issues: ValidationIssue[] = [];
  // A typo'd path used to walk nothing and report "0 command(s) OK", while
  // SparkBot.load() rejects it. Match the runtime.
  let isDirectory = false;
  try {
    isDirectory = statSync(dir).isDirectory();
  } catch {
    // Report the same message for a missing path and a path that is a file.
  }
  if (!isDirectory) {
    return { issues: [{ path: dir, message: `commandsDir is not a directory: ${dir}` }], commands: 0 };
  }
  let loaded;
  try {
    // Collect a failing module as one issue and keep loading the rest: a
    // single syntax error must not hide every other problem in the directory.
    loaded = await loadCommands(dir, importer, (file, error) => {
      issues.push({ path: file, message: describeError(error) });
    });
  } catch (error) {
    return { issues: [{ path: dir, message: describeError(error) }], commands: 0 };
  }
  // Discord rejects the entire bulk overwrite past a per-type cap, so a
  // directory that validates every command individually would still register
  // nothing. Count each command type against its own limit.
  const counts: CommandTypeCounts = { chat: 0, user: 0, message: 0 };
  for (const command of loaded) {
    const type = command.definition?.type;
    // Prefix-only commands are never part of the slash payload. An invalid
    // type or a prefix-kind context menu is reported by validateDefinition
    // and skipped by slashPayload(), so counting it here would name a cap
    // the API would never see.
    if ((command.definition?.kind ?? "both") === "prefix") continue;
    if (type === "user") counts.user += 1;
    else if (type === "message") counts.message += 1;
    else if (type === undefined || type === "chat") counts.chat += 1;
  }
  for (const message of commandLimitIssues(counts)) {
    issues.push({ path: dir, message });
  }
  for (const command of loaded) {
    // One malformed module must never abort the whole run: report it against
    // its file and keep validating the rest.
    try {
      issues.push(...validateDefinition(command.definition, command.path));
    } catch (error) {
      issues.push({
        path: command.path,
        message: `could not validate command: ${(error as Error)?.message ?? show(error)}`,
      });
    }
  }
  const registry = new CommandRegistry();
  for (const command of loaded) {
    try {
      registry.register(command);
    } catch (error) {
      issues.push({ path: command.path, message: describeError(error) });
    }
  }
  return { issues, commands: loaded.length };
}
