import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { SparkBot } from "../src/client.js";

type Respond = (choices: unknown[]) => unknown;

function makeBot(run: (ctx: { respond: (choices: unknown[]) => Promise<unknown> }) => unknown): SparkBot {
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

  it("caps choices at Discord's 25-entry limit", async () => {
    const many = Array.from({ length: 30 }, (_, index) => ({ name: `choice${index}`, value: String(index) }));
    const sent: unknown[][] = [];
    const bot = makeBot(() => many);

    await bot.handleInteraction(interaction((value) => sent.push(value)));

    expect(sent[0]).toEqual(many.slice(0, 25));
  });

  it("drops malformed choices instead of failing the whole response", async () => {
    const mixed = [
      { name: "ok", value: "1" },
      null,
      { name: "", value: "x" },
      { name: "x".repeat(101), value: "x" },
      { name: "empty value", value: "" },
      { name: "not finite", value: Number.POSITIVE_INFINITY },
      { name: "object value", value: {} },
      { name: "number", value: 7 },
    ];
    const sent: unknown[][] = [];
    const bot = makeBot(() => mixed);

    await bot.handleInteraction(interaction((value) => sent.push(value)));

    expect(sent[0]).toEqual([
      { name: "ok", value: "1" },
      { name: "number", value: 7 },
    ]);
  });

  it("keeps valid choice localizations and drops unknown locales", async () => {
    const sent: unknown[][] = [];
    const bot = makeBot(() => [
      { name: "lemon", value: "1", name_localizations: { tr: "limon", "not-a-locale": "nope", de: 7 } },
    ]);

    await bot.handleInteraction(interaction((value) => sent.push(value)));

    expect(sent[0]).toEqual([{ name: "lemon", value: "1", name_localizations: { tr: "limon" } }]);
  });

  it("normalizes choices passed to ctx.respond", async () => {
    const many = Array.from({ length: 30 }, (_, index) => ({ name: `choice${index}`, value: String(index) }));
    const sent: unknown[][] = [];
    const bot = makeBot(({ respond }) => {
      void respond(many);
    });

    await bot.handleInteraction(interaction((value) => sent.push(value)));

    expect(sent[0]).toHaveLength(25);
  });

  /** An interaction whose focused option is exposed with a Discord type number. */
  function focusedInteraction(respond: Respond, type: number): unknown {
    return {
      ...(interaction(respond) as Record<string, unknown>),
      options: {
        getFocused: (full?: boolean) =>
          full ? { name: "pick", type, value: "1", focused: true } : "1",
      },
    };
  }

  it("drops returned choices the focused INTEGER option cannot accept", async () => {
    const sent: unknown[][] = [];
    const bot = makeBot(() => [
      { name: "fraction", value: 1.5 },
      { name: "huge", value: 2 ** 60 },
      { name: "whole", value: 2 },
      { name: "text", value: "2" },
    ]);

    await bot.handleInteraction(focusedInteraction((value) => sent.push(value), 4));

    // Discord types INTEGER choices as an int53: only a safe whole number.
    expect(sent).toEqual([[{ name: "whole", value: 2 }]]);
  });

  it("drops NUMBER choices that are not numbers", async () => {
    const sent: unknown[][] = [];
    const bot = makeBot(() => [
      { name: "decimal", value: 1.5 },
      { name: "text", value: "1" },
    ]);

    await bot.handleInteraction(focusedInteraction((value) => sent.push(value), 10));

    expect(sent).toEqual([[{ name: "decimal", value: 1.5 }]]);
  });

  it("drops STRING choices that are not strings in ctx.respond", async () => {
    const sent: unknown[][] = [];
    const bot = makeBot(({ respond }) => {
      void respond([
        { name: "text", value: "abc" },
        { name: "number", value: 3 },
      ]);
      return undefined;
    });

    await bot.handleInteraction(focusedInteraction((value) => sent.push(value), 3));

    expect(sent[0]).toEqual([{ name: "text", value: "abc" }]);
  });
});
