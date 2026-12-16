import { describe, expect, it } from "vitest";
import type { CommandDefinition, CommandOption } from "../src/types.js";
import { validateDefinition } from "../src/validate.js";

const base: CommandDefinition = { name: "demo", description: "demo", run: () => undefined };
const messages = (definition: CommandDefinition): string[] =>
  validateDefinition(definition, "demo.ts").map((issue) => issue.message);

describe("Discord's name rule", () => {
  it("accepts Unicode lowercase option and subcommand names", () => {
    expect(
      messages({
        ...base,
        options: [
          { name: "kullanıcı", description: "u", type: "user" },
          { name: "ユーザー", description: "u", type: "user" },
          { name: "oʼzellik", description: "o" },
        ],
      }),
    ).toEqual([]);
    expect(
      messages({
        ...base,
        options: [
          {
            name: "grup",
            description: "g",
            type: "subcommandGroup",
            options: [{ name: "थाई", description: "t", type: "subcommand" }],
          },
        ],
      }),
    ).toEqual([]);
  });

  it("rejects option names Discord refuses", () => {
    for (const name of ["Kullanıcı", "UPPER", "hello world", "", "x".repeat(33)]) {
      const issues = messages({
        ...base,
        options: [{ name, description: "d", type: "user" } as CommandOption],
      });
      expect(issues.some((message) => message.includes("Discord name")), name).toBe(true);
    }
  });

  it("requires the lowercase variant for localized names", () => {
    expect(
      messages({ ...base, nameLocalizations: { de: "Begrüßen" } }).some((message) =>
        message.includes("must be a Discord name"),
      ),
    ).toBe(true);
    expect(messages({ ...base, nameLocalizations: { de: "begrüßen" } })).toEqual([]);
    // Context menu names stay free-form titles, mixed case and spaces included.
    expect(
      messages({
        name: "Report user",
        type: "user",
        nameLocalizations: { de: "Nutzer melden" },
        run: () => undefined,
      }),
    ).toEqual([]);
  });
});

describe("Discord's 8000-character command budget", () => {
  const bigOption = (name: string): CommandOption => ({
    name,
    description: "d".repeat(100),
    type: "string",
    choices: Array.from({ length: 25 }, (_, index) => ({
      name: `choice-${index}`.padEnd(100, "x"),
      value: `value-${index}`.padEnd(100, "y"),
    })),
  });

  it("rejects a command whose names, descriptions and values exceed it", () => {
    const issues = messages({
      ...base,
      description: "d".repeat(100),
      options: [bigOption("a"), bigOption("b")],
    });
    expect(issues.some((message) => message.includes("Discord allows at most 8000"))).toBe(true);
  });

  it("accepts a large command under the budget", () => {
    expect(
      messages({ ...base, options: [{ name: "a", description: "d", type: "string" }] }),
    ).toEqual([]);
  });

  it("counts the longest localization of a field, not each of them", () => {
    // Every choice name carries the same 100-char text in three locales.
    // Counting each localization would total 10000 for the choices alone and
    // reject the command; Discord counts only the longest variant per field.
    const localized: CommandOption = {
      name: "a",
      description: "d",
      type: "string",
      choices: Array.from({ length: 25 }, (_, index) => ({
        name: `choice-${index}`.padEnd(100, "x"),
        value: `value-${index}`,
        nameLocalizations: { de: "d".repeat(100), tr: "t".repeat(100), fr: "f".repeat(100) },
      })),
    };
    expect(messages({ ...base, options: [localized] })).toEqual([]);
  });
});

describe("NUMBER option range", () => {
  const numberOption = (extra: Partial<CommandOption>): CommandOption => ({
    name: "n",
    description: "n",
    type: "number",
    ...extra,
  });

  it("accepts the ±2^53 boundary for values and choices", () => {
    expect(messages({ ...base, options: [numberOption({ minValue: -(2 ** 53), maxValue: 2 ** 53 })] })).toEqual([]);
    expect(messages({ ...base, options: [numberOption({ choices: [{ name: "max", value: 2 ** 53 }] })] })).toEqual([]);
  });

  it("rejects values and choices beyond it", () => {
    expect(
      messages({ ...base, options: [numberOption({ choices: [{ name: "huge", value: 1e30 }] })] }).some((message) =>
        message.includes("must be a number within -2^53..2^53"),
      ),
    ).toBe(true);
    expect(
      messages({ ...base, options: [numberOption({ minValue: 2 ** 53 + 2 })] }).some((message) =>
        message.includes("must be within"),
      ),
    ).toBe(true);
    // INTEGER keeps the tighter safe-integer range.
    expect(
      messages({
        ...base,
        options: [{ name: "i", description: "i", type: "integer", maxValue: 2 ** 53 }],
      }).some((message) => message.includes("must be within")),
    ).toBe(true);
  });
});
