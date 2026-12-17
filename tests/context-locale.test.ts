import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { SparkBot } from "../src/client.js";
import type {
  AutocompleteContext,
  ComponentContext,
} from "../src/utils/interactions.js";
import type { CommandContext } from "../src/types.js";

function newBot(): SparkBot {
  return new SparkBot({
    commandsDir: mkdtempSync(join(tmpdir(), "sparkcord-locale-")),
    autoRegister: false,
  });
}

/** A bot with one chat command that records the context it was run with. */
function botWithProbe(seen: (ctx: CommandContext) => void): SparkBot {
  const bot = newBot();
  bot.commands.register({
    definition: { name: "hello", description: "hello", run: seen },
    path: "hello.ts",
  });
  return bot;
}

/** The minimal chat-input interaction payload a probe command needs. */
function chatInteraction(extra: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    isChatInputCommand: () => true,
    commandName: "hello",
    user: { id: "u1" },
    guildId: "g1",
    member: { permissions: { toArray: () => [] } },
    options: { data: [] },
    ...extra,
  };
}

describe("context locales", () => {
  it("exposes the invoking user's and guild's locale to commands", async () => {
    let seen: CommandContext | undefined;
    const bot = botWithProbe((ctx) => {
      seen = ctx;
    });
    await bot.handleInteraction(chatInteraction({ locale: "tr", guildLocale: "de" }));
    expect(seen?.locale).toBe("tr");
    expect(seen?.guildLocale).toBe("de");
  });

  it("normalises unknown and malformed interaction locales to null", async () => {
    for (const locale of ["xx", "DE", 5, null, undefined]) {
      let seen: CommandContext | undefined;
      const bot = botWithProbe((ctx) => {
        seen = ctx;
      });
      await bot.handleInteraction(chatInteraction({ locale, guildLocale: locale }));
      expect(seen?.locale, String(locale)).toBeNull();
      expect(seen?.guildLocale, String(locale)).toBeNull();
    }
  });

  it("treats an unreadable locale as missing", async () => {
    let seen: CommandContext | undefined;
    const bot = botWithProbe((ctx) => {
      seen = ctx;
    });
    const interaction = chatInteraction();
    Object.defineProperty(interaction, "locale", {
      get(): never {
        throw new Error("locale exploded");
      },
    });
    const result = await bot.handleInteraction(interaction);
    expect(result.ok).toBe(true);
    expect(seen?.locale).toBeNull();
  });

  it("leaves both null for a prefix message", async () => {
    let seen: CommandContext | undefined;
    const bot = botWithProbe((ctx) => {
      seen = ctx;
    });
    await bot.handleMessage({
      author: { bot: false, id: "u1" },
      content: "!hello",
      guildId: "g1",
      channelId: "c1",
      member: { permissions: { toArray: () => [] } },
    });
    expect(seen?.locale).toBeNull();
    expect(seen?.guildLocale).toBeNull();
  });

  it("gives component and autocomplete handlers the same locales", async () => {
    let component: ComponentContext | undefined;
    let autocomplete: AutocompleteContext | undefined;
    const bot = newBot();
    bot.interactions.onComponent({
      customId: "ticket",
      run: (ctx) => {
        component = ctx;
      },
    });
    bot.interactions.onAutocomplete({
      command: "search",
      run: (ctx) => {
        autocomplete = ctx;
        return [];
      },
    });
    await bot.handleInteraction({
      isButton: () => true,
      customId: "ticket_open",
      user: { id: "u1" },
      guildId: "g1",
      locale: "tr",
      guildLocale: "de",
    });
    await bot.handleInteraction({
      isAutocomplete: () => true,
      commandName: "search",
      user: { id: "u1" },
      guildId: "g1",
      locale: "ja",
      guildLocale: "ko",
      options: { getFocused: () => "x" },
      respond: () => undefined,
    });
    expect(component).toMatchObject({ locale: "tr", guildLocale: "de" });
    expect(autocomplete).toMatchObject({ locale: "ja", guildLocale: "ko" });
  });

  it("normalises the locales of a hand-built invoke context", async () => {
    let seen: CommandContext | undefined;
    const bot = botWithProbe((ctx) => {
      seen = ctx;
    });
    await bot.invoke("hello", {
      userId: "u1",
      inGuild: true,
      raw: {},
      kind: "slash",
      locale: "tr",
      guildLocale: "nope",
    } as never);
    expect(seen?.locale).toBe("tr");
    expect(seen?.guildLocale).toBeNull();
  });
});
