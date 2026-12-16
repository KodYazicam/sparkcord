import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { SparkBot } from "../src/client.js";
import { checkPrefixInvocation, optionsFromPrefix } from "../src/utils/slash.js";
import type { CommandContext, CommandDefinition, CommandOption } from "../src/types.js";

const spec: CommandOption[] = [
  { name: "user", description: "who", type: "user", required: true },
  { name: "reason", description: "why", type: "string" },
];

const adminSpec: CommandOption[] = [
  {
    name: "member",
    description: "member tools",
    type: "subcommandGroup",
    options: [
      {
        name: "ban",
        description: "ban a member",
        type: "subcommand",
        options: [
          { name: "user", description: "who", type: "user", required: true },
          { name: "days", description: "how long", type: "integer" },
        ],
      },
    ],
  },
];

describe("checkPrefixInvocation", () => {
  it("accepts a complete invocation and keeps the mapping", () => {
    const check = checkPrefixInvocation(["42", "spam"], spec);
    expect(check.issues).toEqual([]);
    expect(check.options).toEqual({ user: "42", reason: "spam" });
    expect(check.subcommand).toBeNull();
    expect(check.subcommandGroup).toBeNull();
  });

  it("reports a missing required option", () => {
    expect(checkPrefixInvocation([], spec).issues).toEqual(["Missing required option: user"]);
    // The optional option after it is not reported.
    expect(checkPrefixInvocation(["42"], spec).issues).toEqual([]);
  });

  it("enforces choices", () => {
    const modes: CommandOption[] = [
      {
        name: "mode",
        description: "mode",
        choices: [
          { name: "Fast", value: "fast" },
          { name: "Slow", value: "slow" },
        ],
      },
    ];
    expect(checkPrefixInvocation(["fast"], modes).issues).toEqual([]);
    expect(checkPrefixInvocation(["turbo"], modes).issues).toEqual([
      "Option mode must be one of: fast, slow",
    ]);
  });

  it("enforces integer and number types", () => {
    const numbers: CommandOption[] = [
      { name: "count", description: "count", type: "integer" },
      { name: "ratio", description: "ratio", type: "number" },
    ];
    expect(checkPrefixInvocation(["3", "1.5"], numbers).issues).toEqual([]);
    expect(checkPrefixInvocation(["3.5"], numbers).issues).toEqual([
      "Option count must be an integer (got 3.5)",
    ]);
    expect(checkPrefixInvocation(["3", "abc"], numbers).issues).toEqual([
      "Option ratio must be a number (got abc)",
    ]);
  });

  it("keeps unrecognised boolean tokens and reports them", () => {
    const flags: CommandOption[] = [{ name: "on", description: "on", type: "boolean" }];
    expect(optionsFromPrefix(["yes"], flags)).toEqual({ on: true });
    expect(optionsFromPrefix(["OFF"], flags)).toEqual({ on: false });
    expect(optionsFromPrefix(["maybe"], flags)).toEqual({ on: "maybe" });
    expect(checkPrefixInvocation(["maybe"], flags).issues).toEqual([
      "Option on must be a boolean (true/false/yes/no/on/off/1/0), got maybe",
    ]);
  });

  it("validates the options of the invoked subcommand", () => {
    expect(checkPrefixInvocation(["member", "ban", "42", "7"], adminSpec).issues).toEqual([]);
    expect(checkPrefixInvocation(["member", "ban"], adminSpec).issues).toEqual([
      "Missing required option: user",
    ]);
    expect(checkPrefixInvocation(["member", "ban", "42", "x"], adminSpec).issues).toEqual([
      "Option days must be an integer (got x)",
    ]);
  });

  it("validates a top-level subcommand without a group", () => {
    const admin: CommandOption[] = [{ name: "ban", description: "ban", type: "subcommand", options: spec }];
    expect(checkPrefixInvocation(["ban", "42"], admin).issues).toEqual([]);
    expect(checkPrefixInvocation(["ban"], admin).issues).toEqual(["Missing required option: user"]);
  });

  it("formats non-primitive choice values without throwing", () => {
    const weird = [
      {
        name: "x",
        description: "x",
        choices: [
          { name: "a", value: { nested: true } },
          { name: "b", value: null },
          { name: "c", value: true },
        ],
      },
    ] as never;
    expect(checkPrefixInvocation(["nope"], weird).issues[0]).toContain('{"nested":true}');
    expect(checkPrefixInvocation(["nope"], weird).issues[0]).toContain("null");
    const hostile = {
      toJSON() {
        throw new Error("boom");
      },
      toString() {
        throw new Error("boom");
      },
    };
    const hostileSpec = [{ name: "x", description: "x", choices: [{ name: "a", value: hostile }] }] as never;
    expect(checkPrefixInvocation(["nope"], hostileSpec).issues).toEqual([
      "Option x must be one of: [object Object]",
    ]);
  });

  it("reports an unknown subcommand and a group without one", () => {
    expect(checkPrefixInvocation(["nope"], adminSpec).issues).toEqual(["Unknown subcommand: nope"]);
    expect(checkPrefixInvocation(["member"], adminSpec).issues).toEqual([
      "Missing subcommand for group: member",
    ]);
    expect(checkPrefixInvocation(["member", "nope"], adminSpec).issues).toEqual([
      "Unknown subcommand: nope",
    ]);
    // No arguments at all is still a legal root invocation.
    expect(checkPrefixInvocation([], adminSpec).issues).toEqual([]);
  });

  it("stays total for untyped arguments and specs", () => {
    expect(checkPrefixInvocation([], []).issues).toEqual([]);
    expect(checkPrefixInvocation("x" as never, spec).issues).toEqual([]);
    expect(checkPrefixInvocation(["42"], "x" as never).issues).toEqual([]);
    expect(checkPrefixInvocation(["42"], [null] as never).issues).toEqual([]);
  });
});

function makeBot(
  definition: CommandDefinition,
  options: { denyReplies?: boolean } = {},
): { bot: SparkBot; seen: CommandContext[]; replies: unknown[] } {
  const bot = new SparkBot({
    commandsDir: mkdtempSync(join(tmpdir(), "sparkcord-")),
    autoRegister: false,
    denyReplies: options.denyReplies ?? true,
  });
  const seen: CommandContext[] = [];
  const replies: unknown[] = [];
  bot.commands.register({
    definition: {
      ...definition,
      run: (ctx) => {
        seen.push(ctx as CommandContext);
        return "ran";
      },
    },
    path: `${definition.name}.ts`,
  });
  return { bot, seen, replies };
}

function message(content: string, replies: unknown[]) {
  return {
    author: { bot: false, id: "u1" },
    content,
    guildId: "g1",
    member: { permissions: { toArray: () => [] } },
    reply: async (payload: unknown) => {
      replies.push(payload);
    },
  };
}

describe("prefix usage validation through SparkBot", () => {
  const buy: CommandDefinition = { name: "buy", description: "buy", options: spec, run: () => undefined };

  it("replies and skips a command with a missing required option", async () => {
    const { bot, seen, replies } = makeBot(buy);
    const result = await bot.handleMessage(message("!buy", replies));
    expect(result).toEqual({ ok: false, reason: "usage" });
    expect(seen).toHaveLength(0);
    expect(replies).toEqual([
      { content: "Invalid usage for !buy: Missing required option: user", ephemeral: true },
    ]);
  });

  it("runs when the required option is provided", async () => {
    const { bot, seen, replies } = makeBot(buy);
    const result = await bot.handleMessage(message("!buy 42", replies));
    expect(result.ok).toBe(true);
    expect(seen).toHaveLength(1);
    expect(replies).toHaveLength(0);
  });

  it("does not start a cooldown for an invalid invocation", async () => {
    const { bot, replies } = makeBot({ ...buy, cooldown: 60 });
    await bot.handleMessage(message("!buy", replies));
    expect(bot.cooldowns.size).toBe(0);
    await bot.handleMessage(message("!buy 42", replies));
    expect(bot.cooldowns.size).toBe(1);
  });

  it("stays silent with denyReplies: false", async () => {
    const { bot, replies } = makeBot(buy, { denyReplies: false });
    const result = await bot.handleMessage(message("!buy", replies));
    expect(result.reason).toBe("usage");
    expect(replies).toHaveLength(0);
  });

  it("validates subcommand options through a message", async () => {
    const admin: CommandDefinition = {
      name: "admin",
      description: "admin",
      options: adminSpec,
      run: () => undefined,
    };
    const { bot, seen, replies } = makeBot(admin);
    await bot.handleMessage(message("!admin member ban", replies));
    expect(seen).toHaveLength(0);
    expect(replies).toHaveLength(1);
    await bot.handleMessage(message("!admin member ban 42", replies));
    expect(seen).toHaveLength(1);
  });

  it("leaves slash invocations to Discord's own validation", async () => {
    const { bot, seen } = makeBot(buy);
    const result = await bot.handleInteraction({
      isChatInputCommand: () => true,
      commandName: "buy",
      user: { id: "1" },
      guildId: "2",
      memberPermissions: { toArray: () => [] },
      options: { data: [] },
      reply: async () => undefined,
    });
    // No prefix args, so the framework does not invent a usage error for a
    // slash payload: Discord already rejects an invocation that omits a
    // required option.
    expect(result.ok).toBe(true);
    expect(seen).toHaveLength(1);
  });
});
