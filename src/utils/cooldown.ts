import type { CommandType, CooldownScope } from "../types.js";

/**
 * Milliseconds for an untyped `seconds` value, or null when it is not a finite
 * number.
 *
 * `remaining()` is exported to plain JavaScript: numeric strings and BigInts
 * keep working through `Number()`, while a Symbol or an object with a hostile
 * `valueOf` becomes null instead of throwing from the arithmetic.
 */
function windowMs(seconds: unknown): number | null {
  try {
    const value = Number(seconds);
    return Number.isFinite(value) ? value * 1000 : null;
  } catch {
    return null;
  }
}

/**
 * Text for one key segment.
 *
 * Template literals throw on a Symbol and call an object's `toString()`, and
 * `cooldownKey()` is exported to plain JavaScript: fall back to the type name
 * when the value cannot be stringified.
 */
function keyPart(value: unknown): string {
  try {
    return String(value);
  } catch {
    return typeof value;
  }
}

export class CooldownStore {
  private readonly hits = new Map<string, number>();

  remaining(key: string, seconds: number, now = Date.now()): number {
    // Both values reach this exported method from plain JavaScript: a Symbol
    // or BigInt `seconds` and a non-numeric `now` used to throw here.
    const at = typeof now === "number" && Number.isFinite(now) ? now : Date.now();
    this.gc(at);
    const until = this.hits.get(key) ?? 0;
    const left = until - at;
    if (left > 0) return left;
    const window = windowMs(seconds);
    if (window !== null) this.hits.set(key, at + window);
    return 0;
  }

  clear(key?: string): void {
    if (key) this.hits.delete(key);
    else this.hits.clear();
  }

  get size(): number {
    return this.hits.size;
  }

  private gc(now: number): void {
    if (this.hits.size < 500) return;
    for (const [key, until] of this.hits) {
      if (until <= now) this.hits.delete(key);
    }
  }
}

/**
 * Bucket key for a command cooldown.
 *
 * The default `user` scope keeps the historical `command:userId` shape so
 * existing stores and manual `cooldowns.clear("ping:123")` calls keep working.
 * `guild` scope shares one window between every member of a guild, and
 * `channel` scope between everyone using one channel; when their id is
 * missing (DMs for `guild`, a payload without a channel for `channel`) there
 * is nothing to share, so both fall back to the user bucket.
 *
 * Chat-input commands keep that exact shape. A USER/MESSAGE command with the
 * same name is a different Discord command, so its type prefixes the key
 * (`user:report:123`) instead of sharing the chat window.
 */
export function cooldownKey(
  command: string,
  userId: string,
  scope: CooldownScope = "user",
  guildId?: string | null,
  commandType: CommandType = "chat",
  channelId?: string | null,
): string {
  // Every segment is untyped at the edges (plain JavaScript callers, a raw
  // gateway id): keyPart() keeps a Symbol or a hostile object from throwing
  // out of a helper that only builds a string.
  const kind = commandType === "chat" ? "" : `${keyPart(commandType)}:`;
  if (scope === "guild" && guildId) return `${kind}${keyPart(command)}:guild:${keyPart(guildId)}`;
  if (scope === "channel" && channelId) {
    return `${kind}${keyPart(command)}:channel:${keyPart(channelId)}`;
  }
  return `${kind}${keyPart(command)}:${keyPart(userId)}`;
}
