import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { SparkBot } from "../src/client.js";

type Respond = (choices: unknown[]) => unknown;

function makeBot(run: () => unknown): SparkBot {
  const bot = new SparkBot({
    commandsDir: mkdtempSync(join(tmpdir(), "sparkcord-autocomplete-")),
    autoRegister: false,
  });
  bot.commands.register({
    definition: { name: "ban", description: "ban", run: () => "ok" },
    path: "ban.ts",
  });
  bot.interactions.onAutocomplete({ command: "ban", run });
  return bot;
}

function interaction(respond: Respond): unknown {
  return {
    isAutocomplete: () => true,
    commandName: "ban",
    user: { id: "1" },
    guildId: "guild-1",
    memberPermissions: { toArray: () => [] },
    options: { getFocused: () => "le" },
    respond,
  };
}

const choices = [
  { name: "lemon", value: "1" },
  { name: "lettuce", value: "2" },
];

describe("autocomplete return values", () => {
  it("sends the array a handler returns", async () => {
    const sent: unknown[][] = [];
    const bot = makeBot(() => choices);
    const result = await bot.handleInteraction(interaction((value) => sent.push(value)));

    expect(result).toEqual({ ok: true, value: choices });
    expect(sent).toEqual([choices]);
  });

  it("closes the picker with an empty list when a handler returns nothing", async () => {
    const sent: unknown[][] = [];
    const bot = makeBot(() => undefined);
    await bot.handleInteraction(interaction((value) => sent.push(value)));

    expect(sent).toEqual([[]]);
  });

  it("closes the picker with an empty list when a handler returns a non-array", async () => {
    const sent: unknown[][] = [];
    const bot = makeBot(() => "not choices");
    await bot.handleInteraction(interaction((value) => sent.push(value)));

    expect(sent).toEqual([[]]);
  });

  it("keeps a handler that responds itself working despite the second acknowledgement", async () => {
    let calls = 0;
    const sent: unknown[][] = [];
    const respond: Respond = (value) => {
      calls += 1;
      sent.push(value);
      // A real interaction rejects the second acknowledgement.
      if (calls > 1) throw new Error("Interaction has already been acknowledged.");
      return undefined;
    };
    const bot = new SparkBot({
      commandsDir: mkdtempSync(join(tmpdir(), "sparkcord-autocomplete-")),
      autoRegister: false,
    });
    bot.commands.register({
      definition: { name: "ban", description: "ban", run: () => "ok" },
      path: "ban.ts",
    });
    bot.interactions.onAutocomplete({
      command: "ban",
      run: () => {
        respond(choices);
        return undefined;
      },
    });

    const result = await bot.handleInteraction(interaction(respond));

    expect(result.ok).toBe(true);
    expect(sent).toEqual([choices, []]);
  });

  it("ignores a failing acknowledgement of returned choices", async () => {
    const bot = makeBot(() => choices);
    const result = await bot.handleInteraction(
      interaction(() => {
        throw new Error("Unknown interaction");
      }),
    );

    expect(result).toEqual({ ok: true, value: choices });
  });

  it("acknowledges with an empty list when the handler throws", async () => {
    const sent: unknown[][] = [];
    const bot = makeBot(() => {
      throw new Error("boom");
    });
    const result = await bot.handleInteraction(interaction((value) => sent.push(value)));

    expect(result).toEqual({ ok: false, reason: "boom" });
    expect(sent).toEqual([[]]);
  });
});
