import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { SparkBot } from "../src/client.js";
import {
  parsePrefixInvocation,
  optionsFromSlash,
  subcommandsFromSlash,
  toSlashPayload,
} from "../src/utils/slash.js";
import { validateDefinition } from "../src/validate.js";
import type { CommandContext, CommandDefinition, CommandOption } from "../src/types.js";

const base: CommandDefinition = {
  name: "admin",
  description: "admin tools",
  run: () => undefined,
};

const messages = (definition: CommandDefinition): string[] =>
  validateDefinition(definition, "admin.js").map((issue) => issue.message);

const banOptions: CommandOption[] = [
  { name: "user", description: "who", type: "user", required: true },
  { name: "reason", description: "why", type: "string" },
];

describe("subcommand payloads", () => {
  it("nests a subcommand's options and omits required/choices/autocomplete", () => {
    const payload = toSlashPayload({
      ...base,
      options: [{ name: "ban", description: "ban someone", type: "subcommand", options: banOptions }],
    });
    expect(payload.options).toEqual([
      {
        name: "ban",
        description: "ban someone",
        type: 1,
        options: [
          { name: "user", description: "who", type: 6, required: true, choices: undefined },
          { name: "reason", description: "why", type: 3, required: false, choices: undefined },
        ],
      },
    ]);
  });

  it("maps a subcommand group to type 2 with nested subcommands", () => {
    const payload = toSlashPayload({
      ...base,
      options: [
        {
          name: "member",
          description: "member tools",
          type: "subcommandGroup",
          options: [{ name: "ban", description: "ban", type: "subcommand", options: banOptions }],
        },
      ],
    });
    const [group] = payload.options as Array<{ type: number; options: Array<{ type: number }> }>;
    expect(group?.type).toBe(2);
    expect(group?.options[0]?.type).toBe(1);
  });
});

describe("subcommand parsing", () => {
  const raw = {
    options: {
      data: [
        {
          name: "member",
          type: 2,
          options: [
            {
              name: "ban",
              type: 1,
              options: [
                { name: "user", type: 6, value: "42" },
                { name: "reason", type: 3, value: "spam" },
              ],
            },
          ],
        },
      ],
    },
  };

  it("reads the invoked group and subcommand", () => {
    expect(subcommandsFromSlash(raw)).toEqual({ subcommand: "ban", subcommandGroup: "member" });
  });

  it("flattens the leaf options of the invoked branch", () => {
    expect(optionsFromSlash(raw)).toEqual({ user: "42", reason: "spam" });
  });

  it("keeps flat interactions unchanged", () => {
    const flat = { options: { data: [{ name: "ping", type: 3, value: "x" }] } };
    expect(subcommandsFromSlash(flat)).toEqual({ subcommand: null, subcommandGroup: null });
    expect(optionsFromSlash(flat)).toEqual({ ping: "x" });
  });

  it("parses a prefix group and subcommand with the remaining positional options", () => {
    const spec: CommandOption[] = [
      {
        name: "member",
        description: "member tools",
        type: "subcommandGroup",
        options: [{ name: "ban", description: "ban", type: "subcommand", options: banOptions }],
      },
    ];
    expect(parsePrefixInvocation(["member", "ban", "42", "spam"], spec)).toEqual({
      subcommand: "ban",
      subcommandGroup: "member",
      options: { user: "42", reason: "spam" },
    });
  });

  it("parses a prefix subcommand without a group", () => {
    const spec: CommandOption[] = [
      { name: "ban", description: "ban", type: "subcommand", options: banOptions },
    ];
    expect(parsePrefixInvocation(["ban", "42"], spec)).toEqual({
      subcommand: "ban",
      subcommandGroup: null,
      options: { user: "42" },
    });
  });

  it("returns no subcommand for an unknown prefix token", () => {
    const spec: CommandOption[] = [
      { name: "ban", description: "ban", type: "subcommand", options: banOptions },
    ];
    expect(parsePrefixInvocation(["nope", "42"], spec)).toEqual({
      subcommand: null,
      subcommandGroup: null,
      options: {},
    });
  });

  it("falls back to positional mapping when the command has no subcommands", () => {
    expect(parsePrefixInvocation(["42", "spam"], banOptions)).toEqual({
      subcommand: null,
      subcommandGroup: null,
      options: { user: "42", reason: "spam" },
    });
  });
});

describe("subcommand validation", () => {
  it("accepts a group of subcommands and a subcommand with options", () => {
    expect(
      validateDefinition(
        {
          ...base,
          options: [
            {
              name: "member",
              description: "member tools",
              type: "subcommandGroup",
              options: [{ name: "ban", description: "ban", type: "subcommand", options: banOptions }],
            },
            { name: "ping", description: "ping", type: "subcommand" },
          ],
        },
        "admin.js",
      ),
    ).toEqual([]);
  });

  it("rejects required, choices and autocomplete on a subcommand", () => {
    const issues = messages({
      ...base,
      options: [
        {
          name: "ban",
          description: "ban",
          type: "subcommand",
          required: true,
          choices: [{ name: "x", value: "x" }],
          autocomplete: true,
        },
      ],
    });
    expect(issues.some((message) => message.includes("cannot be required"))).toBe(true);
    expect(issues.some((message) => message.includes("cannot have choices"))).toBe(true);
    expect(issues.some((message) => message.includes("cannot have autocomplete"))).toBe(true);
  });

  it("rejects a group that contains a non-subcommand", () => {
    const issues = messages({
      ...base,
      options: [
        {
          name: "group",
          description: "group",
          type: "subcommandGroup",
          options: [{ name: "plain", description: "plain", type: "string" }],
        },
      ],
    });
    expect(issues.some((message) => message.includes("may only contain subcommands"))).toBe(true);
  });

  it("rejects a group without subcommands", () => {
    const issues = messages({
      ...base,
      options: [{ name: "group", description: "group", type: "subcommandGroup" }],
    });
    expect(issues.some((message) => message.includes("needs at least one subcommand"))).toBe(true);
  });

  it("rejects a group nested inside a subcommand", () => {
    const issues = messages({
      ...base,
      options: [
        {
          name: "outer",
          description: "outer",
          type: "subcommand",
          options: [
            {
              name: "inner",
              description: "inner",
              type: "subcommandGroup",
              options: [{ name: "x", description: "x", type: "subcommand" }],
            },
          ],
        },
      ],
    });
    expect(issues.some((message) => message.includes("only allowed at the top level"))).toBe(true);
  });

  it("rejects a subcommand inside a subcommand", () => {
    const issues = messages({
      ...base,
      options: [
        {
          name: "outer",
          description: "outer",
          type: "subcommand",
          options: [{ name: "inner", description: "inner", type: "subcommand" }],
        },
      ],
    });
    expect(issues.some((message) => message.includes("cannot contain other subcommands"))).toBe(true);
  });

  it("rejects mixing subcommands with regular options", () => {
    const issues = messages({
      ...base,
      options: [
        { name: "sub", description: "sub", type: "subcommand" },
        { name: "plain", description: "plain", type: "string" },
      ],
    });
    expect(issues.some((message) => message.includes("cannot mix subcommands"))).toBe(true);
  });

  it("rejects nested options on a regular option", () => {
    const issues = messages({
      ...base,
      options: [
        {
          name: "plain",
          description: "plain",
          type: "string",
          options: [{ name: "inner", description: "inner", type: "string" }],
        },
      ],
    });
    expect(issues.some((message) => message.includes("only subcommands can nest options"))).toBe(true);
  });

  it("applies duplicate-name and required-order rules inside a subcommand", () => {
    const issues = messages({
      ...base,
      options: [
        {
          name: "ban",
          description: "ban",
          type: "subcommand",
          options: [
            { name: "user", description: "who", type: "string" },
            { name: "user", description: "again", type: "string" },
            { name: "reason", description: "why", type: "string", required: true },
          ],
        },
      ],
    });
    expect(issues.some((message) => message.includes("name is duplicated"))).toBe(true);
    expect(issues.some((message) => message.includes("required but comes after"))).toBe(true);
  });
});

describe("subcommands through SparkBot", () => {
  function makeBot(command: CommandDefinition): { bot: SparkBot; seen: CommandContext[] } {
    const bot = new SparkBot({
      commandsDir: mkdtempSync(join(tmpdir(), "sparkcord-")),
      autoRegister: false,
      denyReplies: false,
    });
    const seen: CommandContext[] = [];
    bot.commands.register({
      definition: {
        ...command,
        run: (ctx) => {
          seen.push(ctx as CommandContext);
          return "ok";
        },
      },
      path: `${command.name}.ts`,
    });
    return { bot, seen };
  }

  const command: CommandDefinition = {
    ...base,
    options: [
      {
        name: "member",
        description: "member tools",
        type: "subcommandGroup",
        options: [{ name: "ban", description: "ban", type: "subcommand", options: banOptions }],
      },
    ],
  };

  it("exposes subcommand, group and leaf options on a slash context", async () => {
    const { bot, seen } = makeBot(command);
    const result = await bot.handleInteraction({
      isChatInputCommand: () => true,
      commandName: "admin",
      user: { id: "1" },
      guildId: "2",
      memberPermissions: { toArray: () => [] },
      options: {
        data: [
          {
            name: "member",
            type: 2,
            options: [
              {
                name: "ban",
                type: 1,
                options: [{ name: "user", type: 6, value: "42" }],
              },
            ],
          },
        ],
      },
      reply: async () => undefined,
    });
    expect(result.ok).toBe(true);
    expect(seen[0]?.subcommand).toBe("ban");
    expect(seen[0]?.subcommandGroup).toBe("member");
    expect(seen[0]?.options).toEqual({ user: "42" });
  });

  it("exposes prefix subcommands and leaves flat commands at null", async () => {
    const { bot, seen } = makeBot(command);
    await bot.handleMessage({
      author: { bot: false, id: "1" },
      content: "!admin member ban 42 spam",
      guildId: "2",
      member: { permissions: { toArray: () => [] } },
    });
    expect(seen[0]?.subcommand).toBe("ban");
    expect(seen[0]?.subcommandGroup).toBe("member");
    expect(seen[0]?.options).toEqual({ user: "42", reason: "spam" });

    const flat = makeBot({ ...base, name: "ping", options: banOptions });
    await flat.bot.handleMessage({
      author: { bot: false, id: "1" },
      content: "!ping 42 spam",
      guildId: "2",
      member: { permissions: { toArray: () => [] } },
    });
    expect(flat.seen[0]?.subcommand).toBeNull();
    expect(flat.seen[0]?.subcommandGroup).toBeNull();
    expect(flat.seen[0]?.options).toEqual({ user: "42", reason: "spam" });
  });
});
