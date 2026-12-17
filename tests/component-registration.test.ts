import { describe, expect, it } from "vitest";
import { InteractionRouter } from "../src/utils/interactions.js";

describe("component handler registration", () => {
  it("keys by the first customId segment and passes the rest as args", async () => {
    const router = new InteractionRouter();
    router.onComponent({ customId: "ticket", run: ({ args }) => args.join(":") });
    expect(await router.dispatch({ isButton: () => true, customId: "ticket_close_9" }, null)).toEqual({
      ok: true,
      value: "close:9",
    });
  });

  it("rejects an id that dispatch can never match", () => {
    const router = new InteractionRouter();
    expect(() => router.onComponent({ customId: "ticket_close", run: () => "x" })).toThrow(
      /single segment/,
    );
    expect(router.components.size).toBe(0);
  });

  it("rejects an id the allowlist does not accept", () => {
    const router = new InteractionRouter();
    expect(() => router.onComponent({ customId: "bad id", run: () => "x" })).toThrow(
      /Invalid component customId/,
    );
    expect(router.components.size).toBe(0);
  });

  it("lowercases a valid id", () => {
    const router = new InteractionRouter();
    router.onComponent({ customId: "Ticket", run: () => "x" });
    expect([...router.components.keys()]).toEqual(["ticket"]);
  });

  it("rejects a duplicate id, case-insensitively, and keeps the first handler", async () => {
    const router = new InteractionRouter();
    router.onComponent({ customId: "ticket", run: () => "first" });
    expect(() => router.onComponent({ customId: "Ticket", run: () => "second" })).toThrow(
      /Duplicate component handler/,
    );
    expect(router.components.size).toBe(1);
    expect(await router.dispatch({ isButton: () => true, customId: "ticket" }, null)).toEqual({
      ok: true,
      value: "first",
    });
  });

  it("rejects a duplicate autocomplete command, case-insensitively", () => {
    const router = new InteractionRouter();
    router.onAutocomplete({ command: "ban", run: () => [] });
    expect(() => router.onAutocomplete({ command: "Ban", run: () => [] })).toThrow(
      /Duplicate autocomplete handler/,
    );
    expect(router.autocomplete.size).toBe(1);
  });

  it("rejects handlers without a run function", () => {
    const router = new InteractionRouter();
    expect(() => router.onComponent({ customId: "ticket" } as never)).toThrow(
      /run must be a function/,
    );
    expect(() => router.onAutocomplete({ command: "ban" } as never)).toThrow(
      /run must be a function/,
    );
    expect(router.components.size).toBe(0);
    expect(router.autocomplete.size).toBe(0);
  });
});
