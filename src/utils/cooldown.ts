import type { CooldownScope } from "../types.js";

export class CooldownStore {
  private readonly hits = new Map<string, number>();

  remaining(key: string, seconds: number, now = Date.now()): number {
    this.gc(now);
    const until = this.hits.get(key) ?? 0;
    const left = until - now;
    if (left > 0) return left;
    this.hits.set(key, now + seconds * 1000);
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
 * `guild` scope shares one window between every member of a guild; outside a
 * guild (DMs) there is nothing to share, so it falls back to the user bucket.
 */
export function cooldownKey(
  command: string,
  userId: string,
  scope: CooldownScope = "user",
  guildId?: string | null,
): string {
  if (scope === "guild" && guildId) return `${command}:guild:${guildId}`;
  return `${command}:${userId}`;
}
