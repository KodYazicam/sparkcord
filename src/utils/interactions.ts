import { deferTo, replyTo, subcommandsFromSlash } from "./slash.js";
import { isDiscordLocale, type DiscordLocale } from "./locales.js";
import type { SparkBot } from "../client.js";

export type InteractionKind = "slash" | "button" | "select" | "modal" | "autocomplete" | "unknown";

/** Discord's cap on choices in one autocomplete response. */
const MAX_AUTOCOMPLETE_CHOICES = 25;
/** Discord's cap on a choice name and on a string choice value. */
const MAX_CHOICE_LENGTH = 100;

/**
 * Calls one discord.js predicate, treating a missing or throwing function as
 * "no match". Interactions arrive typed as `unknown` (and mocks or older
 * clients can expose broken predicates), so classifying a payload must never
 * throw out of this module.
 */
function predicateMatches(target: object, predicate: unknown): boolean {
  if (typeof predicate !== "function") return false;
  try {
    return Boolean((predicate as () => boolean).call(target));
  } catch {
    return false;
  }
}

/**
 * Reads one property without letting a malformed payload escape.
 *
 * Interactions arrive typed as `unknown`; a mock (or a Proxy) can expose a
 * getter that throws, and a classifier documented to accept any payload must
 * treat that like a missing field instead of rejecting the router.
 */
function readProperty(target: object, key: string): unknown {
  try {
    return (target as Record<string, unknown>)[key];
  } catch {
    return undefined;
  }
}

export function interactionKind(raw: unknown): InteractionKind {
  // A nullish or primitive payload is simply not a known interaction; reading
  // a predicate off it used to throw before the caller could report anything.
  if (raw === null || typeof raw !== "object") return "unknown";
  const ix = raw as {
    isChatInputCommand?: () => boolean;
    isButton?: () => boolean;
    isAnySelectMenu?: () => boolean;
    isStringSelectMenu?: () => boolean;
    isUserSelectMenu?: () => boolean;
    isRoleSelectMenu?: () => boolean;
    isMentionableSelectMenu?: () => boolean;
    isChannelSelectMenu?: () => boolean;
    isModalSubmit?: () => boolean;
    isAutocomplete?: () => boolean;
    type?: number;
  };
  if (predicateMatches(ix, readProperty(ix, "isChatInputCommand"))) return "slash";
  if (predicateMatches(ix, readProperty(ix, "isButton"))) return "button";
  if (isAnySelectMenu(ix)) return "select";
  if (predicateMatches(ix, readProperty(ix, "isModalSubmit"))) return "modal";
  if (predicateMatches(ix, readProperty(ix, "isAutocomplete"))) return "autocomplete";
  const type = readProperty(ix, "type");
  if (type === 2) return "slash";
  if (type === 3) return "button";
  if (type === 4) return "autocomplete";
  if (type === 5) return "modal";
  return "unknown";
}

/**
 * Discord has five select menu flavours (string, user, role, mentionable,
 * channel). discord.js exposes one predicate per flavour plus the generic
 * isAnySelectMenu(); Accept both so mocks and older versions still route.
 */
function isAnySelectMenu(ix: {
  isAnySelectMenu?: () => boolean;
  isStringSelectMenu?: () => boolean;
  isUserSelectMenu?: () => boolean;
  isRoleSelectMenu?: () => boolean;
  isMentionableSelectMenu?: () => boolean;
  isChannelSelectMenu?: () => boolean;
}): boolean {
  const predicates = [
    readProperty(ix, "isStringSelectMenu"),
    readProperty(ix, "isUserSelectMenu"),
    readProperty(ix, "isRoleSelectMenu"),
    readProperty(ix, "isMentionableSelectMenu"),
    readProperty(ix, "isChannelSelectMenu"),
  ];
  if (predicates.some((predicate) => predicateMatches(ix, predicate))) return true;
  return predicateMatches(ix, readProperty(ix, "isAnySelectMenu"));
}

export function customIdHead(raw: unknown): string | null {
  if (raw === null || typeof raw !== "object") return null;
  const id = readProperty(raw, "customId");
  if (!id || typeof id !== "string") return null;
  const [head = ""] = id.split("_");
  if (!/^[a-zA-Z0-9-]{1,64}$/.test(head)) return null;
  return head.toLowerCase();
}

/**
 * Member permissions for one interaction or message.
 *
 * Every discord.js interaction exposes `memberPermissions`: it is computed
 * from the interaction payload, so it also works for members that are not
 * cached, and it already includes channel overwrites. `member.permissions` is
 * only a PermissionsBitField for a cached GuildMember - the raw API member
 * carries a string bitfield without `toArray()` - and it ignores channel
 * overwrites, so it is only a fallback for mocks and older clients.
 */
/** Payload fields one permission set can be read from. */
type PermissionSource = {
  memberPermissions?: { toArray?: () => string[] } | null;
  member?: { permissions?: { toArray?: () => string[] } };
};

export function memberPermissionsOf(source: PermissionSource): Set<string> {
  // The source comes from an untyped payload: read both candidates through
  // readProperty() so a throwing member/memberPermissions getter fails closed
  // like a malformed toArray() already does.
  const member = readProperty(source as object, "member");
  const field =
    readProperty(source as object, "memberPermissions") ??
    readProperty(member as object, "permissions");
  try {
    const names = (field as { toArray?: () => string[] } | null | undefined)?.toArray?.();
    // A hand-built mock can return anything: keep only real permission names.
    return new Set(
      Array.isArray(names) ? names.filter((name): name is string => typeof name === "string") : [],
    );
  } catch {
    // A malformed toArray() must not crash the router; fail closed instead.
    return new Set();
  }
}

/**
 * Member permissions of a prefix message.
 *
 * `member.permissions` (the fallback in [`memberPermissionsOf`](#memberpermissionsof))
 * is guild-wide and ignores channel overwrites. Discord applies overwrites to
 * every real invocation and discord.js exposes the effective set through
 * `channel.permissionsFor(member)`, so use it whenever the payload provides a
 * usable one. Mocks, DMs, and partial messages keep the old behaviour.
 */
export function messageMemberPermissions(source: {
  channel?: { permissionsFor?: (member: unknown) => { toArray?: () => string[] } | null };
  member?: { permissions?: { toArray?: () => string[] } } | null;
  memberPermissions?: { toArray?: () => string[] } | null;
}): Set<string> {
  // The source arrives from an untyped payload exactly like the one
  // memberPermissionsOf() reads: every field goes through readProperty() so a
  // throwing channel/member/memberPermissions getter is a missing field
  // instead of a native TypeError.
  const channel = readProperty(source as object, "channel") as
    | { permissionsFor?: (member: unknown) => { toArray?: () => string[] } | null }
    | undefined;
  const member = readProperty(source as object, "member");
  const permissionsFor = readProperty(channel as object, "permissionsFor");
  if (member && typeof permissionsFor === "function") {
    try {
      const names = (
        permissionsFor.call(channel, member) as { toArray?: () => string[] } | null | undefined
      )?.toArray?.();
      // A hand-built mock can return anything: keep only real permission names.
      if (Array.isArray(names)) {
        return new Set(names.filter((name): name is string => typeof name === "string"));
      }
    } catch {
      // A malformed permissionsFor() must not crash the router; fall through.
    }
  }
  // Rebuild the fallback shape without explicit undefined values: the helper
  // is compiled with exactOptionalPropertyTypes, so `member: undefined` is not
  // assignable to an optional property.
  const fallback: Parameters<typeof memberPermissionsOf>[0] = {};
  const memberPermissions = readProperty(source as object, "memberPermissions");
  if (memberPermissions !== undefined) {
    fallback.memberPermissions = memberPermissions as { toArray?: () => string[] } | null;
  }
  if (member !== undefined && member !== null) {
    fallback.member = member as { permissions?: { toArray?: () => string[] } };
  }
  return memberPermissionsOf(fallback);
}

/**
 * Permissions held by the bot itself for one interaction.
 *
 * discord.js computes `appPermissions` from the interaction payload (the bot's
 * permissions in the channel, overwrites included) for guild interactions and
 * leaves it null in DMs. Same tolerance as [`memberPermissionsOf`](#memberpermissionsof):
 * an unreadable field is an empty set.
 */
export function appPermissionsOf(source: {
  appPermissions?: { toArray?: () => string[] } | null;
}): Set<string> {
  const field = readProperty(source as object, "appPermissions");
  try {
    const names = (field as { toArray?: () => string[] } | null | undefined)?.toArray?.();
    return new Set(
      Array.isArray(names) ? names.filter((name): name is string => typeof name === "string") : [],
    );
  } catch {
    // A malformed toArray() must not crash the router; fail closed instead.
    return new Set();
  }
}

/**
 * Permissions held by the bot itself for one prefix message.
 *
 * \`guild.members.me\` is the bot's own member, and the channel-scoped set honours
 * overwrites exactly like [`messageMemberPermissions`](#messagememberpermissions).
 * DMs, partial messages and mocks without a guild have no guild permissions,
 * so the set is empty.
 */
export function messageBotPermissions(source: {
  guild?: { members?: { me?: unknown } | null } | null;
  channel?: { permissionsFor?: (member: unknown) => { toArray?: () => string[] } | null };
}): Set<string> {
  const guild = readProperty(source as object, "guild");
  const members = readProperty(guild as object, "members");
  const me = readProperty(members as object, "me");
  const channel = readProperty(source as object, "channel");
  const permissionsFor = readProperty(channel as object, "permissionsFor");
  if (me && typeof permissionsFor === "function") {
    try {
      const names = (
        permissionsFor.call(channel, me) as { toArray?: () => string[] } | null | undefined
      )?.toArray?.();
      if (Array.isArray(names)) {
        return new Set(names.filter((name): name is string => typeof name === "string"));
      }
    } catch {
      // A malformed permissionsFor() must not crash the router; fail closed.
    }
  }
  return new Set();
}

/** One autocomplete choice, shaped like Discord's ApplicationCommandOptionChoice. */
export interface AutocompleteChoice {
  name: string;
  value: string | number;
  name_localizations?: Record<string, string>;
}

/** Only the localized names Discord accepts for a choice. */
function choiceLocalizations(value: unknown): Record<string, string> | undefined {
  if (!value || typeof value !== "object" || Array.isArray(value)) return undefined;
  const out: Record<string, string> = {};
  for (const [locale, text] of Object.entries(value)) {
    if (
      isDiscordLocale(locale) &&
      typeof text === "string" &&
      text.length > 0 &&
      text.length <= MAX_CHOICE_LENGTH
    ) {
      out[locale] = text;
    }
  }
  return Object.keys(out).length ? out : undefined;
}

/**
 * Keeps a handler's autocomplete result within what Discord accepts.
 *
 * Handlers are untyped at runtime and Discord rejects the whole response for
 * one bad entry: a list over 25, a choice without a 1-100 char name, or a value
 * that is not a 1-100 char string or finite number. Invalid entries are dropped
 * and the rest truncated, so a slightly wrong list still shows the picker
 * instead of failing it silently. Both the returned array and `ctx.respond()`
 * go through this, so a handler cannot bypass it.
 *
 * When the focused option's Discord type is known (3 string, 4 integer,
 * 10 number), the value must also match it: the autocomplete callback schema
 * has a separate choice shape per option type, so a string for an INTEGER
 * option or a fraction for an INTEGER one rejects the response as well.
 */
export function normalizeAutocompleteChoices(
  value: unknown,
  optionType?: number | null,
): AutocompleteChoice[] {
  if (!Array.isArray(value)) return [];
  const out: AutocompleteChoice[] = [];
  for (const entry of value) {
    if (out.length >= MAX_AUTOCOMPLETE_CHOICES) break;
    if (!entry || typeof entry !== "object") continue;
    // Entries are untyped at the edges: read each field through readProperty()
    // so one entry with a throwing getter is dropped like any other invalid
    // one instead of aborting the response and losing every valid choice.
    const name = readProperty(entry, "name");
    const rawValue = readProperty(entry, "value");
    const localizations = readProperty(entry, "name_localizations");
    if (typeof name !== "string" || !name || name.length > MAX_CHOICE_LENGTH) continue;
    let choiceValue: string | number;
    if (typeof rawValue === "string") {
      if (!rawValue || rawValue.length > MAX_CHOICE_LENGTH) continue;
      choiceValue = rawValue;
    } else if (typeof rawValue === "number" && Number.isFinite(rawValue)) {
      choiceValue = rawValue;
    } else {
      continue;
    }
    // Discord types each choice after the focused option: a string choice for
    // STRING, an int53 for INTEGER, a double for NUMBER. Drop a mismatched
    // value instead of sending a response the API rejects as a whole.
    if (optionType === 3 && typeof choiceValue !== "string") continue;
    if (optionType === 4 && (typeof choiceValue !== "number" || !Number.isSafeInteger(choiceValue))) {
      continue;
    }
    if (optionType === 10 && typeof choiceValue !== "number") continue;
    const choice: AutocompleteChoice = { name, value: choiceValue };
    const localized = choiceLocalizations(localizations);
    if (localized) choice.name_localizations = localized;
    out.push(choice);
  }
  return out;
}
/** Guild, member and user facts shared by every handler context. */
export interface HandlerContextBase {
  /** Guild the interaction came from, or null in DMs. */
  guildId: string | null;
  inGuild: boolean;
  /** Channel the interaction happened in, or null when the payload has none. */
  channelId: string | null;
  /** Discord locale of the interacting user, or null when absent or unknown. */
  locale: DiscordLocale | null;
  /** Discord locale of the guild, or null in DMs and when absent or unknown. */
  guildLocale: DiscordLocale | null;
  /** Permission names of the member, already including channel overwrites. */
  memberPermissions: Set<string>;
  /** Id of the member who triggered the interaction, or null when absent. */
  userId: string | null;
}

/** Fields read off an interaction payload, tolerating mocks and malformed data. */
function handlerContextOf(raw: unknown): HandlerContextBase {
  if (raw === null || typeof raw !== "object") {
    return {
      guildId: null,
      inGuild: false,
      channelId: null,
      locale: null,
      guildLocale: null,
      memberPermissions: new Set(),
      userId: null,
    };
  }
  // Every field is read through readProperty(): a hostile payload getter is
  // treated like a missing field instead of aborting the handler.
  const guildIdRaw = readProperty(raw, "guildId");
  // A guild channel always carries a snowflake string: anything else (a
  // number, an empty string from a mock) is treated like a DM rather than
  // making hasPermission() answer for a guild that does not exist.
  const guildId = typeof guildIdRaw === "string" && guildIdRaw ? guildIdRaw : null;
  const channelIdRaw = readProperty(raw, "channelId");
  const userIdRaw = readProperty(readProperty(raw, "user") as object, "id");
  const localeRaw = readProperty(raw, "locale");
  const guildLocaleRaw = readProperty(raw, "guildLocale");
  return {
    guildId,
    inGuild: guildId !== null,
    channelId: typeof channelIdRaw === "string" && channelIdRaw ? channelIdRaw : null,
    // Same normalisation as the command context: only a locale this package
    // knows reaches a handler, an unknown or malformed one is null.
    locale: isDiscordLocale(localeRaw) ? localeRaw : null,
    guildLocale: isDiscordLocale(guildLocaleRaw) ? guildLocaleRaw : null,
    memberPermissions: memberPermissionsOf(raw as PermissionSource),
    userId: typeof userIdRaw === "string" && userIdRaw ? userIdRaw : null,
  };
}

/** One button, select menu or modal submission. */
export interface ComponentContext extends HandlerContextBase {
  raw: unknown;
  customId: string;
  /** Segments after the first `_` of the custom id (`ticket_open_42` -> ["open", "42"]). */
  args: string[];
  /** Selected values of a select menu submission, in Discord's order; [] otherwise. */
  values: string[];
  /** Submitted modal text inputs by customId; {} for buttons and select menus. */
  fields: Record<string, string>;
  bot: SparkBot;
  /** Replies through the same never-throwing helper as the command context. */
  reply: (content: string, extra?: { ephemeral?: boolean }) => Promise<unknown>;
  /** Acknowledges the interaction; false when it cannot (already acknowledged, expired). */
  defer: (extra?: { ephemeral?: boolean }) => Promise<boolean>;
}

/** One autocomplete interaction. */
export interface AutocompleteContext extends HandlerContextBase {
  raw: unknown;
  /** Name of the command being completed, as Discord sends it. */
  commandName: string;
  /** Subcommand the focused option belongs to (`/admin ban` -> `"ban"`), or null. */
  subcommand: string | null;
  /** Subcommand group the focused option belongs to (`/admin member ban` -> `"member"`), or null. */
  subcommandGroup: string | null;
  /** What the member has typed into the focused option. */
  focused: string;
  /**
   * The focused option itself when the payload exposes it: its name, Discord
   * type number (3 string, 4 integer, 10 number) and typed value.
   */
  focusedOption: { name: string; type: number | null; value: string } | null;
  bot: SparkBot;
  /** Acknowledges the picker; an expired or already-acknowledged call is ignored. */
  respond: (choices: unknown[]) => Promise<unknown>;
}

export type ComponentHandler = {
  customId: string;
  run: (ctx: ComponentContext) => unknown | Promise<unknown>;
};

export type AutocompleteHandler = {
  command: string;
  run: (ctx: AutocompleteContext) => unknown | Promise<unknown>;
};

/** Never-throwing autocomplete acknowledgement. */
async function respondTo(
  raw: unknown,
  choices: unknown[],
  optionType?: number | null,
): Promise<unknown> {
  // The payload is untyped: an unreadable respond getter is a missing method.
  const respond = readProperty(raw as object, "respond");
  if (typeof respond !== "function") return undefined;
  try {
    return await respond.call(raw, normalizeAutocompleteChoices(choices, optionType));
  } catch {
    // Expired or already acknowledged: nothing left to answer.
    return undefined;
  }
}

/**
 * The text the member has typed into the focused autocomplete option, plus the
 * option itself when the payload exposes it.
 *
 * discord.js' `getFocused(true)` returns the whole option object
 * ({ name, type, value, focused }), while the argument-less call returns the
 * value. Accept both shapes: wrapper resolvers in tests and older versions may
 * return either, and discord.js throws when no option is focused.
 */
function focusedFrom(raw: unknown): { value: string; option: { name: string; type: number | null; value: string } | null } {
  // Every field is read through readProperty(): a hostile payload getter is a
  // missing field, not a reason to abort the autocomplete response.
  const options = readProperty(raw as object, "options") as
    | { getFocused?: (getFull?: boolean) => unknown }
    | null
    | undefined;
  const getFocused = readProperty(options as object, "getFocused");
  if (typeof getFocused !== "function") return { value: "", option: null };

  const coerce = (value: unknown): string | undefined => {
    if (typeof value === "string") return value;
    if (typeof value === "number") return String(value);
    if (value && typeof value === "object") {
      const nested = readProperty(value, "value");
      if (typeof nested === "string") return nested;
      if (typeof nested === "number") return String(nested);
    }
    return undefined;
  };
  const read = (
    value: unknown,
  ): { value: string; option: { name: string; type: number | null; value: string } | null } | null => {
    const text = coerce(value);
    if (text === undefined) return null;
    if (!value || typeof value !== "object") return { value: text, option: null };
    const name = readProperty(value, "name");
    const type = readProperty(value, "type");
    return {
      value: text,
      option: {
        name: typeof name === "string" ? name : "",
        // Only a real Discord option type number is useful to a handler.
        type: typeof type === "number" && Number.isFinite(type) ? type : null,
        value: text,
      },
    };
  };

  // Prefer the full object because it carries the option name and type, then
  // fall back to the argument-less call for resolvers with only the value form.
  // The method keeps `options` as its receiver: discord.js reads its own state.
  try {
    const full = read(getFocused.call(options, true));
    if (full) return full;
  } catch {
    // No focused option, or a resolver with only the value form.
  }
  try {
    const plain = read(getFocused.call(options));
    if (plain) return plain;
  } catch {
    // No focused option.
  }
  return { value: "", option: null };
}

/**
 * Discord type number of the focused autocomplete option (3 string, 4 integer,
 * 10 number), or null when the payload does not expose the full option object.
 */
export function focusedOptionType(raw: unknown): number | null {
  return focusedFrom(raw).option?.type ?? null;
}

/** Selected values of a select menu submission, or [] for the other kinds. */
function selectValues(raw: unknown): string[] {
  // An unreadable `values` getter is treated like a missing field: the
  // handler still runs with no values instead of being rejected.
  const values = readProperty(raw as object, "values");
  return Array.isArray(values)
    ? values.filter((value): value is string => typeof value === "string")
    : [];
}

/** Stores one modal field as an own property (`__proto__` is a legal customId). */
function setField(out: Record<string, string>, key: string, value: string): void {
  Object.defineProperty(out, key, { value, enumerable: true, writable: true, configurable: true });
}

/**
 * Submitted modal text inputs by customId.
 *
 * discord.js exposes them as `interaction.fields.fields`, a Collection of
 * TextInputComponent (iterating a Collection yields [customId, component]
 * pairs); mocks and older shapes may hand an array of components, a Map, or the
 * collection directly. Anything unreadable is skipped rather than rejecting
 * the handler.
 */
function modalFields(raw: unknown): Record<string, string> {
  const out: Record<string, string> = {};
  // Same rule as selectValues(): an unreadable fields getter is a missing
  // field, not a reason to reject the handler.
  const container = readProperty(raw as object, "fields");
  if (!container || typeof container !== "object") return out;
  let fields: unknown = container;
  try {
    if ("fields" in container) fields = (container as { fields?: unknown }).fields;
  } catch {
    return out;
  }
  if (!fields || typeof fields !== "object") return out;
  try {
    for (const entry of fields as Iterable<unknown>) {
      const component = Array.isArray(entry) ? entry[1] : entry;
      const id = (component as { customId?: unknown } | null)?.customId;
      const value = (component as { value?: unknown } | null)?.value;
      if (typeof id === "string" && id && typeof value === "string") setField(out, id, value);
    }
  } catch {
    // A malformed collection must not reject the router; keep what was read.
  }
  return out;
}

export class InteractionRouter {
  readonly components = new Map<string, ComponentHandler>();
  readonly autocomplete = new Map<string, AutocompleteHandler>();

  onComponent(handler: ComponentHandler): this {
    // Handlers come from untyped .js modules and hand-built registries: a
    // nullish entry used to throw on its first property read instead of
    // naming the argument.
    if (!handler || typeof handler !== "object") {
      throw new Error("Invalid component handler: expected an object with customId and run");
    }
    // A handler without a callable run can never answer its interaction; fail
    // at registration like a duplicate or a malformed customId does.
    if (typeof handler.run !== "function") {
      throw new Error("Invalid component handler: run must be a function");
    }
    const head = customIdHead({ customId: handler.customId });
    if (!head) {
      throw new Error(`Invalid component customId: ${JSON.stringify(handler.customId)}`);
    }
    if (head !== handler.customId.toLowerCase()) {
      // dispatch() looks handlers up by the first `_` segment, so an id with
      // more segments can never fire. Reject it instead of registering a
      // handler that silently shadows the head or never matches.
      throw new Error(
        `Component customId must be a single segment: registered ${JSON.stringify(handler.customId)}, matched as ${JSON.stringify(head)}`,
      );
    }
    // A second handler for the same head used to replace the first silently,
    // exactly like a duplicate command name would have. Ids are matched
    // case-insensitively, so "Ticket" collides with "ticket" too.
    if (this.components.has(head)) {
      throw new Error(`Duplicate component handler: ${handler.customId}`);
    }
    this.components.set(head, handler);
    return this;
  }

  onAutocomplete(handler: AutocompleteHandler): this {
    // Untyped callers reach this from plain JavaScript: a non-string command
    // used to fail later with `toLowerCase is not a function`.
    if (typeof handler?.command !== "string" || !handler.command) {
      throw new Error("Autocomplete command must be a non-empty string");
    }
    // Same reasoning as onComponent(): a handler without a callable run would
    // register and then fail when its picker opens.
    if (typeof handler.run !== "function") {
      throw new Error("Invalid autocomplete handler: run must be a function");
    }
    const command = handler.command.toLowerCase();
    // Same shadowing problem as components, and command names are matched
    // case-insensitively as well.
    if (this.autocomplete.has(command)) {
      throw new Error(`Duplicate autocomplete handler: ${handler.command}`);
    }
    this.autocomplete.set(command, handler);
    return this;
  }

  async dispatch(raw: unknown, bot: unknown): Promise<{ ok: boolean; reason?: string; value?: unknown }> {
    const kind = interactionKind(raw);
    if (kind === "autocomplete") {
      // commandName comes from an untyped payload: a non-string used to throw
      // from toLowerCase(), and only a string can name a registered handler.
      // readProperty() also treats a throwing getter as a missing name.
      const rawName = readProperty(raw as object, "commandName");
      const commandName = typeof rawName === "string" ? rawName : "";
      const handler = this.autocomplete.get(commandName.toLowerCase());
      if (!handler) return { ok: false, reason: "no-autocomplete" };
      const focused = focusedFrom(raw);
      // Autocomplete for a subcommand arrives nested under it, exactly like a
      // slash invocation: one handler per command still needs to know which
      // branch the focused option belongs to.
      const { subcommand, subcommandGroup } = subcommandsFromSlash(raw);
      const optionType = focused.option?.type ?? null;
      const value = await handler.run({
        raw,
        focused: focused.value,
        focusedOption: focused.option,
        bot: bot as SparkBot,
        commandName,
        subcommand,
        subcommandGroup,
        ...handlerContextOf(raw),
        respond: (choices) =>
          respondTo(raw, Array.isArray(choices) ? choices : [], optionType),
      });
      // The value is returned untouched: routeInteraction() normalises it
      // against focusedOptionType() before acknowledging it.
      return { ok: true, value };
    }
    if (kind === "button" || kind === "select" || kind === "modal") {
      const head = customIdHead(raw);
      if (!head) return { ok: false, reason: "bad-custom-id" };
      const handler = this.components.get(head);
      if (!handler) return { ok: false, reason: "no-component" };
      // customIdHead() read the id once; a stateful getter can still return
      // something else on the second read, so keep the string contract here.
      const customIdRaw = readProperty(raw as object, "customId");
      if (typeof customIdRaw !== "string") return { ok: false, reason: "bad-custom-id" };
      const customId = customIdRaw;
      const args = customId.split("_").slice(1);
      const value = await handler.run({
        raw,
        customId,
        args,
        bot: bot as SparkBot,
        ...handlerContextOf(raw),
        values: selectValues(raw),
        fields: modalFields(raw),
        // replyTo() already swallows its own errors, so this never rejects.
        reply: (content, extra) => replyTo(raw, content, extra),
        defer: (extra) => deferTo(raw, extra),
      });
      return { ok: true, value };
    }
    return { ok: false, reason: kind };
  }
}
