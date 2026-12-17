import type { CommandDefinition } from "../types.js";
import { botPermissionNames, commandPermissionNames, permissionBits } from "./discord-permissions.js";

export interface PermissionContext {
  userId: string;
  inGuild: boolean;
  memberPermissions?: Set<string>;
  /** Permission names held by the bot itself, e.g. from `interaction.appPermissions`. */
  botPermissions?: Set<string>;
}

/**
 * Iterable of member permission names for an untyped caller.
 *
 * These helpers are exported to plain JavaScript and downstream code builds
 * the sets by hand: a raw number or a plain object used to crash the whole
 * check with "permissions is not iterable" instead of failing closed. A bare
 * string is not a permission set either - iterating it would compare single
 * characters - so only real iterables count.
 */
function permissionEntries(permissions: unknown): Iterable<unknown> {
  if (!permissions || typeof permissions === "string") return [];
  const iterable = permissions as { [Symbol.iterator]?: unknown };
  // An object with a throwing Symbol.iterator getter must fail closed like a
  // non-iterable one, not escape from a boolean helper.
  let factory: unknown;
  try {
    factory = iterable[Symbol.iterator];
  } catch {
    return [];
  }
  return typeof factory === "function" ? (permissions as Iterable<unknown>) : [];
}

/**
 * Reads one property of an untyped context, treating a throwing getter as a
 * missing field. Permission helpers are exported to plain JavaScript and are
 * called with interaction-shaped objects, which a mock can make unreadable.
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
 * Visits the entries of an untyped permission iterable, stopping quietly when
 * the collection itself is malformed.
 *
 * `for...of` is not used here: it calls the caller's `next()` for every entry
 * and `return()` when the visitor stops early, and both can throw. An iterable
 * that yields usable names and then breaks must keep the names read so far
 * instead of escaping from a boolean helper.
 */
function eachPermission(permissions: unknown, visit: (name: unknown) => boolean | void): void {
  let iterator: unknown;
  try {
    iterator = (permissionEntries(permissions) as {
      [Symbol.iterator](): unknown;
    })[Symbol.iterator]();
  } catch {
    return;
  }
  if (!iterator || typeof iterator !== "object") return;
  let next: unknown;
  try {
    next = (iterator as { next?: unknown }).next;
  } catch {
    return;
  }
  if (typeof next !== "function") return;
  for (;;) {
    let step: unknown;
    try {
      step = (next as () => unknown).call(iterator);
    } catch {
      return;
    }
    if (!step || typeof step !== "object") return;
    let done: unknown;
    let value: unknown;
    try {
      done = (step as { done?: unknown }).done;
      value = (step as { value?: unknown }).value;
    } catch {
      return;
    }
    if (done) return;
    if (visit(value) === true) {
      // Stopping early normally closes the iterator; keep that cleanup for
      // generators, but a throwing return() must not undo the answer that was
      // already read.
      try {
        const close = (iterator as { return?: unknown }).return;
        if (typeof close === "function") close.call(iterator);
      } catch {
        // Ignored: the visitor already decided the result.
      }
      return;
    }
  }
}

/**
 * Discord's ADMINISTRATOR bit implies every other guild permission and
 * bypasses channel overwrites. discord.js reports exactly that flag for a
 * guild owner, so the check must be case-insensitive and explicit.
 */
function administratorOf(permissions: unknown): boolean {
  let administrator = false;
  eachPermission(permissions, (name) => {
    // Downstream code builds these sets by hand; a raw flag or a nullish entry
    // is a caller mistake, not a reason for a boolean helper to throw.
    if (typeof name === "string" && name.toLowerCase() === "administrator") {
      administrator = true;
      return true;
    }
    return false;
  });
  return administrator;
}

export function isAdministrator(permissions?: Set<string>): boolean {
  return administratorOf(permissions);
}

/** OR of every permission name the member holds that sparkcord can resolve. */
function memberBits(permissions: unknown): bigint {
  let bits = 0n;
  eachPermission(permissions, (name) => {
    if (typeof name !== "string") return;
    const value = permissionBits(name);
    if (value !== undefined) bits |= value;
  });
  return bits;
}

/**
 * Runtime counterpart of `toPermissionBitfield`: resolve both sides through the
 * same case-insensitive, alias-aware table so a name that validated and
 * registered cannot deny the member who actually holds that bit.
 */
function grants(permission: string, permissions: unknown, bits: bigint): boolean {
  const value = permissionBits(permission);
  if (value !== undefined) return (bits & value) !== 0n;
  // Not in the table (a future flag): stay fail-closed, but match the name
  // case-insensitively like the rest of the permission API.
  const wanted = typeof permission === "string" ? permission.toLowerCase() : "";
  let held = false;
  eachPermission(permissions, (name) => {
    if (typeof name === "string" && name.toLowerCase() === wanted) {
      held = true;
      return true;
    }
    return false;
  });
  return held;
}

/** True when `userId` is listed in the bot's owner ids. */
export function isOwner(userId: string, owners: string[] = []): boolean {
  // A bare string from an untyped JS caller would be substring-matched by
  // includes(), so "4" would count as an owner when owners is "42". Only a
  // real list can grant owner access.
  if (!Array.isArray(owners)) return false;
  try {
    return owners.includes(userId);
  } catch {
    // A malformed array-like (a proxy with a throwing includes) grants nothing.
    return false;
  }
}

/**
 * Guild permission check shared by commands, components, and user code.
 * Administrator implies every guild permission; DMs never satisfy a guild
 * permission because there is no member permission set to check.
 */
export function hasPermission(
  ctx: Pick<PermissionContext, "inGuild" | "memberPermissions">,
  permission: string,
): boolean {
  // These helpers are exported to plain JavaScript and downstream code can
  // hand them null, a primitive, or an object with a throwing getter: fail
  // closed instead of throwing out of a boolean check.
  if (!ctx || typeof ctx !== "object") return false;
  if (!readField(ctx, "inGuild")) return false;
  const permissions = readField(ctx, "memberPermissions");
  if (administratorOf(permissions)) return true;
  return grants(permission, permissions, memberBits(permissions));
}

/**
 * Permission list from an untyped JS caller; non-string entries are ignored.
 * Returns null for a non-array so the callers can fail closed: a bare string
 * used to normalise to an empty list, which made hasAllPermissions() answer
 * true without checking anything.
 */
function permissionNames(permissions: readonly string[]): string[] | null {
  if (!Array.isArray(permissions)) return null;
  try {
    return permissions.filter((permission): permission is string => typeof permission === "string");
  } catch {
    // A proxy array with a throwing getter is as malformed as a non-array.
    return null;
  }
}

/**
 * True when the member holds at least one of `permissions`.
 *
 * `Administrator` satisfies every named permission, and an empty list is
 * `false` (there is nothing to hold). Follows the same guild and
 * case-insensitive rules as `hasPermission`.
 */
export function hasAnyPermission(
  ctx: Pick<PermissionContext, "inGuild" | "memberPermissions">,
  permissions: readonly string[],
): boolean {
  if (!ctx || typeof ctx !== "object") return false;
  const names = permissionNames(permissions);
  return names !== null && names.some((permission) => hasPermission(ctx, permission));
}

/**
 * True when the member holds every one of `permissions`.
 *
 * `Administrator` satisfies every named permission, and an empty list is
 * `true` (vacuously, like `Array.prototype.every`). A non-array value is
 * rejected (`false`) rather than treated as an empty list, so a malformed gate
 * never passes. Follows the same guild and case-insensitive rules as
 * `hasPermission`.
 */
export function hasAllPermissions(
  ctx: Pick<PermissionContext, "inGuild" | "memberPermissions">,
  permissions: readonly string[],
): boolean {
  if (!ctx || typeof ctx !== "object") return false;
  const names = permissionNames(permissions);
  return names !== null && names.every((permission) => hasPermission(ctx, permission));
}

export function checkCommandAccess(
  command: CommandDefinition,
  ctx: PermissionContext,
  owners: string[] = [],
): string | null {
  // Both arguments reach this from untyped JavaScript and from hand-built
  // registry entries: a nullish command used to throw on its first property
  // read, and a nullish context made every gate below crash instead of
  // denying. Fail closed with the documented denial string instead.
  if (!command || typeof command !== "object") {
    return "This command has an invalid permission configuration.";
  }
  const context: PermissionContext =
    ctx && typeof ctx === "object"
      ? ctx
      : { userId: "", inGuild: false, memberPermissions: new Set<string>() };
  if (readField(command, "ownerOnly") && !isOwner(readField(context, "userId") as string, owners)) {
    return "This command is owner-only.";
  }
  if (readField(command, "guildOnly") && !readField(context, "inGuild")) {
    return "This command can only be used in a server.";
  }
  // Fail closed on a malformed field: an untyped .js command with
  // `permissions: "BanMembers"` used to throw here (outside the caller's
  // try/catch) and a Set used to skip the gate entirely.
  let permissions: string[];
  try {
    permissions = commandPermissionNames(command);
  } catch {
    return "This command has an invalid permission configuration.";
  }
  if (permissions.length) {
    if (!readField(context, "inGuild")) return "This command can only be used in a server.";
    const missing = permissions.filter((p) => !hasPermission(context, p));
    if (missing.length) return `Missing permission: ${missing.join(", ")}`;
  }
  // The bot's own permissions are checked exactly like the member's: the same
  // name table, the same Administrator implication, and guild only (Discord
  // has no guild permissions in DMs). A malformed field fails closed here too.
  let botPermissions: string[];
  try {
    botPermissions = botPermissionNames(command);
  } catch {
    return "This command has an invalid permission configuration.";
  }
  if (botPermissions.length) {
    if (!readField(context, "inGuild")) return "This command can only be used in a server.";
    const held = readField(context, "botPermissions");
    // hasPermission() reads the set like any other untyped value; rebuild the
    // shape without an explicit undefined for exactOptionalPropertyTypes.
    const botContext: Pick<PermissionContext, "inGuild" | "memberPermissions"> = { inGuild: true };
    if (held !== undefined) botContext.memberPermissions = held as Set<string>;
    const missing = botPermissions.filter((p) => !hasPermission(botContext, p));
    if (missing.length) return `I am missing permission: ${missing.join(", ")}`;
  }
  return null;
}
