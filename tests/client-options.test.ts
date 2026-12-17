import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { SparkBot, createSparkBot } from "../src/client.js";

/** An empty but real commands directory: load() only rejects malformed paths. */
function commandsDir(): string {
  return mkdtempSync(join(tmpdir(), "sparkcord-options-"));
}

describe("SparkOptions validation", () => {
  it("rejects a nullish or non-object options argument with a clear message", () => {
    for (const malformed of [null, undefined, 42, "options", []]) {
      expect(() => new SparkBot(malformed as never)).toThrow(/options object with commandsDir/);
    }
  });

  it("rejects a non-string prefix instead of silently disabling prefix commands", async () => {
    await expect(createSparkBot({ commandsDir: commandsDir(), prefix: 5 as never })).rejects.toThrow(
      /prefix must be a string/,
    );
  });

  it("rejects owners that are not an array of id strings", async () => {
    await expect(
      createSparkBot({ commandsDir: commandsDir(), owners: "123" as never }),
    ).rejects.toThrow(/owners must be an array/);
    await expect(
      createSparkBot({ commandsDir: commandsDir(), owners: ["123", 4] as never }),
    ).rejects.toThrow(/owners must be an array/);
  });

  it("rejects an empty or non-string devGuildId", async () => {
    await expect(
      createSparkBot({ commandsDir: commandsDir(), devGuildId: "" }),
    ).rejects.toThrow(/devGuildId must be a non-empty string/);
    await expect(
      createSparkBot({ commandsDir: commandsDir(), devGuildId: 42 as never }),
    ).rejects.toThrow(/devGuildId must be a non-empty string/);
  });

  it("rejects an unknown readyEvent instead of never becoming ready", async () => {
    await expect(
      createSparkBot({ commandsDir: commandsDir(), readyEvent: "readyy" as never }),
    ).rejects.toThrow(/readyEvent must be "clientReady" or "ready"/);
  });

  it("rejects non-boolean switches that would silently keep their default", async () => {
    await expect(
      createSparkBot({ commandsDir: commandsDir(), autoRegister: "no" as never }),
    ).rejects.toThrow(/autoRegister must be a boolean/);
    await expect(
      createSparkBot({ commandsDir: commandsDir(), denyReplies: "false" as never }),
    ).rejects.toThrow(/denyReplies must be a boolean/);
  });

  it("still accepts every documented value", async () => {
    const bot = await createSparkBot({
      commandsDir: commandsDir(),
      prefix: "?",
      owners: ["1", "2"],
      devGuildId: "3",
      readyEvent: "ready",
      autoRegister: false,
      denyReplies: false,
    });
    expect(bot.options.prefix).toBe("?");
    expect(bot.options.owners).toEqual(["1", "2"]);
    expect(bot.options.readyEvent).toBe("ready");
  });
});
