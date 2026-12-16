import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { SparkBot } from "../src/client.js";
import type { CommandDefinition } from "../src/types.js";
import { checkPrefixInvocation, optionsFromPrefix, optionsFromSlash } from "../src/utils/slash.js";

// `__proto__` is a legal Discord option name ([a-z0-9_-]{1,32}), but it is an
// accessor on Object.prototype. Every option mapper must store it as an own
// data property and never read through the prototype.
describe("reserved-looking option names", () => {
  it("keeps a __proto__ slash option as an own property", () => {
    const options = optionsFromSlash({ options: { data: [{ name: "__proto__", value: "hello" }] } });
    expect(Object.hasOwn(options, "__proto__")).toBe(true);
    expect(options["__proto__"]).toBe("hello");
    expect(Object.getPrototypeOf(options)).toBe(Object.prototype);
  });

  it("does not let an object-valued __proto__ option pollute the map", () => {
    const attachment = { name: "file.txt", url: "https://example.test/file" };
    const options = optionsFromSlash({
      options: { data: [{ name: "__proto__", value: attachment }] },
    });
    // The prototype must stay the default one: `options.url` must not leak the
    // attachment's fields through a rewritten prototype.
    expect(Object.getPrototypeOf(options)).toBe(Object.prototype);
    expect(Object.hasOwn(options, "__proto__")).toBe(true);
    expect(options["__proto__"]).toBe(attachment);
    expect((options as { url?: string }).url).toBeUndefined();
  });

  it("keeps a __proto__ prefix option and its coerced value", () => {
    const options = optionsFromPrefix(["42", "true"], [
      { name: "__proto__", description: "number", type: "integer" },
      { name: "constructor", description: "flag", type: "boolean" },
    ]);
    expect(Object.hasOwn(options, "__proto__")).toBe(true);
    expect(options["__proto__"]).toBe(42);
    expect(options["constructor"]).toBe(true);
    expect(Object.getPrototypeOf(options)).toBe(Object.prototype);
  });

  it("reports a missing required __proto__ option instead of reading Object.prototype", () => {
    const check = checkPrefixInvocation([], [
      { name: "__proto__", description: "value", required: true },
    ]);
    expect(check.issues).toEqual(["Missing required option: __proto__"]);
  });

  it("hands __proto__ option values to a command handler intact", async () => {
    const bot = new SparkBot({
      commandsDir: mkdtempSync(join(tmpdir(), "sparkcord-")),
      autoRegister: false,
    });
    const seen: Array<Record<string, unknown>> = [];
    const command: CommandDefinition = {
      name: "store",
      description: "Stores the parsed options.",
      options: [{ name: "__proto__", description: "a value" }],
      run(ctx) {
        seen.push(ctx.options);
      },
    };
    bot.commands.register({ definition: command, path: "store.ts" });
    const result = await bot.handleMessage({
      author: { bot: false, id: "1" },
      content: "!store hi",
      guildId: "2",
    });
    expect(result.ok).toBe(true);
    expect(seen).toHaveLength(1);
    expect(Object.hasOwn(seen[0]!, "__proto__")).toBe(true);
    expect(seen[0]!["__proto__"]).toBe("hi");
    expect(Object.getPrototypeOf(seen[0])).toBe(Object.prototype);
  });
});
