import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { SparkBot, type InvokeResult } from "../src/client.js";
import { loadPlugins } from "../src/loaders/files.js";
import {
  PluginRegistry,
  type PluginCommandInfo,
  type SparkPlugin,
} from "../src/plugins.js";
import type { CommandDefinition, SparkClientLike } from "../src/types.js";

const commandsDir = (): string => mkdtempSync(join(tmpdir(), "sparkcord-plugins-"));
const moduleDir = (): string => mkdtempSync(join(tmpdir(), "sparkcord-plugin-modules-"));

function writeModule(dir: string, name: string, source: string): string {
  const file = join(dir, name);
  writeFileSync(file, source);
  return file;
}

const ping: CommandDefinition = { name: "ping", description: "pong", run: () => "pong" };

type Listener = (...args: unknown[]) => unknown;

/** Minimal discord.js-shaped client: records listeners so a test can emit events. */
function fakeClient(overrides: Record<string, unknown> = {}) {
  const listeners: Record<string, Listener[]> = {};
  const client = {
    user: { id: "bot", tag: "bot#0001" },
    on: (event: string, listener: Listener) => {
      (listeners[event] ??= []).push(listener);
      return client;
    },
    once: (event: string, listener: Listener) => {
      (listeners[event] ??= []).push(listener);
      return client;
    },
    application: { commands: { set: async () => [] } },
    ...overrides,
  } as unknown as SparkClientLike;
  return { client, listeners };
}

async function captureConsole<T>(fn: () => Promise<T>): Promise<{ result: T; logs: string[] }> {
  const original = console.error;
  const logs: string[] = [];
  console.error = (...args: unknown[]) => {
    logs.push(args.map((arg) => (arg instanceof Error ? arg.message : String(arg))).join(" "));
  };
  try {
    return { result: await fn(), logs };
  } finally {
    console.error = original;
  }
}

describe("PluginRegistry registration", () => {
  it("rejects a plugin that is not an object", () => {
    const registry = new PluginRegistry();
    for (const value of [null, undefined, "audit", 42, []]) {
      expect(() => registry.use(value as unknown as SparkPlugin)).toThrow(/Invalid plugin/);
    }
  });

  it("rejects a missing, empty, or non-string name", () => {
    const registry = new PluginRegistry();
    expect(() => registry.use({ name: "" })).toThrow(/Invalid plugin name/);
    expect(() => registry.use({ name: "   " })).toThrow(/Invalid plugin name/);
    expect(() => registry.use({ name: 42 } as unknown as SparkPlugin)).toThrow(/Invalid plugin name/);
  });

  it("rejects a hook that is not a function", () => {
    const registry = new PluginRegistry();
    expect(() =>
      registry.use({ name: "bad", setup: "yes" } as unknown as SparkPlugin),
    ).toThrow(/bad: setup must be a function/);
    expect(() =>
      registry.use({ name: "bad", onReady: null } as unknown as SparkPlugin),
    ).toThrow(/onReady must be a function/);
  });

  it("keeps extra plugin properties and returns the registry for chaining", () => {
    const registry = new PluginRegistry();
    const plugin = { name: "config", config: { verbose: true } };
    expect(registry.use(plugin)).toBe(registry);
    expect(registry.all()).toEqual([plugin]);
    expect(registry.size).toBe(1);
  });

  it("trims names and rejects duplicates case-insensitively", () => {
    const registry = new PluginRegistry();
    registry.use({ name: " Audit " });
    expect(registry.has("audit")).toBe(true);
    expect(registry.has("AUDIT")).toBe(true);
    expect(registry.has("other")).toBe(false);
    expect(registry.has(42 as unknown as string)).toBe(false);
    expect(() => registry.use({ name: "AUDIT" })).toThrow(/Duplicate plugin: AUDIT/);
  });

  it("preserves registration order", () => {
    const registry = new PluginRegistry();
    registry.use({ name: "b" });
    registry.use({ name: "a" });
    expect(registry.all().map((plugin) => plugin.name)).toEqual(["b", "a"]);
  });
});

describe("loadPlugins", () => {
  it("loads default and named plugin exports with their paths", async () => {
    const dir = moduleDir();
    const first = writeModule(dir, "a.js", 'export default { name: "a", onMessage: () => true };\n');
    const second = writeModule(dir, "b.js", 'export const plugin = { name: "b" };\n');

    const loaded = await loadPlugins(dir);
    // Modules come back sorted by path.
    expect(loaded.map((entry) => entry.path)).toEqual([first, second]);
    expect(loaded.map((entry) => entry.plugin.name)).toEqual(["a", "b"]);
  });

  it("rejects a module that does not export a plugin object", async () => {
    const dir = moduleDir();
    writeModule(dir, "bad.js", "export default 42;\n");
    await expect(loadPlugins(dir)).rejects.toThrow(/Invalid plugin module/);
  });

  it("rejects a module with a non-function hook", async () => {
    const dir = moduleDir();
    writeModule(dir, "bad.js", 'export default { name: "bad", onReady: 1 };\n');
    await expect(loadPlugins(dir)).rejects.toThrow(/onReady must be a function/);
  });

  it("collects failing modules through onError and keeps loading the rest", async () => {
    const dir = moduleDir();
    writeModule(dir, "good.js", 'export default { name: "good" };\n');
    writeModule(dir, "broken.js", 'export default { name: "" };\n');
    const failures: Array<{ file: string; error: unknown }> = [];

    const loaded = await loadPlugins(dir, undefined, (file, error) =>
      failures.push({ file, error }),
    );
    expect(loaded.map((entry) => entry.plugin.name)).toEqual(["good"]);
    expect(failures).toHaveLength(1);
    expect(failures[0]?.file).toBe(join(dir, "broken.js"));
    expect((failures[0]?.error as Error).message).toMatch(/Invalid plugin name/);
  });

  it("uses an injected importer like the other loaders", async () => {
    const dir = moduleDir();
    writeModule(dir, "a.js", "export default { name: 'ignored' };\n");
    const loaded = await loadPlugins(dir, async () => ({ default: { name: "injected" } }));
    expect(loaded.map((entry) => entry.plugin.name)).toEqual(["injected"]);
  });
});

describe("SparkBot plugin loading", () => {
  it("registers plugins in order and runs setup in order", async () => {
    const calls: string[] = [];
    const bot = new SparkBot({ commandsDir: commandsDir(), autoRegister: false });
    bot.use({ name: "first", setup: () => calls.push("first") });
    bot.use({ name: "second", setup: async () => calls.push("second") });
    await bot.load();
    expect(calls).toEqual(["first", "second"]);
    expect(bot.plugins.all().map((plugin) => plugin.name)).toEqual(["first", "second"]);
  });

  it("accepts plugins through the options object", async () => {
    const calls: string[] = [];
    const bot = new SparkBot({
      commandsDir: commandsDir(),
      autoRegister: false,
      plugins: [{ name: "opt", setup: () => calls.push("opt") }],
    });
    await bot.load();
    expect(calls).toEqual(["opt"]);
  });

  it("rejects a non-array plugins option", async () => {
    const bot = new SparkBot({
      commandsDir: commandsDir(),
      plugins: "audit" as unknown as SparkPlugin[],
    });
    await expect(bot.load()).rejects.toThrow(/plugins must be an array/);
  });

  it("lets setup register commands and interaction handlers", async () => {
    const dir = commandsDir();
    const bot = new SparkBot({ commandsDir: dir, autoRegister: false });
    bot.use({
      name: "extra",
      setup(target) {
        target.commands.register({ definition: ping, path: "ping.ts" });
        target.interactions.onComponent({ customId: "extra", run: () => "clicked" });
      },
    });
    await bot.load();

    expect(bot.commands.resolve("ping")?.definition.name).toBe("ping");
    await expect(
      bot.handleInteraction({ isButton: () => true, customId: "extra_1" }),
    ).resolves.toEqual({ ok: true, value: "clicked" });
  });

  it("rejects load when a setup hook fails, naming the plugin", async () => {
    const bot = new SparkBot({ commandsDir: commandsDir(), autoRegister: false });
    bot.use({ name: "broken", setup: () => Promise.reject(new Error("no database")) });
    await expect(bot.load()).rejects.toThrow(/plugin broken setup failed: no database/);
  });

  it("describes a non-Error setup rejection", async () => {
    const bot = new SparkBot({ commandsDir: commandsDir(), autoRegister: false });
    bot.use({ name: "broken", setup: () => Promise.reject(null) });
    // Same as validate's describeError: String(null) is the reported text.
    await expect(bot.load()).rejects.toThrow(/plugin broken setup failed: null/);
  });

  it("survives a rejected value that cannot be stringified", async () => {
    const bot = new SparkBot({ commandsDir: commandsDir(), autoRegister: false });
    bot.use({ name: "broken", setup: () => Promise.reject(Object.create(null)) });
    await expect(bot.load()).rejects.toThrow(/plugin broken setup failed: unknown error/);
  });

  it("loads plugins from pluginsDir and runs their setup", async () => {
    const dir = moduleDir();
    writeModule(
      dir,
      "extra.js",
      'export default { name: "extra", setup(bot) { bot.commands.register({ definition: { name: "extra", description: "x", run: () => 1 }, path: "extra" }); } };\n',
    );
    const bot = new SparkBot({ commandsDir: commandsDir(), pluginsDir: dir, autoRegister: false });
    await bot.load();
    expect(bot.plugins.has("extra")).toBe(true);
    expect(bot.commands.resolve("extra")?.definition.name).toBe("extra");
  });

  it("rejects a pluginsDir that is missing or a file", async () => {
    const missing = new SparkBot({
      commandsDir: commandsDir(),
      pluginsDir: join(tmpdir(), "sparkcord-missing-plugins"),
    });
    await expect(missing.load()).rejects.toThrow(/pluginsDir is not a directory/);

    const dir = moduleDir();
    const file = writeModule(dir, "file.js", "");
    await expect(
      new SparkBot({ commandsDir: commandsDir(), pluginsDir: file }).load(),
    ).rejects.toThrow(/pluginsDir is not a directory/);
  });

  it("rejects a plugin loaded from a directory that duplicates an option plugin", async () => {
    const dir = moduleDir();
    const file = writeModule(dir, "audit.js", 'export default { name: "Audit" };\n');
    const bot = new SparkBot({
      commandsDir: commandsDir(),
      plugins: [{ name: "audit" }],
      pluginsDir: dir,
    });
    await expect(bot.load()).rejects.toThrow(new RegExp(`${file.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}: Duplicate plugin: Audit`));
  });

  it("registers a plugin added after load for runtime hooks but does not run its setup", async () => {
    const calls: string[] = [];
    const bot = new SparkBot({ commandsDir: commandsDir(), autoRegister: false });
    await bot.load();
    bot.use({ name: "late", setup: () => calls.push("setup"), onMessage: () => calls.push("hook") });
    await bot.handleMessage({ author: { bot: false, id: "u" }, content: "!nothing" });
    expect(calls).toEqual(["hook"]);
  });
});

describe("pre-routing plugin hooks", () => {
  it("runs onInteraction before routing and stops at a veto", async () => {
    const calls: string[] = [];
    const bot = new SparkBot({ commandsDir: commandsDir(), autoRegister: false });
    bot.use({
      name: "guard",
      onInteraction: (interaction) => {
        calls.push(`guard:${(interaction as { customId?: string }).customId}`);
        return false;
      },
    });
    bot.use({ name: "later", onInteraction: () => calls.push("later") });
    bot.interactions.onComponent({ customId: "danger", run: () => calls.push("handler") });

    const result = await bot.handleInteraction({ isButton: () => true, customId: "danger_1" });
    expect(result).toEqual({ ok: false, reason: "plugin" });
    // A veto skips both the remaining plugins and the component handler.
    expect(calls).toEqual(["guard:danger_1"]);
  });

  it("awaits an async veto", async () => {
    const bot = new SparkBot({ commandsDir: commandsDir(), autoRegister: false });
    bot.use({ name: "guard", onInteraction: async () => false });
    await expect(bot.handleInteraction(null)).resolves.toEqual({ ok: false, reason: "plugin" });
  });

  it("does not veto for any other return value", async () => {
    const bot = new SparkBot({ commandsDir: commandsDir(), autoRegister: false });
    bot.commands.register({ definition: ping, path: "ping.ts" });
    bot.use({ name: "truthy", onInteraction: () => 0, onMessage: () => "no" });
    bot.use({ name: "nullish", onInteraction: () => null, onMessage: () => undefined });

    await expect(
      bot.handleInteraction({ isChatInputCommand: () => true, commandName: "ping", user: { id: "u" } }),
    ).resolves.toEqual({ ok: true, value: "pong" });
    await expect(
      bot.handleMessage({ author: { bot: false, id: "u" }, content: "!ping" }),
    ).resolves.toEqual({ ok: true, value: "pong" });
  });

  it("runs onMessage before parsing and can veto", async () => {
    const bot = new SparkBot({ commandsDir: commandsDir(), autoRegister: false });
    const seen: unknown[] = [];
    bot.use({ name: "guard", onMessage: (message) => (seen.push(message), false) });
    const message = { author: { bot: false, id: "u" }, content: "!ping" };
    await expect(bot.handleMessage(message)).resolves.toEqual({ ok: false, reason: "plugin" });
    expect(seen).toEqual([message]);
  });

  it("contains a throwing pre-hook and keeps routing", async () => {
    const bot = new SparkBot({ commandsDir: commandsDir(), autoRegister: false });
    bot.commands.register({ definition: ping, path: "ping.ts" });
    bot.use({
      name: "boom",
      onInteraction: () => {
        throw new Error("hook exploded");
      },
    });

    const { result, logs } = await captureConsole(() =>
      bot.handleInteraction({ isChatInputCommand: () => true, commandName: "ping", user: { id: "u" } }),
    );
    expect(result).toEqual({ ok: true, value: "pong" });
    expect(logs.some((line) => line.includes("plugin boom onInteraction failed") && line.includes("hook exploded"))).toBe(true);
  });

  it("contains a rejected pre-hook", async () => {
    const bot = new SparkBot({ commandsDir: commandsDir(), autoRegister: false });
    bot.use({ name: "boom", onMessage: () => Promise.reject(new Error("nope")) });
    const { result, logs } = await captureConsole(() =>
      bot.handleMessage({ author: { bot: false, id: "u" }, content: "!ping" }),
    );
    expect(result).toEqual({ ok: false, reason: "unknown" });
    expect(logs.some((line) => line.includes("plugin boom onMessage failed"))).toBe(true);
  });
});

describe("onCommand hook", () => {
  function recordingBot() {
    const seen: Array<{ result: InvokeResult; info: PluginCommandInfo }> = [];
    const bot = new SparkBot({ commandsDir: commandsDir(), autoRegister: false, denyReplies: false });
    bot.use({
      name: "record",
      onCommand: (result, info) => {
        seen.push({ result, info });
      },
    });
    return { bot, seen };
  }

  it("receives a successful invocation and its info", async () => {
    const { bot, seen } = recordingBot();
    bot.commands.register({ definition: ping, path: "ping.ts" });
    const raw = {};
    const result = await bot.invoke("ping", {
      userId: "u1",
      inGuild: true,
      memberPermissions: new Set<string>(),
      raw,
      kind: "slash",
    });
    expect(result).toEqual({ ok: true, value: "pong" });
    expect(seen).toEqual([
      {
        result: { ok: true, value: "pong" },
        info: { name: "ping", kind: "slash", userId: "u1", guildId: null, raw },
      },
    ]);
  });

  it("receives denials, unknown commands, and command errors", async () => {
    const { bot, seen } = recordingBot();
    bot.commands.register({
      definition: { name: "secret", description: "x", ownerOnly: true, run: () => "ok" },
      path: "secret.ts",
    });
    bot.commands.register({
      definition: {
        name: "boom",
        description: "x",
        run: () => {
          throw new Error("exploded");
        },
      },
      path: "boom.ts",
    });
    const ctx = { userId: "u1", inGuild: true, memberPermissions: new Set<string>(), raw: {}, kind: "slash" as const };

    await bot.invoke("secret", ctx);
    await bot.invoke("missing", ctx);
    await bot.invoke("boom", ctx);

    expect(seen.map((entry) => entry.result.ok)).toEqual([false, false, false]);
    expect(seen[0]?.result.reason).toMatch(/owner-only/);
    expect(seen[1]?.result.reason).toBe("unknown");
    expect(seen[2]?.result.reason).toBe("exploded");
    expect(seen.every((entry) => entry.info.userId === "u1")).toBe(true);
  });

  it("reports the guild id and prefix kind", async () => {
    const { bot, seen } = recordingBot();
    bot.commands.register({ definition: ping, path: "ping.ts" });
    await bot.handleMessage({
      author: { bot: false, id: "u2" },
      content: "!ping",
      guildId: "g1",
      member: { permissions: { toArray: () => [] } },
    });
    expect(seen[0]?.info).toMatchObject({ name: "ping", kind: "prefix", userId: "u2", guildId: "g1" });
  });

  it("does not run for component interactions", async () => {
    const { bot, seen } = recordingBot();
    bot.interactions.onComponent({ customId: "ticket", run: () => "ok" });
    await bot.handleInteraction({ isButton: () => true, customId: "ticket_1" });
    expect(seen).toEqual([]);
  });

  it("contains a failing onCommand hook and keeps the result", async () => {
    const bot = new SparkBot({ commandsDir: commandsDir(), autoRegister: false });
    bot.commands.register({ definition: ping, path: "ping.ts" });
    bot.use({
      name: "boom",
      onCommand: () => {
        throw new Error("observer exploded");
      },
    });
    const { result, logs } = await captureConsole(() =>
      bot.invoke("ping", { userId: "u", inGuild: true, memberPermissions: new Set<string>(), raw: {}, kind: "slash" }),
    );
    expect(result).toEqual({ ok: true, value: "pong" });
    expect(logs.some((line) => line.includes("plugin boom onCommand failed"))).toBe(true);
  });
});

describe("onReady hook", () => {
  it("runs once per client when the ready event fires", async () => {
    const bot = new SparkBot({ commandsDir: commandsDir(), autoRegister: false });
    const calls: unknown[] = [];
    bot.use({ name: "ready", onReady: (_bot, client) => calls.push(client) });
    const { client, listeners } = fakeClient({ user: null });
    bot.attach(client);
    expect(calls).toEqual([]);

    await listeners["clientReady"]?.[0]?.();
    await listeners["clientReady"]?.[0]?.();
    expect(calls).toEqual([client]);
  });

  it("runs once when the client is already ready", async () => {
    const bot = new SparkBot({ commandsDir: commandsDir(), autoRegister: false });
    const calls: unknown[] = [];
    bot.use({ name: "ready", onReady: (_bot, client) => calls.push(client) });
    const { client, listeners } = fakeClient();
    bot.attach(client);
    await listeners["clientReady"]?.[0]?.();
    expect(calls).toEqual([client]);
    expect(bot.ready).toBe(true);
  });

  it("still runs with autoRegister disabled and contains a failing hook", async () => {
    const bot = new SparkBot({ commandsDir: commandsDir(), autoRegister: false });
    let ran = 0;
    bot.use({ name: "first", onReady: () => { ran += 1; throw new Error("ready exploded"); } });
    bot.use({ name: "second", onReady: () => { ran += 1; } });
    const { client, listeners } = fakeClient({ user: null });
    bot.attach(client);

    const { logs } = await captureConsole(async () => {
      await listeners["clientReady"]?.[0]?.();
    });
    // One broken plugin does not stop the next one.
    expect(ran).toBe(2);
    expect(logs.some((line) => line.includes("plugin first onReady failed"))).toBe(true);
  });
});
