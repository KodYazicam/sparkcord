import { readdirSync, realpathSync, statSync } from "node:fs";
import { join, extname } from "node:path";
import { pathToFileURL } from "node:url";
import type { CommandDefinition, EventDefinition, LoadedCommand, LoadedEvent } from "../types.js";

// ESM and CommonJS TypeScript variants are code modules too: Node's type
// stripping handles .mts and .cts exactly like .ts.
const CODE_EXT = new Set([".js", ".mjs", ".cjs", ".ts", ".mts", ".cts"]);
// Colocated unit tests and declarations must never be imported as command/event modules.
const SKIP_MODULE = /\.d\.[cm]?ts$|\.(?:test|spec)\.[cm]?[jt]s$/;

export function listModules(dir: string): string[] {
  const out: string[] = [];
  walk(dir, out, new Set());
  return out.sort();
}

function walk(dir: string, out: string[], seen: Set<string>): void {
  // Track the canonical directory, not the lexical path: a symlink that points
  // back into an ancestor would otherwise recurse until ENAMETOOLONG or a
  // stack overflow instead of stopping at the first repeat.
  let real = dir;
  try {
    real = realpathSync(dir);
  } catch {
    // The directory may be unreadable or vanish mid-walk; the lexical path is
    // still a safe key for this pass.
  }
  if (seen.has(real)) return;
  seen.add(real);
  let entries;
  try {
    entries = readdirSync(dir);
  } catch {
    return;
  }
  for (const name of entries) {
    if (name.startsWith(".")) continue;
    // A commandsDir pointed at a project root (or a symlink into the install)
    // would otherwise import every dependency as a command and fail to start.
    if (name === "node_modules") continue;
    const abs = join(dir, name);
    // A broken symlink or an entry removed between readdir and stat must not
    // abort the whole command load.
    let stat;
    try {
      stat = statSync(abs);
    } catch {
      continue;
    }
    if (stat.isDirectory()) {
      walk(abs, out, seen);
      continue;
    }
    if (!CODE_EXT.has(extname(name))) continue;
    if (SKIP_MODULE.test(name)) continue;
    out.push(abs);
  }
}

export function unwrapModule<T>(mod: Record<string, unknown>): T {
  const candidate = (mod["default"] ?? mod["command"] ?? mod["event"] ?? mod) as T | { default?: T };
  if (candidate && typeof candidate === "object" && "default" in (candidate as object)) {
    return (candidate as { default: T }).default;
  }
  return candidate as T;
}

function assertLoadable(file: string): void {
  // .mts and .cts are TypeScript as well: all three need a type-stripping
  // runtime or loader, and all three fail with ERR_UNKNOWN_FILE_EXTENSION
  // without one.
  if (!/\.(?:ts|mts|cts)$/.test(file)) return;
  // process.features.typescript is the authoritative answer when Node has
  // native support: it is false when --no-experimental-strip-types turned it
  // off and non-empty ("strip" or "transform") when the loader is active.
  const features = (process as NodeJS.Process & { features?: { typescript?: unknown } }).features;
  if (features?.typescript) return;
  // Older Node releases expose no feature flag. NODE_OPTIONS enables the loader
  // exactly like an execArgv flag, --experimental-transform-types also implies
  // type stripping, and the negated flag must not match "strip-types" as a
  // substring. Walk in order (NODE_OPTIONS first) so the last flag wins.
  const flags = [...(process.env["NODE_OPTIONS"] ?? "").split(/\s+/), ...process.execArgv];
  let stripTypes = false;
  for (const arg of flags) {
    if (arg === "--no-experimental-strip-types") stripTypes = false;
    else if (
      arg === "--experimental-strip-types" ||
      arg === "--experimental-transform-types" ||
      arg.includes("tsx")
    ) {
      stripTypes = true;
    }
  }
  if (stripTypes) return;
  throw new Error(
    `Cannot import TypeScript command ${file} on this Node process. Compile to .js, run Node 22.6+ with --experimental-strip-types, or use tsx.`,
  );
}

/**
 * Receives a module that failed to load. Passing one to `loadCommands()` or
 * `loadEvents()` keeps the loader going instead of rejecting on the first bad
 * file; the runtime omits it and still fails fast.
 */
export type LoadErrorHandler = (file: string, error: unknown) => void;

export async function loadCommands(
  dir: string,
  importer?: (url: string) => Promise<unknown>,
  onError?: LoadErrorHandler,
): Promise<LoadedCommand[]> {
  const importFn = importer ?? ((url: string) => import(url));
  const loaded: LoadedCommand[] = [];
  for (const file of listModules(dir)) {
    try {
      assertLoadable(file);
      const mod = (await importFn(pathToFileURL(file).href)) as Record<string, unknown>;
      const definition = unwrapModule<CommandDefinition>(mod);
      // A non-string name is rejected here, with the file path, instead of
      // surviving load() and failing later in the registry without it.
      if (typeof definition?.name !== "string" || !definition.name || typeof definition.run !== "function") {
        throw new Error(`Invalid command module: ${file} (need export default { name, description, run })`);
      }
      loaded.push({ definition, path: file });
    } catch (error) {
      if (!onError) throw error;
      onError(file, error);
    }
  }
  return loaded;
}

export async function loadEvents(
  dir: string,
  importer?: (url: string) => Promise<unknown>,
  onError?: LoadErrorHandler,
): Promise<LoadedEvent[]> {
  const importFn = importer ?? ((url: string) => import(url));
  const loaded: LoadedEvent[] = [];
  for (const file of listModules(dir)) {
    try {
      assertLoadable(file);
      const mod = (await importFn(pathToFileURL(file).href)) as Record<string, unknown>;
      const definition = unwrapModule<EventDefinition>(mod);
      // Event names go straight to client.on(), which stringifies a number:
      // `name: 123` used to register a listener for "123" that never fires.
      if (typeof definition?.name !== "string" || !definition.name || typeof definition.run !== "function") {
        throw new Error(`Invalid event module: ${file} (need export default { name, run })`);
      }
      loaded.push({ definition, path: file });
    } catch (error) {
      if (!onError) throw error;
      onError(file, error);
    }
  }
  return loaded;
}
