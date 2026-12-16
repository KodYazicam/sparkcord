import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { SparkBot } from "../src/client.js";
import type { CommandDefinition } from "../src/types.js";

const OWNER = "111111111111111111";
const MEMBER = "222222222222222222";

function makeBot(command: CommandDefinition): { bot: SparkBot; calls: () => number } {
  const bot = new SparkBot({
    commandsDir: mkdtempSync(join(tmpdir(), "sparkcord-")),
    autoRegister: false,
    owners: [OWNER],
  });
  bot.commands.register({ definition: command, path: `${command.name}.ts` });
  let calls = 0;
  bot.interactions.onAutocomplete({
    command: command.name,
    run: () => {
      calls += 1;
      return [{ name: "leaked-value", value: "leaked-value" }];
    },
  });
  return { bot, calls: () => calls };
}

function autocompleteInteraction(options: {
  commandName: string;
  userId?: string;
  guildId?: string | null;
  permissions?: string[];
  respond?: (choices: unknown[]) => unknown;
}): unknown {
  return {
    isAutocomplete: () => true,
    commandName: options.commandName,
    user: { id: options.userId ?? MEMBER },
    guildId: options.guildId === undefined ? "333333333333333333" : options.guildId,
    member: { permissions: { toArray: () => options.permissions ?? [] } },
    options: { getFocused: () => "le" },
    respond: options.respond,
  };
}

describe("autocomplete access checks", () => {
  it("does not run an ownerOnly autocomplete handler for a non-owner", async () => {
    const { bot, calls } = makeBot({
      name: "secret",
      description: "owner only",
      ownerOnly: true,
      run: () => "ok",
    });

    const result = await bot.handleInteraction(autocompleteInteraction({ commandName: "secret" }));

    expect(result.ok).toBe(false);
    expect(result.reason).toBe("This command is owner-only.");
    expect(result.value).toBeUndefined();
    expect(calls()).toBe(0);
  });

  it("still runs an ownerOnly autocomplete handler for a configured owner", async () => {
    const { bot, calls } = makeBot({
      name: "secret",
      description: "owner only",
      ownerOnly: true,
      run: () => "ok",
    });

    const result = await bot.handleInteraction(
      autocompleteInteraction({ commandName: "secret", userId: OWNER }),
    );

    expect(result.ok).toBe(true);
    expect(calls()).toBe(1);
  });

  it("does not run a guildOnly autocomplete handler in a DM", async () => {
    const { bot, calls } = makeBot({
      name: "roles",
      description: "guild only",
      guildOnly: true,
      run: () => "ok",
    });

    const result = await bot.handleInteraction(
      autocompleteInteraction({ commandName: "roles", guildId: null }),
    );

    expect(result.ok).toBe(false);
    expect(result.reason).toBe("This command can only be used in a server.");
    expect(calls()).toBe(0);
  });

  it("does not run an autocomplete handler without the required permission", async () => {
    const { bot, calls } = makeBot({
      name: "moderate",
      description: "needs manage guild",
      permissions: ["ManageGuild"],
      run: () => "ok",
    });

    const result = await bot.handleInteraction(
      autocompleteInteraction({ commandName: "moderate", permissions: ["SendMessages"] }),
    );

    expect(result.ok).toBe(false);
    expect(result.reason).toBe("Missing permission: ManageGuild");
    expect(calls()).toBe(0);
  });

  it("runs an autocomplete handler when the member holds the required permission", async () => {
    const { bot, calls } = makeBot({
      name: "moderate",
      description: "needs manage guild",
      permissions: ["ManageGuild"],
      run: () => "ok",
    });

    const result = await bot.handleInteraction(
      autocompleteInteraction({ commandName: "moderate", permissions: ["ManageGuild"] }),
    );

    expect(result.ok).toBe(true);
    expect(calls()).toBe(1);
  });

  it("acknowledges a denied autocomplete with an empty choice list", async () => {
    const { bot, calls } = makeBot({
      name: "secret",
      description: "owner only",
      ownerOnly: true,
      run: () => "ok",
    });
    const responses: unknown[][] = [];

    const result = await bot.handleInteraction(
      autocompleteInteraction({
        commandName: "secret",
        respond: (choices) => responses.push(choices),
      }),
    );

    expect(result.ok).toBe(false);
    expect(calls()).toBe(0);
    expect(responses).toEqual([[]]);
  });

  it("keeps a denial result when acknowledging the autocomplete fails", async () => {
    const { bot, calls } = makeBot({
      name: "secret",
      description: "owner only",
      ownerOnly: true,
      run: () => "ok",
    });

    const result = await bot.handleInteraction(
      autocompleteInteraction({
        commandName: "secret",
        respond: () => {
          throw new Error("interaction expired");
        },
      }),
    );

    expect(result).toEqual({ ok: false, reason: "This command is owner-only." });
    expect(calls()).toBe(0);
  });

  it("runs an autocomplete handler for a command with no restrictions", async () => {
    const { bot, calls } = makeBot({
      name: "search",
      description: "search the catalog",
      run: () => "ok",
    });

    const result = await bot.handleInteraction(autocompleteInteraction({ commandName: "search" }));

    expect(result.ok).toBe(true);
    expect(calls()).toBe(1);
  });
});

describe("autocomplete acknowledgement", () => {
  function bareBot(): SparkBot {
    return new SparkBot({ commandsDir: mkdtempSync(join(tmpdir(), "sparkcord-")), autoRegister: false });
  }

  it("acknowledges a miss with an empty list when no handler is registered", async () => {
    const responses: unknown[][] = [];

    const result = await bareBot().handleInteraction(
      autocompleteInteraction({
        commandName: "unknown",
        respond: (choices) => responses.push(choices),
      }),
    );

    expect(result).toEqual({ ok: false, reason: "no-autocomplete" });
    expect(responses).toEqual([[]]);
  });

  it("acknowledges with an empty list when the handler throws", async () => {
    const bot = bareBot();
    bot.interactions.onAutocomplete({
      command: "boom",
      run: () => {
        throw new Error("boom");
      },
    });
    const responses: unknown[][] = [];

    const result = await bot.handleInteraction(
      autocompleteInteraction({
        commandName: "boom",
        respond: (choices) => responses.push(choices),
      }),
    );

    expect(result).toEqual({ ok: false, reason: "boom" });
    expect(responses).toEqual([[]]);
  });

  it("acknowledges with the choices a successful handler returned", async () => {
    const bot = bareBot();
    bot.interactions.onAutocomplete({
      command: "quiet",
      run: () => [{ name: "unused", value: "unused" }],
    });
    const responses: unknown[][] = [];

    const result = await bot.handleInteraction(
      autocompleteInteraction({
        commandName: "quiet",
        respond: (choices) => responses.push(choices),
      }),
    );

    expect(result).toEqual({ ok: true, value: [{ name: "unused", value: "unused" }] });
    expect(responses).toEqual([[{ name: "unused", value: "unused" }]]);
  });

  it("keeps the failure result when the interaction was already acknowledged", async () => {
    const bot = bareBot();
    let calls = 0;
    bot.interactions.onAutocomplete({
      command: "late",
      run: ({ raw }) => {
        void (raw as { respond: (choices: unknown[]) => unknown }).respond([]);
        throw new Error("late");
      },
    });

    const result = await bot.handleInteraction(
      autocompleteInteraction({
        commandName: "late",
        respond: () => {
          calls += 1;
          if (calls > 1) throw new Error("already acknowledged");
        },
      }),
    );

    expect(result).toEqual({ ok: false, reason: "late" });
    expect(calls).toBe(2);
  });
});
