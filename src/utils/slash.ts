import type { CommandDefinition, CommandOption } from "../types.js";
import { defaultMemberPermissions } from "./discord-permissions.js";

const TYPE_MAP: Record<NonNullable<CommandOption["type"]>, number> = {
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

export function toSlashPayload(command: CommandDefinition): Record<string, unknown> {
  // Public helper: a hand-built definition can bypass CommandRegistry, so a
  // malformed options field must not turn into `map is not a function`.
  const options = Array.isArray(command.options) ? command.options : [];
  const payload: Record<string, unknown> = {
    name: command.name,
    description: command.description,
    options: options
      .filter((option) => option && typeof option === "object")
      .map((option) => {
        const entry: Record<string, unknown> = {
          name: option.name,
          description: option.description,
          type: TYPE_MAP[option.type ?? "string"],
          required: option.required ?? false,
          choices: option.choices,
        };
        // Discord only sends autocomplete interactions for options registered
        // with this flag, so it must reach the payload.
        if (option.autocomplete === true) entry["autocomplete"] = true;
        return entry;
      }),
  };
  // Discord defaults dm_permission to true. A command that can only run in a
  // guild must opt out or it stays visible in the DM picker and is only
  // rejected at runtime. A permissions gate is guild-only too: guild
  // permissions do not exist in DMs, so checkCommandAccess always denies it.
  // `defaultMemberPermissions` also normalises the field, so a malformed
  // `permissions` value throws here instead of registering the command public.
  const gated = defaultMemberPermissions(command);
  if (command.guildOnly === true || gated !== undefined) {
    payload["dm_permission"] = false;
  }
  if (gated !== undefined) {
    payload["default_member_permissions"] = gated;
  }
  return payload;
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
  const [name = "", ...args] = body.split(/\s+/);
  if (!name) return null;
  return { name: name.toLowerCase(), args };
}

export function optionsFromSlash(raw: unknown): Record<string, unknown> {
  // Nothing to read from a nullish payload; return the same empty map as an
  // interaction without options instead of throwing on a property access.
  if (raw === null || typeof raw !== "object") return {};
  const ix = raw as {
    options?: { data?: Array<{ name: string; value?: unknown }>; get?: (name: string) => { value?: unknown } | null };
  };
  const out: Record<string, unknown> = {};
  const data = ix.options?.data;
  if (Array.isArray(data)) {
    for (const item of data) {
      if (item?.name) out[item.name] = item.value;
    }
    return out;
  }
  return out;
}

export function optionsFromPrefix(args: string[], spec: CommandOption[] = []): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  // Same reasoning as toSlashPayload: keep the helper total for callers that
  // pass an untyped .js definition instead of a validated one.
  if (!Array.isArray(args) || !Array.isArray(spec)) return out;
  spec.forEach((option, index) => {
    if (!option || typeof option !== "object") return;
    const value: unknown = args[index];
    if (value === undefined) return;
    // Positional args are typed string[], but the helper is exported to plain
    // JavaScript: boolean coercion used to call toLowerCase() on a number and
    // abort the whole invocation. String() covers every primitive.
    const raw = typeof value === "string" ? value : String(value);
    if (option.type === "integer" || option.type === "number") {
      const n = Number(raw);
      out[option.name] = Number.isFinite(n) ? n : raw;
      return;
    }
    if (option.type === "boolean") {
      out[option.name] = ["1", "true", "yes", "on"].includes(raw.toLowerCase());
      return;
    }
    out[option.name] = raw;
  });
  return out;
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
  const payload = extra?.ephemeral ? { content, ephemeral: true } : content;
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
