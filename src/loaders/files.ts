import { readdirSync, realpathSync, statSync } from "node:fs";
import { isAbsolute, join, extname, relative, resolve, sep } from "node:path";
import { pathToFileURL } from "node:url";
import type { CommandDefinition, EventDefinition, LoadedCommand, LoadedEvent } from "../types.js";
import type { AutocompleteHandler, ComponentHandler } from "../utils/interactions.js";
import type { LoadedPlugin, SparkPlugin } from "../plugins.js";
import { assertPlugin } from "../plugins.js";

// ESM and CommonJS TypeScript variants are code modules too: Node's type
// stripping handles .mts and .cts exactly like .ts.
const CODE_EXT = new Set([".js", ".mjs", ".cjs", ".ts", ".mts", ".cts"]);
// Colocated unit tests and declarations must never be imported as command/event modules.
const SKIP_MODULE = /\.d\.[cm]?ts$|\.(?:test|spec)\.[cm]?[jt]s$/;

/** Canonical path of `path`, or null when it does not resolve (broken link, missing entry). */
function realPath(path: string): string | null {
  try {
    return realpathSync(path);
  } catch {
    return null;
  }
}

/** True when `candidate` is `root` itself or lives below it, on every platform. */
function isInside(root: string, candidate: string): boolean {
  const rel = relative(root, candidate);
  if (rel === "") return true;
  // A different Windows drive comes back absolute; ".." (or a ".." segment)
  // means the candidate is above the root. A sibling merely *named* "..foo"
  // is still inside, so compare whole segments instead of a prefix.
  return !isAbsolute(rel) && rel !== ".." && !rel.startsWith(`..${sep}`);
}

export function listModules(dir: string): string[] {
  // Exported to plain JavaScript: a non-string path has no entries, exactly
  // like a directory that cannot be read.
  if (typeof dir !== "string" || !dir) return [];
  const out: string[] = [];
  // Compare every entry against the canonical root: a commands directory that
  // is itself a symlink must still accept its own files, while a link inside
  // it that points elsewhere must not.
  const root = realPath(dir) ?? resolve(dir);
  walk(dir, out, new Set(), root);
  return out.sort();
}

function walk(dir: string, out: string[], seen: Set<string>, root: string): void {
  // Track the canonical directory, not the lexical path: a symlink that points
  // back into an ancestor would otherwise recurse until ENAMETOOLONG or a
  // stack overflow instead of stopping at the first repeat.
  const real = realPath(dir) ?? dir;
  // Never read or import outside the directory the caller pointed us at: a
  // symlink in the tree can otherwise pull in arbitrary code from elsewhere.
  if (!isInside(root, real)) return;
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
      walk(abs, out, seen, root);
      continue;
    }
    if (!CODE_EXT.has(extname(name))) continue;
    if (SKIP_MODULE.test(name)) continue;
    // statSync() followed the link; only hand import() a file that really lives
    // inside the module directory.
    const realFile = realPath(abs);
    if (!realFile || !isInside(root, realFile)) continue;
    out.push(abs);
  }
}

export function unwrapModule<T>(
  mod: Record<string, unknown>,
  keys: readonly string[] = ["default", "command", "event"],
): T {
  let candidate: unknown = mod;
  for (const key of keys) {
    // Match the historical `mod.default ?? mod.command ?? mod.event` chain:
    // a nullish named export falls through to the next key.
    if (mod[key] !== undefined && mod[key] !== null) {
      candidate = mod[key];
      break;
    }
  }
  if (candidate && typeof candidate === "object") {
    const record = candidate as Record<string, unknown>;
    // A nested default (`export default { default: cmd }`) is a deliberate
    // shape, so it is unwrapped before CommonJS interop is considered.
    if ("default" in record) {
      return record["default"] as T;
    }
    // CommonJS interop: `exports.command = ...` arrives both as a named export
    // and inside the synthetic default (module.exports), so the default-first
    // chain would return the wrapper object instead of the command. When the
    // default is that wrapper, prefer the named export the caller asked for.
    if (candidate === mod["default"]) {
      for (const key of keys) {
        if (key === "default") continue;
        if (record[key] !== undefined && record[key] !== null && record[key] === mod[key]) {
          return record[key] as T;
        }
      }
    }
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
        throw new Error(`Invalid command module: ${file} (need export default { name, run })`);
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

/**
 * One interaction handler loaded from `componentsDir`.
 *
 * A module is a component handler when it sets `customId` (the first
 * `custom_id` segment) and an autocomplete handler when it sets `command`.
 */
export type LoadedInteractionHandler =
  | { kind: "component"; handler: ComponentHandler; path: string }
  | { kind: "autocomplete"; handler: AutocompleteHandler; path: string };

/**
 * Loads button/select/modal and autocomplete handlers from a directory.
 *
 * One handler per module, mirroring one command per file:
 *
 * ```ts
 * export default { customId: "ticket", run(ctx) {} };   // component
 * export default { command: "ban", run(ctx) {} };        // autocomplete
 * ```
 *
 * `component`/`autocomplete` named exports work too. A module that sets both
 * `customId` and `command`, neither, or no `run` function is rejected with the
 * file path.
 */
export async function loadInteractionHandlers(
  dir: string,
  importer?: (url: string) => Promise<unknown>,
  onError?: LoadErrorHandler,
): Promise<LoadedInteractionHandler[]> {
  const importFn = importer ?? ((url: string) => import(url));
  const loaded: LoadedInteractionHandler[] = [];
  for (const file of listModules(dir)) {
    try {
      assertLoadable(file);
      const mod = (await importFn(pathToFileURL(file).href)) as Record<string, unknown>;
      const definition = unwrapModule<{
        customId?: unknown;
        command?: unknown;
        run?: unknown;
      }>(mod, ["default", "component", "autocomplete"]);
      if (!definition || typeof definition !== "object") {
        throw new Error(
          `Invalid handler module: ${file} (need export default { customId } or { command }, plus run)`,
        );
      }
      const { customId, command, run } = definition;
      if (customId !== undefined && (typeof customId !== "string" || !customId)) {
        throw new Error(`Invalid handler module: ${file} (customId must be a non-empty string)`);
      }
      if (command !== undefined && (typeof command !== "string" || !command)) {
        throw new Error(`Invalid handler module: ${file} (command must be a non-empty string)`);
      }
      if ((customId === undefined) === (command === undefined)) {
        throw new Error(
          `Invalid handler module: ${file} (set exactly one of customId for a component or command for autocomplete)`,
        );
      }
      if (typeof run !== "function") {
        throw new Error(`Invalid handler module: ${file} (need a run function)`);
      }
      if (typeof customId === "string") {
        loaded.push({
          kind: "component",
          handler: { customId, run: run as ComponentHandler["run"] },
          path: file,
        });
      } else {
        loaded.push({
          kind: "autocomplete",
          handler: { command: command as string, run: run as AutocompleteHandler["run"] },
          path: file,
        });
      }
    } catch (error) {
      if (!onError) throw error;
      onError(file, error);
    }
  }
  return loaded;
}

/**
 * Loads plugin modules from a directory.
 *
 * One plugin per module, mirroring one command per file:
 *
 * ```ts
 * export default { name: "audit", setup(bot) {}, onCommand(result) {} };
 * ```
 *
 * The `plugin` named export works like `command` does for command modules. A
 * module without a valid `name` or with a non-function hook is rejected with
 * its file path.
 */
export async function loadPlugins(
  dir: string,
  importer?: (url: string) => Promise<unknown>,
  onError?: LoadErrorHandler,
): Promise<LoadedPlugin[]> {
  const importFn = importer ?? ((url: string) => import(url));
  const loaded: LoadedPlugin[] = [];
  for (const file of listModules(dir)) {
    try {
      assertLoadable(file);
      const mod = (await importFn(pathToFileURL(file).href)) as Record<string, unknown>;
      const definition = unwrapModule<SparkPlugin>(mod, ["default", "plugin"]);
      if (!definition || typeof definition !== "object") {
        throw new Error(`Invalid plugin module: ${file} (need export default { name, ...hooks })`);
      }
      assertPlugin(definition);
      loaded.push({ plugin: definition, path: file });
    } catch (error) {
      if (!onError) throw error;
      onError(file, error);
    }
  }
  return loaded;
}
