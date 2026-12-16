import { describe, expect, it } from "vitest";
import type { CommandDefinition } from "../src/types.js";
import { optionsFromPrefix, toSlashPayload } from "../src/utils/slash.js";
import { validateDefinition } from "../src/validate.js";

const base: CommandDefinition = {
  name: "where",
  description: "channel picker",
  run: () => undefined,
};

/** One channel option, with extra fields merged in. */
function withChannel(extra: Record<string, unknown>): CommandDefinition {
  return {
    ...base,
    options: [{ name: "channel", description: "where", type: "channel", ...extra }],
  };
}

function firstOption(definition: CommandDefinition): Record<string, unknown> {
  const payload = toSlashPayload(definition);
  return (payload.options as Array<Record<string, unknown>>)[0]!;
}

describe("channel option types", () => {
  it("sends channel_types for a channel option", () => {
    expect(firstOption(withChannel({ channelTypes: [0, 15] }))["channel_types"]).toEqual([0, 15]);
  });

  it("omits channel_types when unset or empty", () => {
    expect(firstOption(withChannel({}))).not.toHaveProperty("channel_types");
    expect(firstOption(withChannel({ channelTypes: [] }))).not.toHaveProperty("channel_types");
  });

  it("never sends channel_types for another option type", () => {
    const option = firstOption({
      ...base,
      options: [{ name: "word", description: "w", type: "string", channelTypes: [0] }],
    });
    expect(option).not.toHaveProperty("channel_types");
  });

  it("accepts every known channel type", () => {
    expect(
      validateDefinition(
        withChannel({ channelTypes: [0, 1, 2, 3, 4, 5, 10, 11, 12, 13, 14, 15, 16] }),
        "where.js",
      ),
    ).toEqual([]);
  });

  it("rejects channelTypes outside channel options", () => {
    const issues = validateDefinition(
      {
        ...base,
        options: [{ name: "word", description: "w", type: "string", channelTypes: [0] }],
      },
      "where.js",
    );
    expect(issues.map((issue) => issue.message).join("\n")).toMatch(
      /channelTypes is only allowed on channel options/,
    );
  });

  it("rejects malformed channel type lists", () => {
    const cases: Array<[unknown, RegExp]> = [
      ["0", /must be an array/],
      [[], /at least one channel type/],
      [[99], /unknown channel type/],
      [[1.5], /unknown channel type/],
      [["0"], /unknown channel type/],
    ];
    for (const [value, pattern] of cases) {
      const issues = validateDefinition(withChannel({ channelTypes: value }), "where.js");
      expect(issues.map((issue) => issue.message).join("\n"), JSON.stringify(value)).toMatch(pattern);
    }
  });

  it("rejects channelTypes on subcommands", () => {
    const issues = validateDefinition(
      {
        ...base,
        options: [
          {
            name: "sub",
            description: "s",
            type: "subcommand",
            channelTypes: [0],
            options: [{ name: "channel", description: "c", type: "channel" }],
          },
        ],
      },
      "where.js",
    );
    expect(issues.map((issue) => issue.message).join("\n")).toMatch(
      /subcommands cannot have channelTypes/,
    );
  });

  it("keeps the raw word for prefix invocations", () => {
    // There is no channel object in a message, so the prefix parser maps the
    // word as before; channelTypes only shapes Discord's picker.
    const options = optionsFromPrefix(["123"], [
      { name: "channel", description: "where", type: "channel", channelTypes: [0] },
    ]);
    expect(options).toEqual({ channel: "123" });
  });
});
