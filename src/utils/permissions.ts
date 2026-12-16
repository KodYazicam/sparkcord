import type { CommandDefinition } from "../types.js";
import { commandPermissionNames, permissionBits } from "./discord-permissions.js";

export interface PermissionContext {
  userId: string;
  inGuild: boolean;
  memberPermissions?: Set<string>;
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
  return typeof iterable[Symbol.iterator] === "function"
    ? (permissions as Iterable<unknown>)
    : [];
}

/**
 * Discord's ADMINISTRATOR bit implies every other guild permission and
 * bypasses channel overwrites. discord.js reports exactly that flag for a
 * guild owner, so the check must be case-insensitive and explicit.
 */
export function isAdministrator(permissions?: Set<string>): boolean {
  for (const name of permissionEntries(permissions)) {
    // Downstream code builds these sets by hand; a raw flag or a nullish entry
    // is a caller mistake, not a reason for a boolean helper to throw.
    if (typeof name === "string" && name.toLowerCase() === "administrator") return true;
  }
  return false;
}

/** OR of every permission name the member holds that sparkcord can resolve. */
function memberBits(permissions?: Set<string>): bigint {
  let bits = 0n;
  for (const name of permissionEntries(permissions)) {
    if (typeof name !== "string") continue;
    const value = permissionBits(name);
    if (value !== undefined) bits |= value;
  }
  return bits;
}

/**
 * Runtime counterpart of `toPermissionBitfield`: resolve both sides through the
 * same case-insensitive, alias-aware table so a name that validated and
 * registered cannot deny the member who actually holds that bit.
 */
function grants(permission: string, permissions: Set<string> | undefined, bits: bigint): boolean {
  const value = permissionBits(permission);
  if (value !== undefined) return (bits & value) !== 0n;
  // Not in the table (a future flag): stay fail-closed, but match the name
  // case-insensitively like the rest of the permission API.
  const wanted = typeof permission === "string" ? permission.toLowerCase() : "";
  for (const name of permissionEntries(permissions)) {
    if (typeof name === "string" && name.toLowerCase() === wanted) return true;
  }
  return false;
}

/** True when `userId` is listed in the bot's owner ids. */
export function isOwner(userId: string, owners: string[] = []): boolean {
  // A bare string from an untyped JS caller would be substring-matched by
  // includes(), so "4" would count as an owner when owners is "42". Only a
  // real list can grant owner access.
  if (!Array.isArray(owners)) return false;
  return owners.includes(userId);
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
  // hand them null or a primitive: fail closed instead of reading inGuild off
  // it and throwing out of a boolean check.
  if (!ctx || typeof ctx !== "object") return false;
  if (!ctx.inGuild) return false;
  if (isAdministrator(ctx.memberPermissions)) return true;
  return grants(permission, ctx.memberPermissions, memberBits(ctx.memberPermissions));
}

/**
 * Permission list from an untyped JS caller; non-string entries are ignored.
 * Returns null for a non-array so the callers can fail closed: a bare string
 * used to normalise to an empty list, which made hasAllPermissions() answer
 * true without checking anything.
 */
function permissionNames(permissions: readonly string[]): string[] | null {
  if (!Array.isArray(permissions)) return null;
  return permissions.filter((permission): permission is string => typeof permission === "string");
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
  if (command.ownerOnly && !isOwner(context.userId, owners)) {
    return "This command is owner-only.";
  }
  if (command.guildOnly && !context.inGuild) {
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
    if (!context.inGuild) return "This command can only be used in a server.";
    const missing = permissions.filter((p) => !hasPermission(context, p));
    if (missing.length) return `Missing permission: ${missing.join(", ")}`;
  }
  return null;
}
