import { describe, expect, it } from "vitest";
import { checkPrefixInvocation, toSlashPayload } from "../src/utils/slash.js";
import { validateDefinition } from "../src/validate.js";
import type { CommandDefinition, CommandOption } from "../src/types.js";

const base: CommandDefinition = {
  name: "timeout",
  description: "timeout a member",
  run: () => undefined,
};

const messages = (definition: CommandDefinition): string[] =>
  validateDefinition(definition, "timeout.js").map((issue) => issue.message);

const withOptions = (options: CommandOption[]) => ({ ...base, options });

describe("option constraints in slash payloads", () => {
  it("maps min/max value and length to Discord's field names", () => {
    const payload = toSlashPayload(
      withOptions([
        { name: "minutes", description: "m", type: "integer", minValue: 1, maxValue: 1440 },
        { name: "ratio", description: "r", type: "number", minValue: 0.5, maxValue: 2 },
        { name: "reason", description: "w", type: "string", minLength: 3, maxLength: 200 },
      ]),
    );
    expect(payload.options).toEqual([
      {
        name: "minutes",
        description: "m",
        type: 4,
        required: false,
        choices: undefined,
        min_value: 1,
        max_value: 1440,
      },
      {
        name: "ratio",
        description: "r",
        type: 10,
        required: false,
        choices: undefined,
        min_value: 0.5,
        max_value: 2,
      },
      {
        name: "reason",
        description: "w",
        type: 3,
        required: false,
        choices: undefined,
        min_length: 3,
        max_length: 200,
      },
    ]);
  });

  it("omits unset constraints", () => {
    const payload = toSlashPayload(withOptions([{ name: "x", description: "x" }]));
    const [option] = payload.options as Array<Record<string, unknown>>;
    expect(option).not.toHaveProperty("min_value");
    expect(option).not.toHaveProperty("max_value");
    expect(option).not.toHaveProperty("min_length");
    expect(option).not.toHaveProperty("max_length");
  });
});

describe("option constraint validation", () => {
  it("accepts valid bounds", () => {
    expect(
      messages(
        withOptions([
          { name: "a", description: "a", type: "integer", minValue: -5, maxValue: 5 },
          { name: "b", description: "b", type: "string", minLength: 0, maxLength: 6000 },
          { name: "c", description: "c", type: "number", minValue: 0 },
        ]),
      ),
    ).toEqual([]);
  });

  it("rejects value bounds on non-numeric options and length bounds on non-string options", () => {
    const issues = messages(
      withOptions([
        { name: "a", description: "a", type: "string", minValue: 1 },
        { name: "b", description: "b", type: "boolean", maxValue: 1 },
        { name: "c", description: "c", type: "integer", minLength: 1 },
        { name: "d", description: "d", type: "user", maxLength: 1 },
      ]),
    );
    expect(issues.some((m) => m.includes('"a"') && m.includes("minValue is only allowed on integer and number"))).toBe(true);
    expect(issues.some((m) => m.includes('"b"') && m.includes("maxValue is only allowed on integer and number"))).toBe(true);
    expect(issues.some((m) => m.includes('"c"') && m.includes("minLength is only allowed on string"))).toBe(true);
    expect(issues.some((m) => m.includes('"d"') && m.includes("maxLength is only allowed on string"))).toBe(true);
  });

  it("rejects non-numeric, fractional and out-of-range bounds", () => {
    const issues = messages(
      withOptions([
        { name: "a", description: "a", type: "integer", minValue: 1.5 },
        { name: "b", description: "b", type: "number", maxValue: Number.MAX_SAFE_INTEGER + 1 },
        { name: "c", description: "c", type: "string", minLength: -1 },
        { name: "d", description: "d", type: "string", maxLength: 6001 },
        { name: "e", description: "e", type: "string", maxLength: 1.5 },
        { name: "f", description: "f", type: "number", minValue: "1" as unknown as number },
        { name: "g", description: "g", type: "string", minLength: 6001 },
        { name: "h", description: "h", type: "string", maxLength: 0 },
      ]),
    );
    expect(issues.some((m) => m.includes('"a"') && m.includes("whole number"))).toBe(true);
    expect(issues.some((m) => m.includes('"b"') && m.includes("must be within"))).toBe(true);
    expect(issues.some((m) => m.includes('"c"') && m.includes("non-negative whole number"))).toBe(true);
    expect(issues.some((m) => m.includes('"d"') && m.includes("at most 6000"))).toBe(true);
    expect(issues.some((m) => m.includes('"e"') && m.includes("non-negative whole number"))).toBe(true);
    expect(issues.some((m) => m.includes('"f"') && m.includes("must be a finite number"))).toBe(true);
    // Discord caps both ends of a string option at 6000 and max_length is 1..6000.
    expect(issues.some((m) => m.includes('"g"') && m.includes("minLength must be at most 6000"))).toBe(true);
    expect(issues.some((m) => m.includes('"h"') && m.includes("maxLength must be at least 1"))).toBe(true);
  });

  it("rejects inverted bounds", () => {
    const issues = messages(
      withOptions([
        { name: "a", description: "a", type: "integer", minValue: 10, maxValue: 1 },
        { name: "b", description: "b", type: "string", minLength: 10, maxLength: 1 },
      ]),
    );
    expect(issues.some((m) => m.includes("minValue (10) must not exceed maxValue (1)"))).toBe(true);
    expect(issues.some((m) => m.includes("minLength (10) must not exceed maxLength (1)"))).toBe(true);
  });

  it("rejects constraints on subcommands", () => {
    const issues = messages(
      withOptions([
        {
          name: "sub",
          description: "sub",
          type: "subcommand",
          minLength: 1,
          options: [{ name: "x", description: "x" }],
        },
      ]),
    );
    expect(issues.some((m) => m.includes("subcommands cannot have minLength"))).toBe(true);
  });
});

describe("option constraints for prefix invocations", () => {
  it("enforces string length bounds", () => {
    const spec: CommandOption[] = [{ name: "reason", description: "why", minLength: 3, maxLength: 5 }];
    expect(checkPrefixInvocation(["abcd"], spec).issues).toEqual([]);
    expect(checkPrefixInvocation(["ab"], spec).issues).toEqual([
      "Option reason must be at least 3 characters",
    ]);
    expect(checkPrefixInvocation(["abcdef"], spec).issues).toEqual([
      "Option reason must be at most 5 characters",
    ]);
  });

  it("enforces numeric bounds after coercion", () => {
    const spec: CommandOption[] = [
      { name: "minutes", description: "m", type: "integer", minValue: 1, maxValue: 10 },
      { name: "ratio", description: "r", type: "number", minValue: 0.5, maxValue: 1.5 },
    ];
    expect(checkPrefixInvocation(["5", "1"], spec).issues).toEqual([]);
    expect(checkPrefixInvocation(["0", "0"], spec).issues).toEqual([
      "Option minutes must be at least 1",
      "Option ratio must be at least 0.5",
    ]);
    expect(checkPrefixInvocation(["11", "2"], spec).issues).toEqual([
      "Option minutes must be at most 10",
      "Option ratio must be at most 1.5",
    ]);
  });

  it("does not apply length bounds to booleans", () => {
    const spec: CommandOption[] = [{ name: "on", description: "on", type: "boolean" }];
    expect(checkPrefixInvocation(["yes"], spec).issues).toEqual([]);
  });
});
