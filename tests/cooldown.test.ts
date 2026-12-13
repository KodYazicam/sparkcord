import { describe, expect, it } from "vitest";
import { CooldownStore, cooldownKey } from "../src/utils/cooldown.js";

describe("CooldownStore", () => {
  it("starts a window on first use and reports the rest of it afterwards", () => {
    const store = new CooldownStore();
    expect(store.remaining("ping:u1", 5, 1_000)).toBe(0);
    expect(store.remaining("ping:u1", 5, 1_001)).toBe(4_999);
    expect(store.size).toBe(1);
  });

  it("keeps one window per key so users do not block each other", () => {
    const store = new CooldownStore();
    expect(store.remaining("ping:u1", 5, 0)).toBe(0);
    expect(store.remaining("ping:u1", 5, 0)).toBe(5_000);
    expect(store.remaining("ping:u2", 5, 0)).toBe(0);
    expect(store.size).toBe(2);
  });

  it("starts a new window once the old one expired instead of returning a negative delay", () => {
    const store = new CooldownStore();
    store.remaining("ping:u1", 5, 0);
    expect(store.remaining("ping:u1", 5, 5_000)).toBe(0);
    expect(store.remaining("ping:u1", 5, 5_001)).toBe(4_999);
  });

  it("clears a single key or the whole store", () => {
    const store = new CooldownStore();
    store.remaining("ping:u1", 5, 0);
    store.remaining("ping:u2", 5, 0);

    store.clear("ping:u1");
    expect(store.size).toBe(1);
    expect(store.remaining("ping:u1", 5, 1)).toBe(0);

    store.clear();
    expect(store.size).toBe(0);
  });

  it("prunes expired entries once the map reaches the gc threshold", () => {
    const store = new CooldownStore();
    for (let i = 0; i < 500; i += 1) store.remaining(`old:${i}`, 1, 0);
    expect(store.size).toBe(500);

    // Every old entry expired at t=1000, so the lookup at t=2000 collects them
    // before recording the new window.
    expect(store.remaining("fresh", 60, 2_000)).toBe(0);
    expect(store.size).toBe(1);
    expect(store.remaining("fresh", 60, 2_001)).toBe(59_999);
  });

  it("keeps live entries when the gc runs above the threshold", () => {
    const store = new CooldownStore();
    for (let i = 0; i < 500; i += 1) store.remaining(`live:${i}`, 60, 0);

    // The gc runs on the next lookup, finds nothing expired, and keeps all 500.
    expect(store.remaining("extra", 60, 1)).toBe(0);
    expect(store.size).toBe(501);
  });

  it("builds a stable key from the command name and user id", () => {
    expect(cooldownKey("ping", "42")).toBe("ping:42");
  });
});
