import { describe, expect, it } from "vitest";
import { toSlashPayload } from "../src/utils/slash.js";
import { validateDefinition } from "../src/validate.js";
import type { CommandDefinition, CommandOption } from "../src/types.js";

const base: CommandDefinition = {
  name: "types",
  description: "every option type",
  run: () => undefined,
};

describe("option types", () => {
  it("maps every supported option type to Discord's numeric type", () => {
    const expected: Record<NonNullable<CommandOption["type"]>, number> = {
      subcommand: 1,
      subcommandGroup: 2,
      string: 3,
      integer: 4,
      boolean: 5,
      user: 6,
      channel: 7,
      role: 8,
      mentionable: 9,
      number: 10,
      attachment: 11,
    };

    for (const [type, code] of Object.entries(expected)) {
      const payload = toSlashPayload({
        ...base,
        options: [
          { name: "value", description: "value", type: type as CommandOption["type"] },
        ],
      });
      const options = payload.options as Array<{ type?: number }>;
      expect(options[0]?.type, type).toBe(code);
    }
  });

  it("accepts mentionable and attachment options", () => {
    expect(
      validateDefinition(
        {
          ...base,
          options: [
            { name: "member", description: "who", type: "mentionable" },
            { name: "file", description: "what", type: "attachment" },
          ],
        },
        "types.js",
      ),
    ).toEqual([]);
  });

  it("rejects choices and autocomplete on mentionable and attachment options", () => {
    const messages = validateDefinition(
      {
        ...base,
        options: [
          { name: "member", description: "who", type: "mentionable", choices: [{ name: "me", value: "1" }] },
          { name: "file", description: "what", type: "attachment", autocomplete: true },
        ],
      },
      "types.js",
    ).map((issue) => issue.message);

    expect(messages.some((message) => message.includes('option "member"') && message.includes("choices"))).toBe(
      true,
    );
    expect(
      messages.some((message) => message.includes('option "file"') && message.includes("autocomplete")),
    ).toBe(true);
  });
});
