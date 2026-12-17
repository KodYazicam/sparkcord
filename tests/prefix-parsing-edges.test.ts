import { describe, expect, it } from "vitest";
import type { CommandOption } from "../src/types.js";
import {
  checkPrefixInvocation,
  optionsFromPrefix,
  parsePrefixArgs,
  parsePrefixInvocation,
} from "../src/utils/slash.js";

describe("prefix quote parsing", () => {
  it("keeps apostrophes inside words instead of treating them as quotes", () => {
    expect(parsePrefixArgs("!poll What's the plan?", "!")).toEqual({
      name: "poll",
      args: ["What's", "the", "plan?"],
    });
    expect(parsePrefixArgs("!say It's Bob's", "!")).toEqual({
      name: "say",
      args: ["It's", "Bob's"],
    });
    // A real single-quoted argument still works at the start of a token.
    expect(parsePrefixArgs("!say 'hello world'", "!")).toEqual({
      name: "say",
      args: ["hello world"],
    });
    // Double quotes still open mid-word, e.g. key="a b".
    expect(parsePrefixArgs('!filter key="a b"', "!")).toEqual({
      name: "filter",
      args: ["key=a b"],
    });
    // An unterminated quote at token start keeps its documented behaviour.
    expect(parsePrefixArgs("!echo 'open", "!")).toEqual({ name: "echo", args: ["open"] });
  });
});

describe("prefix numeric coercion", () => {
  const spec: CommandOption[] = [
    { name: "minutes", description: "m", type: "integer", required: true },
    { name: "ratio", description: "r", type: "number" },
  ];

  it("does not coerce an empty argument to zero", () => {
    expect(optionsFromPrefix(["", "1.5"], spec)).toEqual({ minutes: "", ratio: 1.5 });
    expect(checkPrefixInvocation(["", "1.5"], spec).issues).toEqual([
      'Option minutes must be an integer (got "")',
    ]);
  });

  it("keeps out-of-range numbers as text and reports the range", () => {
    expect(optionsFromPrefix(["9007199254740993"], spec)).toEqual({
      minutes: "9007199254740993",
    });
    expect(checkPrefixInvocation(["9007199254740993"], spec).issues).toEqual([
      "Option minutes must be within Discord's safe integer range",
    ]);
    expect(optionsFromPrefix(["1", "1e30"], spec)).toEqual({ minutes: 1, ratio: "1e30" });
    expect(checkPrefixInvocation(["1", "1e30"], spec).issues).toEqual([
      "Option ratio must be within Discord's number range (-2^53..2^53)",
    ]);
    // A NUMBER token that only rounds onto the boundary is still out of range.
    expect(optionsFromPrefix(["1", "9007199254740993"], spec)).toEqual({
      minutes: 1,
      ratio: "9007199254740993",
    });
    expect(checkPrefixInvocation(["1", "9007199254740993"], spec).issues).toEqual([
      "Option ratio must be within Discord's number range (-2^53..2^53)",
    ]);
    // Exponent and hex tokens are whole numbers too: report the range, not the type.
    expect(checkPrefixInvocation(["1e30"], spec).issues).toEqual([
      "Option minutes must be within Discord's safe integer range",
    ]);
    // The documented boundary itself is still accepted.
    expect(optionsFromPrefix(["1", String(2 ** 53)], spec)).toEqual({ minutes: 1, ratio: 2 ** 53 });
  });
});

describe("subcommand parsing robustness", () => {
  const spec: CommandOption[] = [
    {
      name: "member",
      description: "m",
      type: "subcommandGroup",
      options: [{ name: "ban", description: "b", type: "subcommand" }],
    },
  ];

  it("does not throw on a non-string token after a group name", () => {
    expect(parsePrefixInvocation(["member", 42 as unknown as string], spec)).toEqual({
      subcommand: null,
      subcommandGroup: "member",
      options: {},
    });
    expect(checkPrefixInvocation(["member", 42 as unknown as string], spec).issues).toEqual([
      "Missing subcommand for group: member",
    ]);
  });
});

describe("prefix option mapping", () => {
  it("ignores a nameless option entry instead of storing an undefined key", () => {
    expect(optionsFromPrefix(["hello"], [{ description: "x", type: "string" } as CommandOption])).toEqual({});
  });

  it("does not let a nameless entry consume a positional argument", () => {
    // A nameless entry is already reported by validate and can never be
    // addressed by a handler, so the words the member typed belong to the
    // entries that do have names - the first word is not silently dropped.
    const spec: CommandOption[] = [
      { description: "nameless" } as CommandOption,
      { name: "user", description: "user", required: true },
      { name: "count", description: "count", type: "integer" },
    ];
    expect(optionsFromPrefix(["alice", "42"], spec)).toEqual({ user: "alice", count: 42 });
    const check = checkPrefixInvocation(["alice"], spec);
    expect(check.issues).toEqual([]);
    expect(check.options).toEqual({ user: "alice" });
    // Non-object entries are skipped the same way.
    expect(optionsFromPrefix(["alice"], [null as unknown as CommandOption, spec[1]!])).toEqual({
      user: "alice",
    });
  });
});

describe("prefix mention resolution", () => {
  it("maps a mention to the id Discord sends for the same slash option", () => {
    const spec: CommandOption[] = [
      { name: "user", description: "who", type: "user" },
      { name: "role", description: "which", type: "role" },
      { name: "channel", description: "where", type: "channel" },
      { name: "target", description: "any", type: "mentionable" },
    ];
    expect(
      optionsFromPrefix(["<@123>", "<@&456>", "<#789>", "<@!012>"], spec),
    ).toEqual({ user: "123", role: "456", channel: "789", target: "012" });
    // mentionable accepts a role mention as well.
    expect(optionsFromPrefix(["<@&456>"], [spec[3]!])).toEqual({ target: "456" });
  });

  it("keeps anything that is not a matching mention exactly as typed", () => {
    const user: CommandOption = { name: "user", description: "who", type: "user" };
    const channel: CommandOption = { name: "channel", description: "where", type: "channel" };
    expect(optionsFromPrefix(["123"], [user])).toEqual({ user: "123" });
    expect(optionsFromPrefix(["alice"], [user])).toEqual({ user: "alice" });
    // A role mention is not a user, and a user mention is not a channel.
    expect(optionsFromPrefix(["<@&456>"], [user])).toEqual({ user: "<@&456>" });
    expect(optionsFromPrefix(["<@123>"], [channel])).toEqual({ channel: "<@123>" });
    // String options are never rewritten.
    expect(
      optionsFromPrefix(["<@123>"], [{ name: "text", description: "text", type: "string" }]),
    ).toEqual({ text: "<@123>" });
  });
});
