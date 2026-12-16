import { describe, expect, it } from "vitest";
import { toSlashPayload } from "../src/utils/slash.js";
import { validateDefinition } from "../src/validate.js";
import type { CommandDefinition } from "../src/types.js";

const base: CommandDefinition = {
  name: "nsfw",
  description: "Age-restricted command",
  run: () => "ok",
};

const menu: CommandDefinition = { name: "Ban User", type: "user", run: () => "ok" };

const messages = (command: CommandDefinition): string[] =>
  validateDefinition(command, "cmd.js").map((issue) => issue.message);

describe("nsfw command flag", () => {
  it("reaches the chat-input payload only for the strict true", () => {
    expect(toSlashPayload({ ...base, nsfw: true })).toMatchObject({ nsfw: true });
    expect(toSlashPayload(base)).not.toHaveProperty("nsfw");
    expect(toSlashPayload({ ...base, nsfw: false })).not.toHaveProperty("nsfw");
    // Untyped .js modules can carry anything: only true is sent.
    expect(toSlashPayload({ ...base, nsfw: "yes" as never })).not.toHaveProperty("nsfw");
  });

  it("is never sent for context menu commands", () => {
    expect(toSlashPayload({ ...menu, nsfw: false })).not.toHaveProperty("nsfw");
    expect(toSlashPayload({ ...menu, nsfw: true })).not.toHaveProperty("nsfw");
  });

  it("validates the field and rejects it on context menu commands", () => {
    expect(messages({ ...base, nsfw: true })).toEqual([]);
    expect(messages({ ...base, nsfw: false })).toEqual([]);
    expect(messages({ ...base, nsfw: "yes" } as never)).toContain("nsfw must be a boolean");
    expect(messages({ ...menu, nsfw: false })).toEqual([]);
    expect(messages({ ...menu, nsfw: true })).toContain(
      "nsfw is only available for chat-input commands; Discord ignores it on context menu commands",
    );
  });
});
