import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { describe, expect, it } from "vitest";
import { SparkBot, createSparkBot } from "../src/client.js";
import { CommandRegistry } from "../src/handlers/registry.js";
import { loadCommands, loadEvents, listModules, unwrapModule } from "../src/loaders/files.js";
import { invokedDirectly } from "../src/main.js";
import { CooldownStore } from "../src/utils/cooldown.js";
import { InteractionRouter, interactionKind } from "../src/utils/interactions.js";
import { optionsFromPrefix, optionsFromSlash, replyTo, toSlashPayload } from "../src/utils/slash.js";
import { validateCommands, validateDefinition } from "../src/validate.js";
import { packageVersion } from "../src/version.js";
import type { CommandDefinition } from "../src/types.js";

function tempDir(): string {
  return mkdtempSync(join(tmpdir(), "sparkcord-edge-"));
}

const ping: CommandDefinition = { name: "ping", description: "pong", run: () => "pong" };

describe("cooldown store maintenance", () => {
  it("drops expired entries once the store reaches the gc threshold", () => {
    const store = new CooldownStore();
    for (let i = 0; i < 500; i += 1) store.remaining(`key-${i}`, 1, 1000);
    expect(store.size).toBe(500);

    // Every entry expires at 2000; the next call triggers the sweep first.
    expect(store.remaining("fresh", 5, 2000)).toBe(0);
    expect(store.size).toBe(1);
    expect(store.remaining("fresh", 5, 2000)).toBeGreaterThan(0);

    store.clear("fresh");
    expect(store.size).toBe(0);

    store.remaining("a", 5, 0);
    store.remaining("b", 5, 0);
    store.clear();
    expect(store.size).toBe(0);
  });
});

describe("module loading", () => {
  it("loads commands and events through an importer and unwraps nested defaults", async () => {
    const dir = tempDir();
    writeFileSync(join(dir, "a.js"), "");
    writeFileSync(join(dir, "b.js"), "");

    const command = { name: "ping", description: "pong", run: () => "pong" };
    const loaded = await loadCommands(dir, async () => ({ default: command }));
    expect(loaded.map((entry) => entry.definition)).toEqual([command, command]);

    const event = { name: "ready", run: () => undefined };
    const events = await loadEvents(dir, async () => ({ event }));
    expect(events.map((entry) => entry.definition)).toEqual([event, event]);

    expect(unwrapModule({ default: { default: command } })).toBe(command);
  });

  it("rejects modules that are neither commands nor events", async () => {
    const dir = tempDir();
    writeFileSync(join(dir, "bad.js"), "");
    await expect(loadCommands(dir, async () => ({}))).rejects.toThrow(/Invalid command module/);
    await expect(loadEvents(dir, async () => ({}))).rejects.toThrow(/Invalid event module/);
  });

  it("returns no modules for a missing directory", () => {
    expect(listModules(join(tmpdir(), "sparkcord-missing-dir-xyz"))).toEqual([]);
  });
});

describe("reply and option helpers", () => {
  it("falls back to channel.send and swallows reply failures", async () => {
    const sent: unknown[] = [];
    await replyTo(
      {
        channel: {
          send: async (payload: unknown) => {
            sent.push(payload);
          },
        },
      },
      "hello",
    );
    expect(sent).toEqual(["hello"]);

    await expect(
      replyTo(
        {
          reply: () => {
            throw new Error("no reply");
          },
        },
        "hello",
      ),
    ).resolves.toBeUndefined();
    await expect(replyTo({}, "hello")).resolves.toBeUndefined();
  });

  it("keeps raw values for unparsable prefix numbers and nameless slash options", () => {
    expect(optionsFromPrefix(["abc"], [{ name: "n", description: "n", type: "number" }])).toEqual({ n: "abc" });
    expect(optionsFromPrefix(["FALSE"], [{ name: "f", description: "f", type: "boolean" }])).toEqual({ f: false });
    expect(optionsFromPrefix(["abc"], {} as never)).toEqual({});
    expect(optionsFromPrefix(["abc"], [null] as never)).toEqual({});
    // Untyped JS callers: a boolean option used to call toLowerCase() on the
    // positional value and abort the whole invocation.
    expect(optionsFromPrefix([5, true] as never, [
      { name: "n", description: "n", type: "number" },
      { name: "b", description: "b", type: "boolean" },
    ])).toEqual({ n: 5, b: true });
    expect(optionsFromPrefix("not-an-array" as never, [])).toEqual({});
    expect(toSlashPayload({ name: "x", description: "x", options: {} as never, run: () => "ok" }).options).toEqual(
      [],
    );
    expect(optionsFromSlash({ options: { data: [{ value: 1 }] } })).toEqual({});
    expect(optionsFromSlash(null)).toEqual({});
    expect(optionsFromSlash(undefined)).toEqual({});
  });

  it("rejects a nullish command definition with a clear TypeError", () => {
    for (const malformed of [null, undefined, "ping", 7]) {
      expect(() => toSlashPayload(malformed as never)).toThrow(
        /Invalid command definition: expected an object/,
      );
    }
  });
});

describe("interaction fallbacks", () => {
  it("maps raw interaction type numbers and rejects unknown interactions", async () => {
    expect(interactionKind({ type: 2 })).toBe("slash");
    expect(interactionKind({ type: 3 })).toBe("button");
    expect(interactionKind({ type: 4 })).toBe("autocomplete");
    expect(interactionKind({ type: 5 })).toBe("modal");
    expect(interactionKind({ type: 99 })).toBe("unknown");

    const router = new InteractionRouter();
    expect(await router.dispatch({ type: 99 }, null)).toEqual({ ok: false, reason: "unknown" });
  });

  it("stringifies numeric focused autocomplete values", async () => {
    const router = new InteractionRouter();
    const seen: string[] = [];
    router.onAutocomplete({
      command: "count",
      run: ({ focused }) => {
        seen.push(focused);
        return [];
      },
    });

    await router.dispatch(
      { isAutocomplete: () => true, commandName: "count", options: { getFocused: () => 7 } },
      null,
    );
    await router.dispatch(
      { isAutocomplete: () => true, commandName: "count", options: { getFocused: () => ({ value: 8 }) } },
      null,
    );
    expect(seen).toEqual(["7", "8"]);
  });
});

describe("entry detection and version", () => {
  it("returns false without an entry script or with an invalid meta url", () => {
    const original = process.argv[1];
    try {
      process.argv[1] = "";
      expect(invokedDirectly(pathToFileURL(join(tmpdir(), "entry.js")).href)).toBe(false);
      process.argv[1] = original ?? "";
      expect(invokedDirectly("not a url")).toBe(false);
    } finally {
      process.argv[1] = original ?? "";
    }
  });

  it("reads the version beside the module and falls back when it is missing", () => {
    const dir = tempDir();
    mkdirSync(join(dir, "src"));
    const metaUrl = pathToFileURL(join(dir, "src", "version.js")).href;

    writeFileSync(join(dir, "package.json"), JSON.stringify({ version: "9.9.9" }));
    expect(packageVersion(metaUrl)).toBe("9.9.9");

    writeFileSync(join(dir, "package.json"), JSON.stringify({}));
    expect(packageVersion(metaUrl)).toBe("1.0.0");
  });
});

describe("bot and validation edges", () => {
  it("creates a bot from a real commands directory", async () => {
    const dir = tempDir();
    writeFileSync(join(dir, "ping.js"), 'export default { name: "ping", description: "pong", run: () => "pong" };\n');
    const bot = await createSparkBot({ commandsDir: dir });
    expect(bot.commands.resolve("ping")?.definition.name).toBe("ping");
  });

  it("replies with the remaining cooldown and reports it", async () => {
    const bot = new SparkBot({ commandsDir: tempDir(), denyReplies: true });
    bot.commands.register({ definition: { ...ping, cooldown: 5 }, path: "ping.js" });
    const replies: unknown[] = [];
    const raw = {
      reply: async (payload: unknown) => {
        replies.push(payload);
      },
    };
    const ctx = { userId: "u1", inGuild: true, memberPermissions: new Set<string>(), raw, kind: "slash" as const };

    expect((await bot.invoke("ping", ctx)).ok).toBe(true);
    const denied = await bot.invoke("ping", ctx);
    expect(denied.ok).toBe(false);
    expect(denied.reason).toBe("cooldown");
    expect(denied.remainingMs).toBeGreaterThan(0);
    expect(replies).toEqual([{ content: expect.stringContaining("Please wait"), ephemeral: true }]);
  });

  it("rejects a non-string alias entry", () => {
    const reg = new CommandRegistry();
    expect(() =>
      reg.register({
        definition: { ...ping, aliases: [7 as unknown as string] },
        path: "ping.js",
      }),
    ).toThrow(/Invalid alias/);
  });

  it("reports non-array options, a missing run, and a module that fails to import", async () => {
    const messages = validateDefinition(
      { ...ping, options: "nope", run: undefined } as unknown as CommandDefinition,
      "broken.js",
    ).map((issue) => issue.message);
    expect(messages.some((message) => message.includes("options must be an array"))).toBe(true);
    expect(messages.some((message) => message.includes("run must be a function"))).toBe(true);

    const dir = tempDir();
    writeFileSync(join(dir, "broken.js"), "export default {");
    const { issues, commands } = await validateCommands(dir);
    expect(commands).toBe(0);
    expect(issues).toHaveLength(1);
  });
});
