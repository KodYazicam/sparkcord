import { describe, expect, it } from "vitest";
import { toSlashPayload } from "../src/utils/slash.js";
import { validateDefinition } from "../src/validate.js";
import type { CommandDefinition, CommandOption } from "../src/types.js";

const command = (options: CommandOption[]): CommandDefinition => ({
  name: "guarded",
  description: "Guarded option trees",
  options,
  run: () => undefined,
});

/** A subcommand group whose only child is itself. */
function cyclicOptions(): CommandOption[] {
  const group: CommandOption = {
    name: "group",
    description: "Group",
    type: "subcommandGroup",
    options: [],
  };
  (group.options as CommandOption[]).push(group);
  return [group];
}

/** A valid-but-absurd chain: one subcommand nested in the next, 20000 deep. */
function deeplyNestedOptions(depth = 20000): CommandOption[] {
  let options: CommandOption[] = [{ name: "leaf", description: "Leaf", type: "string" }];
  for (let index = 0; index < depth; index += 1) {
    options = [
      { name: `level${index}`.slice(0, 32), description: "Level", type: "subcommand", options },
    ];
  }
  return options;
}

describe("option tree guards", () => {
  it("validateDefinition reports a cycle instead of overflowing the stack", () => {
    const issues = validateDefinition(command(cyclicOptions()), "cyclic.js");
    expect(issues.some((issue) => /contains a cycle/.test(issue.message))).toBe(true);
  });

  it("toSlashPayload rejects a cycle with a TypeError", () => {
    expect(() => toSlashPayload(command(cyclicOptions()))).toThrow(TypeError);
    expect(() => toSlashPayload(command(cyclicOptions()))).toThrow(/cycle/i);
  });

  it("validateDefinition reports absurd nesting instead of overflowing the stack", () => {
    const issues = validateDefinition(command(deeplyNestedOptions()), "deep.js");
    expect(issues.some((issue) => /nested too deeply/.test(issue.message))).toBe(true);
  });

  it("toSlashPayload rejects absurd nesting with a TypeError", () => {
    expect(() => toSlashPayload(command(deeplyNestedOptions()))).toThrow(/nested too deeply/i);
  });

  it("does not mistake a shared subtree for a cycle", () => {
    const leaf: CommandOption = { name: "leaf", description: "Leaf", type: "string" };
    const first: CommandOption = {
      name: "first",
      description: "First",
      type: "subcommand",
      options: [leaf],
    };
    const second: CommandOption = {
      name: "second",
      description: "Second",
      type: "subcommand",
      options: [leaf],
    };
    expect(validateDefinition(command([first, second]), "shared.js")).toEqual([]);
    expect(() => toSlashPayload(command([first, second]))).not.toThrow();
  });
});
