import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { SparkBot } from "../src/client.js";
import { interactionKind } from "../src/utils/interactions.js";
import { optionsFromSlash, subcommandsFromSlash } from "../src/utils/slash.js";

const commandsDir = (): string => mkdtempSync(join(tmpdir(), "sparkcord-malformed-"));

type OptionNode = { name?: string; type?: number; value?: unknown; options?: OptionNode[] };

const slashRaw = (data: OptionNode[]) => ({ options: { data } });

describe("cyclic option payloads", () => {
  it("stops when a subcommand contains itself", () => {
    const node: OptionNode = { name: "admin", type: 1, options: [] };
    node.options?.push(node);

    expect(subcommandsFromSlash(slashRaw([node]))).toEqual({
      subcommand: "admin",
      subcommandGroup: null,
    });
    // The broken branch has no leaves; the subcommand itself is not one.
    expect(optionsFromSlash(slashRaw([node]))).toEqual({});
  });

  it("stops on a two-entry group/subcommand cycle", () => {
    const group: OptionNode = { name: "admin", type: 2, options: [] };
    const sub: OptionNode = { name: "ban", type: 1, options: [] };
    group.options?.push(sub);
    sub.options?.push(group);

    expect(subcommandsFromSlash(slashRaw([group]))).toEqual({
      subcommand: "ban",
      subcommandGroup: "admin",
    });
    expect(optionsFromSlash(slashRaw([group]))).toEqual({});
  });

  it("still reads the leaves of a valid nested command", () => {
    const raw = slashRaw([
      {
        name: "admin",
        type: 2,
        options: [
          {
            name: "member",
            type: 1,
            options: [{ name: "user", type: 6, value: "42" }],
          },
        ],
      },
    ]);
    expect(subcommandsFromSlash(raw)).toEqual({ subcommand: "member", subcommandGroup: "admin" });
    expect(optionsFromSlash(raw)).toEqual({ user: "42" });
  });
});

describe("throwing interaction predicates", () => {
  const boom = (): boolean => {
    throw new Error("predicate exploded");
  };

  it("classifies as unknown instead of throwing", () => {
    expect(interactionKind({ isChatInputCommand: boom })).toBe("unknown");
    expect(interactionKind({ isButton: boom })).toBe("unknown");
    expect(interactionKind({ isModalSubmit: boom })).toBe("unknown");
    expect(interactionKind({ isAutocomplete: boom })).toBe("unknown");
  });

  it("keeps trying the other predicates and the raw type", () => {
    expect(interactionKind({ type: 3, isButton: boom })).toBe("button");
    expect(interactionKind({ type: 2, isChatInputCommand: boom })).toBe("slash");
    // A broken select flavour must not hide a working generic predicate.
    expect(interactionKind({ isStringSelectMenu: boom, isAnySelectMenu: () => true })).toBe("select");
    expect(interactionKind({ isAnySelectMenu: boom })).toBe("unknown");
  });

  it("keeps the interaction as `this` for predicate methods", () => {
    const payload = {
      custom: true,
      isButton() {
        return this.custom;
      },
    };
    expect(interactionKind(payload)).toBe("button");
  });

  it("resolves handleInteraction instead of rejecting", async () => {
    const bot = new SparkBot({ commandsDir: commandsDir(), autoRegister: false });
    const result = await bot.handleInteraction({
      commandName: "ping",
      isChatInputCommand: boom,
      user: { id: "u1" },
    });
    expect(result).toEqual({ ok: false, reason: "not-slash" });
  });
});
