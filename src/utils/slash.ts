import type {
  CommandDefinition,
  CommandOption,
  CommandType,
  IntegrationType,
  InteractionContext,
} from "../types.js";
import { botPermissionNames, defaultMemberPermissions } from "./discord-permissions.js";

/** Discord's ApplicationCommandType values for the three command flavours. */
const COMMAND_TYPE_MAP: Record<CommandType, number> = { chat: 1, user: 2, message: 3 };

/** Discord's InteractionContextType values for the `contexts` command field. */
const CONTEXT_TYPE_MAP: Record<InteractionContext, number> = {
  guild: 0,
  botDm: 1,
  privateChannel: 2,
};

/** Discord's ApplicationIntegrationType values for `integration_types`. */
const INTEGRATION_TYPE_MAP: Record<IntegrationType, number> = {
  guildInstall: 0,
  userInstall: 1,
};

const TYPE_MAP: Record<NonNullable<CommandOption["type"]>, number> = {
  subcommand: 1,
  subcommandGroup: 2,
  string: 3,
  integer: 4,
  boolean: 5,
  user: 6,
  channel: 7,
  role: 8,
  mentionable: 9,
  number: 10,
  attachment: 11,
};

// Discord allows at most two levels of nesting (a subcommand, or a group with
// subcommands). Deeper trees are already invalid, so this generous cap only
// keeps a malformed or cyclic definition from recursing until the stack
// overflows. It is a safety limit, not a Discord rule.
const MAX_OPTION_DEPTH = 8;

const isSubcommandType = (type: CommandOption["type"] | undefined): boolean =>
  type === "subcommand" || type === "subcommandGroup";

/**
 * Only the string entries of a localization map, or undefined when there are
 * none. Command modules are untyped at runtime: a number under a locale must
 * not reach Discord as a name. An empty map is treated as absent so the
 * payload stays identical to a command without localizations.
 */
function localizationMap(value: unknown): Record<string, string> | undefined {
  if (!value || typeof value !== "object" || Array.isArray(value)) return undefined;
  const entries = Object.entries(value).filter(
    (entry): entry is [string, string] => typeof entry[1] === "string" && entry[1].length > 0,
  );
  return entries.length ? Object.fromEntries(entries) : undefined;
}

/**
 * One choice of an option. Discord shows the localized name but keeps matching
 * the canonical `value`, so only the label is translated.
 */
function choicePayload(choice: NonNullable<CommandOption["choices"]>[number]): Record<string, unknown> {
  const entry: Record<string, unknown> = { name: choice.name, value: choice.value };
  const localizedNames = localizationMap(choice.nameLocalizations);
  if (localizedNames) entry["name_localizations"] = localizedNames;
  return entry;
}

/**
 * Choices of an option. An unset field stays undefined (JSON drops it) and a
 * malformed entry is skipped, like optionsPayload() does for options.
 */
function choicesPayload(choices: CommandOption["choices"]): unknown {
  if (!Array.isArray(choices)) return choices;
  return choices.filter((choice) => choice && typeof choice === "object").map(choicePayload);
}

function optionPayload(
  option: CommandOption,
  depth = 0,
  ancestors: Set<object> = new Set(),
): Record<string, unknown> {
  // A definition built in code can point back at one of its own ancestors.
  // Building the payload would recurse forever and overflow the stack, so fail
  // with a message the per-command error handler in slashPayload() can report.
  if (ancestors.has(option)) throw new TypeError("Option tree contains a cycle");
  if (depth > MAX_OPTION_DEPTH) throw new TypeError("Options are nested too deeply");
  const entry: Record<string, unknown> = {
    name: option.name,
    description: option.description,
    type: TYPE_MAP[option.type ?? "string"],
  };
  // Subcommands and groups accept localizations too, so set them before the
  // branch that returns early for the nested types.
  const localizedNames = localizationMap(option.nameLocalizations);
  if (localizedNames) entry["name_localizations"] = localizedNames;
  const localizedDescriptions = localizationMap(option.descriptionLocalizations);
  if (localizedDescriptions) entry["description_localizations"] = localizedDescriptions;
  if (isSubcommandType(option.type)) {
    // Discord nests a subcommand's own options under it; required, choices and
    // autocomplete are rejected on subcommands by validate.
    ancestors.add(option);
    try {
      entry["options"] = optionsPayload(option.options, depth + 1, ancestors);
    } finally {
      ancestors.delete(option);
    }
    return entry;
  }
  entry["required"] = option.required ?? false;
  entry["choices"] = choicesPayload(option.choices);
  // Discord only sends autocomplete interactions for options registered
  // with this flag, so it must reach the payload.
  if (option.autocomplete === true) entry["autocomplete"] = true;
  // Value/length bounds are optional per field: only send the ones the
  // command actually declares, so Discord keeps its own defaults otherwise.
  if (option.minValue !== undefined) entry["min_value"] = option.minValue;
  if (option.maxValue !== undefined) entry["max_value"] = option.maxValue;
  if (option.minLength !== undefined) entry["min_length"] = option.minLength;
  if (option.maxLength !== undefined) entry["max_length"] = option.maxLength;
  // Discord restricts the channel picker to the listed kinds. Only a channel
  // option accepts the field and validate rejects an empty list, so never send
  // it anywhere else.
  if (option.type === "channel" && Array.isArray(option.channelTypes) && option.channelTypes.length) {
    entry["channel_types"] = option.channelTypes;
  }
  return entry;
}

function optionsPayload(
  options: CommandOption[] | undefined,
  depth = 0,
  ancestors: Set<object> = new Set(),
): Record<string, unknown>[] {
  // Public helper path: a hand-built definition can bypass CommandRegistry,
  // so a malformed options field must not turn into `map is not a function`.
  return (Array.isArray(options) ? options : [])
    .filter((option) => option && typeof option === "object")
    .map((option) => optionPayload(option, depth, ancestors));
}

/**
 * Numeric Discord payload for one enum-like command field, or undefined when
 * there is nothing valid to send.
 *
 * Command modules are untyped `.js` at runtime: unknown entries are dropped
 * (validate already reported them) and duplicates collapse, so a malformed
 * value can never reach `commands.set()` and fail the whole bulk overwrite.
 */
function enumListPayload(value: unknown, map: Readonly<Record<string, number>>): number[] | undefined {
  if (!Array.isArray(value)) return undefined;
  const out: number[] = [];
  for (const entry of value) {
    if (typeof entry !== "string") continue;
    const mapped = map[entry];
    if (mapped !== undefined && !out.includes(mapped)) out.push(mapped);
  }
  return out.length ? out : undefined;
}

export function toSlashPayload(command: CommandDefinition): Record<string, unknown> {
  // Exported to plain JavaScript: a nullish entry used to throw a bare
  // "Cannot read properties of null" instead of naming the argument.
  if (!command || typeof command !== "object") {
    throw new TypeError("Invalid command definition: expected an object with name and description");
  }
  // Only undefined means chat: validate reports type: null as invalid, so
  // silently building a chat payload for it would hide the mistake.
  const type: unknown = command.type === undefined ? "chat" : command.type;
  if (type !== "chat" && type !== "user" && type !== "message") {
    throw new TypeError(`Invalid command type: ${String(type)}`);
  }
  const payload: Record<string, unknown> = { name: command.name };
  const localizedNames = localizationMap(command.nameLocalizations);
  if (localizedNames) payload["name_localizations"] = localizedNames;
  // Both fields are accepted for every command type but only apply to global
  // registration; sending them for a guild command is harmless.
  const contexts = enumListPayload(command.contexts, CONTEXT_TYPE_MAP);
  if (contexts) payload["contexts"] = contexts;
  const integrationTypes = enumListPayload(command.integrationTypes, INTEGRATION_TYPE_MAP);
  if (integrationTypes) payload["integration_types"] = integrationTypes;
  if (type === "chat") {
    // `description` became optional for context menu commands, but Discord
    // still rejects a CHAT_INPUT command without one: fail loudly here rather
    // than register a payload the API will refuse with 50035.
    if (typeof command.description !== "string" || !command.description) {
      throw new TypeError(`Chat input command ${String(command.name)} needs a description`);
    }
    payload["description"] = command.description;
    const localizedDescriptions = localizationMap(command.descriptionLocalizations);
    if (localizedDescriptions) payload["description_localizations"] = localizedDescriptions;
    payload["options"] = optionsPayload(command.options);
    // Discord only accepts nsfw on CHAT_INPUT commands. Send it only for the
    // strict true a validated definition carries, never for a truthy string.
    if (command.nsfw === true) payload["nsfw"] = true;
  } else {
    // Discord's USER (2) and MESSAGE (3) context menu commands carry a name
    // and type only: description, options and subcommands are rejected.
    payload["type"] = COMMAND_TYPE_MAP[type];
  }
  // Discord defaults dm_permission to true. A command that can only run in a
  // guild must opt out or it stays visible in the DM picker and is only
  // rejected at runtime. Both permission gates are guild-only too: guild
  // permissions do not exist in DMs, so checkCommandAccess always denies them.
  // `contexts` supersedes the deprecated dm_permission field: when the command
  // declares its own contexts, send them alone instead of a contradictory pair.
  // `defaultMemberPermissions` / `botPermissionNames` also normalise their
  // fields, so a malformed list throws here instead of registering the command
  // as public (member gate) or DM-visible (bot gate).
  const gated = defaultMemberPermissions(command);
  const botGated = botPermissionNames(command).length > 0;
  if (!contexts && (command.guildOnly === true || gated !== undefined || botGated)) {
    payload["dm_permission"] = false;
  }
  if (gated !== undefined) {
    payload["default_member_permissions"] = gated;
  }
  return payload;
}

/**
 * Splits a command body into words, honouring quotes.
 *
 * `!say "hello world"` yields `["say", "hello world"]`, `'single quoted'`
 * works too, and a backslash escapes the next character inside double quotes.
 * Unquoted input splits on whitespace exactly as `split(/\s+/)` did, so
 * existing commands keep their arguments; in particular an apostrophe inside a
 * word (`don't`) stays literal instead of opening an unterminated quote. An
 * unterminated quote keeps what was read instead of dropping the argument.
 */
function splitArgs(body: string): string[] {
  const out: string[] = [];
  let current = "";
  let quote: '"' | "'" | null = null;
  // An empty quoted argument (`!cmd ""`) must survive as "".
  let started = false;
  for (let index = 0; index < body.length; index += 1) {
    const char = body[index] as string;
    if (quote) {
      if (char === "\\" && quote === '"' && index + 1 < body.length) {
        index += 1;
        current += body[index];
        continue;
      }
      if (char === quote) {
        quote = null;
        continue;
      }
      current += char;
      continue;
    }
    // A double quote may open mid-word (`--flag="a b"`), but a single quote
    // only at the start of an argument: an apostrophe inside a word
    // (`don't`, `It's`) is literal text, not an unterminated quote that
    // swallows the rest of the argument.
    if (char === '"' || (char === "'" && current === "")) {
      quote = char;
      started = true;
      continue;
    }
    if (/\s/.test(char)) {
      if (started || current) {
        out.push(current);
        current = "";
        started = false;
      }
      continue;
    }
    current += char;
  }
  if (started || current) out.push(current);
  return out;
}

export function parsePrefixArgs(content: string, prefix: string): { name: string; args: string[] } | null {
  // Both arguments reach this helper from untyped callers: a raw gateway
  // payload can carry non-string content, and SparkOptions is plain
  // JavaScript. startsWith() throws on a number or a Symbol, which used to
  // escape handleMessage() despite its `unknown` contract.
  if (typeof content !== "string" || typeof prefix !== "string") return null;
  if (!content.startsWith(prefix)) return null;
  const body = content.slice(prefix.length).trim();
  if (!body) return null;
  const [name = "", ...args] = splitArgs(body);
  if (!name) return null;
  return { name: name.toLowerCase(), args };
}

/** One entry of discord.js' `interaction.options.data`. */
interface SlashOptionData {
  name?: unknown;
  type?: unknown;
  value?: unknown;
  options?: unknown;
}

/**
 * Reads one property, treating a throwing getter as a missing field.
 *
 * These helpers accept any payload (`unknown` from the gateway, a mock, or a
 * plain JavaScript caller). A malformed object with a hostile getter must be
 * read like an absent field instead of turning the helper into a TypeError,
 * the same rule interactionKind() and customIdHead() follow.
 */
function readField(target: unknown, key: string): unknown {
  if (target === null || typeof target !== "object") return undefined;
  try {
    return (target as Record<string, unknown>)[key];
  } catch {
    return undefined;
  }
}

/**
 * Entries of an untyped array, copied through guarded index reads.
 *
 * These helpers accept `string[]` / `CommandOption[]` from plain JavaScript
 * callers, hand-built specs and raw payloads. A Proxy around an array is still
 * an Array to `Array.isArray`, but reading one of its methods (`spec.filter`)
 * or iterating it (`const [first] = args`) can throw from a trap. Reading the
 * copy index by index turns an unreadable entry into a missing one, exactly
 * like readField() does for object fields.
 */
function arrayEntries(value: unknown): unknown[] {
  if (!Array.isArray(value)) return [];
  const out: unknown[] = [];
  let length: unknown;
  try {
    length = (value as unknown[]).length;
  } catch {
    return out;
  }
  if (typeof length !== "number" || !Number.isFinite(length)) return out;
  // A Proxy can report any length; cap the copy so a hostile one cannot make
  // the helper allocate without bound. Discord caps a command at 25 options.
  const count = Math.min(Math.max(Math.trunc(length), 0), 10_000);
  for (let index = 0; index < count; index += 1) {
    try {
      out.push((value as unknown[])[index]);
    } catch {
      // Unreadable entry: treated as missing, like a non-object one.
    }
  }
  return out;
}

function optionData(raw: unknown): SlashOptionData[] {
  const data = readField(readField(raw, "options"), "data");
  return Array.isArray(data) ? (data as SlashOptionData[]) : [];
}

function childData(entry: SlashOptionData): SlashOptionData[] {
  const options = readField(entry, "options");
  return Array.isArray(options) ? (options as SlashOptionData[]) : [];
}

function isSubcommandEntry(entry: SlashOptionData | undefined): boolean {
  const type = readField(entry, "type");
  return type === 1 || type === 2;
}

/**
 * Walks from the top-level options down the invoked subcommand branch.
 *
 * Discord sends a tree, but this helper accepts any payload and a mock can
 * build a cyclic one (`options` pointing back at an ancestor). Track the
 * entries already visited and stop at the first repeat, so a malformed payload
 * cannot hang the bot in an infinite loop.
 */
function descendSubcommands(raw: unknown): { chain: SlashOptionData[]; entries: SlashOptionData[] } {
  let entries = optionData(raw);
  const chain: SlashOptionData[] = [];
  const seen = new Set<SlashOptionData>();
  for (;;) {
    const entry = entries.find(isSubcommandEntry);
    if (!entry) return { chain, entries };
    // A repeated entry means this branch points back at an ancestor: there are
    // no well-defined leaves below it, so expose none.
    if (seen.has(entry)) return { chain, entries: [] };
    seen.add(entry);
    chain.push(entry);
    entries = childData(entry);
  }
}

/**
 * The subcommand group and subcommand an interaction invoked, walked from the
 * nested `options.data` Discord sends (`/admin ban user:x` arrives as
 * `admin -> ban -> user`).
 */
export function subcommandsFromSlash(raw: unknown): {
  subcommand: string | null;
  subcommandGroup: string | null;
} {
  let subcommand: string | null = null;
  let subcommandGroup: string | null = null;
  for (const entry of descendSubcommands(raw).chain) {
    const name = readField(entry, "name");
    const type = readField(entry, "type");
    if (typeof name === "string" && name) {
      if (type === 2) subcommandGroup = name;
      else subcommand = name;
    }
  }
  return { subcommand, subcommandGroup };
}

export function optionsFromSlash(raw: unknown): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  // The leaf entries of the invoked subcommand branch: Discord nests them
  // under it, and the flat map should hold those leaves, not the subcommand
  // object itself.
  for (const item of descendSubcommands(raw).entries) {
    const name = readField(item, "name");
    if (typeof name === "string" && name) setOption(out, name, readField(item, "value"));
  }
  return out;
}

/**
 * Stores one option value under its Discord name as an own enumerable
 * property.
 *
 * `__proto__` is a legal Discord option name, but plain assignment runs
 * `Object.prototype`'s setter instead of creating a property: a primitive
 * value vanishes and an object value rewrites the map's prototype. Defining
 * the property keeps every option name a normal key of a normal object.
 */
function setOption(out: Record<string, unknown>, name: string, value: unknown): void {
  Object.defineProperty(out, name, { value, enumerable: true, writable: true, configurable: true });
}

/**
 * Text of an untyped value without trusting its toString.
 *
 * Prefix arguments are typed string[], but the helper is exported to plain
 * JavaScript: an object with a throwing toString must map to an empty word
 * instead of aborting the invocation.
 */
function asText(value: unknown): string {
  if (typeof value === "string") return value;
  try {
    return String(value);
  } catch {
    return "";
  }
}

/** Discord's mention forms, per option type. */
const MENTION_PATTERNS = {
  user: /^<@!?(\d+)>$/,
  role: /^<@&(\d+)>$/,
  channel: /^<#(\d+)>$/,
} as const;

/**
 * Id inside a Discord mention for one option type, or null.
 *
 * Discord sends the bare id for USER / ROLE / CHANNEL options on a slash
 * invocation, while a member typing a prefix command writes the mention form:
 * resolving it keeps one handler working for both entry points. `mentionable`
 * accepts a user or a role mention, and a word that is not a matching mention
 * (a plain id, a name, a mention of another type) stays exactly as typed.
 */
function mentionId(text: string, type: unknown): string | null {
  if (type === "mentionable") {
    return MENTION_PATTERNS.user.exec(text)?.[1] ?? MENTION_PATTERNS.role.exec(text)?.[1] ?? null;
  }
  if (type === "user" || type === "role" || type === "channel") {
    return MENTION_PATTERNS[type].exec(text)?.[1] ?? null;
  }
  return null;
}

export function optionsFromPrefix(args: string[], spec: CommandOption[] = []): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  // Same reasoning as toSlashPayload: keep the helper total for callers that
  // pass an untyped .js definition instead of a validated one. Copying both
  // lists first means every read below is a plain array access.
  const words = arrayEntries(args);
  const specEntries = arrayEntries(spec);
  // A nameless entry cannot be addressed by a handler and is already reported
  // by validate: mapping it would store the argument under the literal key
  // "undefined" and shadow nothing useful. It must not consume a positional
  // argument either, or every option after it would receive the previous
  // member's word; the cursor advances only for options that actually map one.
  let cursor = 0;
  for (const option of specEntries) {
    // An entry of an untyped .js definition can be a primitive or expose a
    // throwing getter: read every field once through readField() and skip the
    // entry exactly like a non-object one instead of aborting the invocation.
    const name = readField(option, "name");
    if (typeof name !== "string" || !name) continue;
    const value: unknown = words[cursor];
    cursor += 1;
    if (value === undefined) continue;
    // Positional args are typed string[], but the helper is exported to plain
    // JavaScript: boolean coercion used to call toLowerCase() on a number and
    // abort the whole invocation. asText() covers every primitive and never
    // trusts a hostile toString.
    const raw = asText(value);
    const type = readField(option, "type");
    if (type === "integer" || type === "number") {
      // Number("") is 0: an empty quoted argument must not fabricate a zero.
      const n = raw.trim() === "" ? Number.NaN : Number(raw);
      if (type === "integer") {
        // Discord's INTEGER is a safe integer. A bigger token cannot be
        // represented exactly, so keep the raw text and let
        // checkPrefixInvocation() report it instead of silently rounding.
        setOption(out, name, Number.isSafeInteger(n) ? n : raw);
      } else {
        // Discord's NUMBER is a double bounded by ±2^53. Number() rounds an
        // integer literal beyond the boundary onto it, so compare those
        // exactly; anything outside the range is reported from its raw text.
        let inRange = Number.isFinite(n) && Math.abs(n) <= 2 ** 53;
        const trimmed = raw.trim();
        if (inRange && /^-?\d+$/.test(trimmed)) {
          const exact = BigInt(trimmed);
          inRange = exact >= -(2n ** 53n) && exact <= 2n ** 53n;
        }
        setOption(out, name, inRange ? n : raw);
      }
      continue;
    }
    if (type === "boolean") {
      // An unrecognised token stays a string instead of silently becoming
      // `false`: checkPrefixInvocation() can then report it, and a handler that
      // receives "maybe" sees the member's typo rather than a wrong `false`.
      const lower = raw.toLowerCase();
      if (["1", "true", "yes", "on"].includes(lower)) setOption(out, name, true);
      else if (["0", "false", "no", "off"].includes(lower)) setOption(out, name, false);
      else setOption(out, name, raw);
      continue;
    }
    // A mention is the prefix spelling of the id Discord sends for a
    // USER/ROLE/CHANNEL option on slash; anything else stays the typed word.
    setOption(out, name, mentionId(raw, type) ?? raw);
  }
  return out;
}

export interface PrefixInvocation {
  subcommand: string | null;
  subcommandGroup: string | null;
  options: Record<string, unknown>;
}

/**
 * Splits `!command` arguments into a subcommand (and group) plus the options of
 * that subcommand. Commands without subcommands behave exactly like
 * [`optionsFromPrefix`](#optionsfromprefix): every argument maps positionally.
 */
export function parsePrefixInvocation(
  args: string[],
  spec: CommandOption[] = [],
): PrefixInvocation {
  // Copy both untyped lists through guarded reads: the array methods and the
  // destructuring below then work on plain arrays (see arrayEntries()).
  const words = arrayEntries(args);
  const specEntries = arrayEntries(spec);
  // Spec entries come from untyped .js modules and may expose throwing
  // getters: read every field through readField() so one unreadable entry is
  // simply not a group/subcommand instead of aborting the invocation.
  const groups = specEntries.filter((option) => readField(option, "type") === "subcommandGroup");
  const subcommands = specEntries.filter((option) => readField(option, "type") === "subcommand");
  if (!groups.length && !subcommands.length) {
    return {
      subcommand: null,
      subcommandGroup: null,
      options: optionsFromPrefix(words as string[], specEntries as CommandOption[]),
    };
  }
  const [first = "", ...rest] = words;
  const token = typeof first === "string" ? first.toLowerCase() : "";
  const nameOf = (option: unknown): string | null => {
    const name = readField(option, "name");
    return typeof name === "string" ? name : null;
  };
  const group = groups.find((option) => nameOf(option)?.toLowerCase() === token);
  if (group) {
    const [second = "", ...tail] = rest;
    // Untyped JS callers can pass a non-string token here: only the first
    // token was guarded, so a number used to throw from toLowerCase().
    const wanted = typeof second === "string" ? second.toLowerCase() : "";
    const children = arrayEntries(readField(group, "options"));
    const subcommand = children.find(
      (option) => readField(option, "type") === "subcommand" && nameOf(option)?.toLowerCase() === wanted,
    );
    if (!subcommand) {
      return { subcommand: null, subcommandGroup: nameOf(group), options: {} };
    }
    return {
      subcommand: nameOf(subcommand),
      subcommandGroup: nameOf(group),
      options: optionsFromPrefix(
        tail as string[],
        readField(subcommand, "options") as CommandOption[],
      ),
    };
  }
  const subcommand = subcommands.find((option) => nameOf(option)?.toLowerCase() === token);
  if (!subcommand) return { subcommand: null, subcommandGroup: null, options: {} };
  return {
    subcommand: nameOf(subcommand),
    subcommandGroup: null,
    options: optionsFromPrefix(rest as string[], readField(subcommand, "options") as CommandOption[]),
  };
}

/** A parsed prefix invocation plus every usage problem found in it. */
export interface PrefixInvocationCheck extends PrefixInvocation {
  /**
   * Human-readable problems, empty when the invocation is usable: a missing
   * required option, a value outside the declared choices, a value that does
   * not match the option type, or an unknown/missing subcommand.
   */
  issues: string[];
}

/** Case-insensitive option-name match that keeps untyped specs total. */
function hasName(option: unknown, name: string): boolean {
  const optionName = readField(option, "name");
  return (
    typeof optionName === "string" &&
    typeof name === "string" &&
    optionName.toLowerCase() === name.toLowerCase()
  );
}

/** Options of the invoked subcommand branch, or the top-level list. */
function invokedOptionSpec(
  spec: CommandOption[],
  subcommandGroup: string | null,
  subcommand: string | null,
): CommandOption[] {
  const optionsOf = (value: unknown): CommandOption[] => {
    // Same guarded copy as the other list reads: a malformed options field is
    // an empty branch, not a throwing `.find` below.
    return arrayEntries(readField(value, "options")) as CommandOption[];
  };
  if (subcommandGroup) {
    const group = spec.find(
      (option) => readField(option, "type") === "subcommandGroup" && hasName(option, subcommandGroup),
    );
    const children = optionsOf(group);
    if (!subcommand) return [];
    const sub = children.find(
      (option) => readField(option, "type") === "subcommand" && hasName(option, subcommand),
    );
    return optionsOf(sub);
  }
  if (subcommand) {
    const sub = spec.find(
      (option) => readField(option, "type") === "subcommand" && hasName(option, subcommand),
    );
    return optionsOf(sub);
  }
  return spec;
}

/** Formats a choice value for an issue message without trusting its toString. */
function showChoiceValue(value: unknown): string {
  // An empty string renders as nothing otherwise: `must be an integer (got )`.
  if (value === "") return '""';
  if (typeof value === "string" || typeof value === "number") return String(value);
  if (typeof value === "boolean" || value === null || value === undefined) return String(value);
  try {
    return JSON.stringify(value) ?? Object.prototype.toString.call(value);
  } catch {
    return Object.prototype.toString.call(value);
  }
}

/**
 * Parses a prefix invocation like [`parsePrefixInvocation`](#parseprefixinvocation)
 * and additionally reports what would make it fail at runtime.
 *
 * Discord validates slash options before they reach the bot; prefix arguments
 * are mapped from raw text, so the same rules are checked here: a missing
 * required option of the invoked subcommand branch, a value outside `choices`,
 * a non-integer `integer`, a non-number `number`, a `boolean` token that is not
 * true/false/yes/no/on/off/1/0, an unknown subcommand, or a subcommand group
 * used without its subcommand.
 */
export function checkPrefixInvocation(
  args: string[],
  spec: CommandOption[] = [],
): PrefixInvocationCheck {
  // Copy both untyped lists first: every array method below (filter, some,
  // map) then runs on a plain array instead of a Proxy that can throw.
  const wordList = arrayEntries(args);
  const specEntries = arrayEntries(spec);
  const parsed = parsePrefixInvocation(wordList as string[], specEntries as CommandOption[]);
  const issues: string[] = [];
  // Both parameters reach this helper from untyped callers: keep the same
  // total behaviour as parsePrefixInvocation() instead of throwing on a
  // string where an array was expected.
  if (!Array.isArray(args) || !Array.isArray(spec)) return { ...parsed, issues };
  const words = wordList.filter((arg): arg is string => typeof arg === "string");
  const hasSubcommands = specEntries.some((option) => {
    const type = readField(option, "type");
    return type === "subcommand" || type === "subcommandGroup";
  });
  if (hasSubcommands && parsed.subcommand === null) {
    // A command that only declares subcommands has nothing to run at the root:
    // a typo'd word used to fall through and run the root handler silently.
    if (parsed.subcommandGroup === null) {
      if (words[0]) issues.push(`Unknown subcommand: ${words[0]}`);
    } else if (!words[1]) {
      issues.push(`Missing subcommand for group: ${parsed.subcommandGroup}`);
    } else {
      issues.push(`Unknown subcommand: ${words[1]}`);
    }
  }
  for (const option of invokedOptionSpec(specEntries as CommandOption[], parsed.subcommandGroup, parsed.subcommand)) {
    // Spec entries are untyped at the edges: read each field once and skip an
    // entry whose fields cannot be read, like the non-object guard did.
    const type = readField(option, "type");
    if (type === "subcommand" || type === "subcommandGroup") continue;
    const rawName = readField(option, "name");
    const name = typeof rawName === "string" && rawName ? rawName : "";
    if (!name) continue;
    // Read only own properties: `__proto__` is a legal option name, and a
    // plain lookup would return Object.prototype instead of "not provided".
    const value = Object.hasOwn(parsed.options, name) ? parsed.options[name] : undefined;
    if (value === undefined) {
      if (readField(option, "required")) issues.push(`Missing required option: ${name}`);
      continue;
    }
    const rawChoices = readField(option, "choices");
    const choices = arrayEntries(rawChoices);
    if (choices.length && !choices.some((choice) => readField(choice, "value") === value)) {
      issues.push(
        `Option ${name} must be one of: ${choices.map((choice) => showChoiceValue(readField(choice, "value"))).join(", ")}`,
      );
      continue;
    }
    if (type === "integer") {
      if (typeof value !== "number" || !Number.isInteger(value)) {
        // A whole-number token that stayed a string was kept raw because it
        // is outside the safe-integer range optionsFromPrefix() accepts.
        const numeric =
          typeof value === "string" && value.trim() !== "" && Number.isFinite(Number(value));
        const message =
          numeric && Number.isInteger(Number(value))
            ? `Option ${name} must be within Discord's safe integer range`
            : `Option ${name} must be an integer (got ${showChoiceValue(value)})`;
        issues.push(message);
      }
    } else if (type === "number") {
      if (typeof value !== "number" || !Number.isFinite(value)) {
        // Same reasoning as integer: a finite numeric string was rejected by
        // optionsFromPrefix() for exceeding Discord's ±2^53 range.
        const message =
          typeof value === "string" && value.trim() !== "" && Number.isFinite(Number(value))
            ? `Option ${name} must be within Discord's number range (-2^53..2^53)`
            : `Option ${name} must be a number (got ${showChoiceValue(value)})`;
        issues.push(message);
      }
    } else if (type === "boolean") {
      if (typeof value !== "boolean") {
        issues.push(
          `Option ${name} must be a boolean (true/false/yes/no/on/off/1/0), got ${showChoiceValue(value)}`,
        );
      }
    }
    // Same bounds Discord enforces for slash options, applied to the mapped
    // prefix value: a string's length or a number's range.
    const minLength = readField(option, "minLength");
    const maxLength = readField(option, "maxLength");
    const minValue = readField(option, "minValue");
    const maxValue = readField(option, "maxValue");
    if (typeof value === "string") {
      if (typeof minLength === "number" && value.length < minLength) {
        issues.push(`Option ${name} must be at least ${minLength} characters`);
      }
      if (typeof maxLength === "number" && value.length > maxLength) {
        issues.push(`Option ${name} must be at most ${maxLength} characters`);
      }
    } else if (typeof value === "number") {
      if (typeof minValue === "number" && value < minValue) {
        issues.push(`Option ${name} must be at least ${minValue}`);
      }
      if (typeof maxValue === "number" && value > maxValue) {
        issues.push(`Option ${name} must be at most ${maxValue}`);
      }
    }
  }
  return { ...parsed, issues };
}

/**
 * Acknowledges an interaction so Discord stops its loading state, without
 * throwing.
 *
 * Uses the payload's `deferReply()` when it has one: a slash command, button,
 * select or modal can all be deferred that way, and the following
 * [`replyTo`](#replyto) completes the deferred reply with `editReply()`. A
 * prefix message has nothing to acknowledge. Resolves to `true` only when the
 * defer succeeded; an already acknowledged, expired or malformed interaction
 * resolves to `false` so the caller can still try a normal reply.
 */
export async function deferTo(raw: unknown, extra?: { ephemeral?: boolean }): Promise<boolean> {
  const target = raw as { deferReply?: (payload?: unknown) => unknown } | null | undefined;
  let deferReply: unknown;
  try {
    deferReply = target?.deferReply;
  } catch {
    return false;
  }
  if (typeof deferReply !== "function") return false;
  // Same guard as replyTo(): an unreadable extra is no options.
  let ephemeral = false;
  try {
    ephemeral = Boolean(extra?.ephemeral);
  } catch {
    ephemeral = false;
  }
  try {
    await deferReply.call(target, ephemeral ? { ephemeral: true } : {});
    return true;
  } catch {
    // Expired, already acknowledged, or a rejected API call: the caller can
    // still reply, so this is a result and not an error.
    return false;
  }
}

export async function replyTo(raw: unknown, content: string, extra?: { ephemeral?: boolean }): Promise<unknown> {
  const target = raw as {
    reply?: (payload: unknown) => unknown;
    editReply?: (payload: unknown) => unknown;
    followUp?: (payload: unknown) => unknown;
    deferred?: boolean;
    replied?: boolean;
    channel?: { send?: (payload: unknown) => unknown };
  };
  // `extra` reaches this helper from plain JavaScript too: an object with a
  // throwing `ephemeral` getter is a missing option, not a rejected reply.
  let ephemeral = false;
  try {
    ephemeral = Boolean(extra?.ephemeral);
  } catch {
    ephemeral = false;
  }
  const payload = ephemeral ? { content, ephemeral: true } : content;
  try {
    // A deferred interaction must be completed with editReply(). followUp()
    // posts a second message and leaves the "Bot is thinking…" placeholder in
    // the channel. followUp() is only correct once a real reply was sent.
    if (target.deferred && !target.replied && typeof target.editReply === "function") {
      return await target.editReply(payload);
    }
    if (target.deferred || target.replied) {
      if (typeof target.followUp === "function") return await target.followUp(payload);
    }
    if (typeof target.reply === "function") return await target.reply(payload);
    if (typeof target.channel?.send === "function") return await target.channel.send(content);
  } catch {
    return undefined;
  }
  return undefined;
}
