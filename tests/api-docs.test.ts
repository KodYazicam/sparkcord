import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import * as api from "../src/index.js";

const doc = readFileSync(new URL("../docs/API.md", import.meta.url), "utf8");
const source = readFileSync(new URL("../src/index.ts", import.meta.url), "utf8");

/** Every name the package root exports at runtime. */
const runtimeExports = new Set(Object.keys(api));

/** Type-only exports never exist at runtime, so read them from the source. */
function typeExports(): Set<string> {
  const names = new Set<string>();
  const block = source.match(/export type \{([\s\S]*?)\} from/);
  for (const name of block?.[1].split(",") ?? []) {
    const trimmed = name.trim();
    if (trimmed) names.add(trimmed);
  }
  for (const match of source.matchAll(/\btype\s+([A-Za-z0-9_]+)/g)) {
    names.add(match[1]);
  }
  return names;
}

const documented = [...doc.matchAll(/^### `([^`]+)`/gm)].map((match) => match[1]);

describe("API reference", () => {
  it("documents every runtime export", () => {
    for (const name of runtimeExports) {
      expect(documented, `docs/API.md is missing ${name}`).toContain(name);
    }
  });

  it("documents every type export", () => {
    for (const name of typeExports()) {
      expect(documented, `docs/API.md is missing type ${name}`).toContain(name);
    }
  });

  it("has no stale sections for removed exports", () => {
    const known = new Set([...runtimeExports, ...typeExports()]);
    for (const name of documented) {
      expect(known, `docs/API.md documents ${name}, which the package no longer exports`).toContain(name);
    }
  });

  it("has one section per export", () => {
    expect(new Set(documented).size).toBe(documented.length);
  });

  it("keeps code fences balanced", () => {
    const count = (doc.match(/^```/gm) ?? []).length;
    expect(count % 2, `docs/API.md has ${count} fence markers`).toBe(0);
  });
});
