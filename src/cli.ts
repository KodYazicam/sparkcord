#!/usr/bin/env node
import {
  cpSync,
  existsSync,
  lstatSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  realpathSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { loadEvents, loadInteractionHandlers, loadPlugins, type LoadErrorHandler } from "./loaders/files.js";
import { InteractionRouter } from "./utils/interactions.js";
import { PluginRegistry } from "./plugins.js";
import { validateCommands, type ValidationIssue } from "./validate.js";
import { invokedDirectly } from "./main.js";
import { packageVersion } from "./version.js";

function help(): string {
  return `
sparkcord — file-based Discord.js v14 framework

Drop a file in commands/. Slash, prefix, cooldowns, and permissions
are wired for you. Tests never need a Discord token.

Usage:
  node dist/cli.js init [dir]     Scaffold a starter bot (Node 22.6+)
  node dist/cli.js validate [dir] Load + lint command definitions, no token needed
      --components <dir>          Also lint component/autocomplete handler modules
      --events <dir>              Also lint event modules
      --plugins <dir>             Also lint plugin modules
  node dist/cli.js --help
  node dist/cli.js --version

-h/--help and -v/--version are also accepted after a subcommand.

The library itself runs on Node 20+ with compiled .js command files.
The starter uses --experimental-strip-types, so it needs Node 22.6+.

validate checks every command file the same way the bot loads them,
then reports name/description/option/cooldown problems, duplicate command
and option names, option ordering, choice value types, and Discord's
25-option/25-choice/100-char limits. --components, --events and --plugins
extend the same run to the other module kinds the bot loads, so CI can catch
a duplicate customId or a plugin without a name before deploy.
Exit code 0 means every checked directory is ready to run.

Existing files are never overwritten. If the directory already has a
package.json, init refuses unless you pass --force.

License: Apache-2.0.
https://github.com/KodYazicam/sparkcord
`.trim();
}

/** True only for an existing directory; a file at the same path must not pass. */
function isDirectory(path: string): boolean {
  try {
    return statSync(path).isDirectory();
  } catch {
    return false;
  }
}

/**
 * True when `path` itself is a symbolic link, dangling ones included.
 *
 * `existsSync()` follows links, so it is false for a dangling one and
 * `cpSync()` would then create the file at the link target - outside the
 * directory the user pointed init at.
 */
function isSymlink(path: string): boolean {
  try {
    return lstatSync(path).isSymbolicLink();
  } catch {
    return false;
  }
}

/** Canonical location of an existing path, or its resolved form otherwise. */
function canonicalLocation(path: string): string {
  try {
    return realpathSync(path);
  } catch {
    return resolve(path);
  }
}

/**
 * True when `target` is the sparkcord package itself.
 *
 * Initialising there would scaffold the starter into the framework checkout
 * and point its own dependency at itself (`"sparkcord": "file:."`).
 */
export function isPackageTarget(target: string, packageRoot: string): boolean {
  return canonicalLocation(target) === canonicalLocation(packageRoot);
}

/** The slice of node:path the dependency spec needs; injectable for win32 tests. */
type PathApi = Pick<typeof import("node:path"), "relative" | "sep" | "isAbsolute">;

export function localDependency(
  target: string,
  packageRoot: string,
  pathApi: PathApi = { relative, sep, isAbsolute },
): string {
  const path = pathApi.relative(target, packageRoot).split(pathApi.sep).join("/");
  if (!path || path === ".") return "file:.";
  // On Windows a different drive makes relative() return an absolute path
  // ("C:/repo"); prefixing it with "./" would resolve against the target drive.
  if (pathApi.isAbsolute(path)) return `file:${path}`;
  return path.startsWith("..") ? `file:${path}` : `file:./${path}`;
}

/** The discord.js range this checkout requires, so the starter cannot pin an older peer. */
function discordPeerRange(packageRoot: string): string {
  try {
    const pkg = JSON.parse(readFileSync(join(packageRoot, "package.json"), "utf8")) as {
      peerDependencies?: Record<string, string>;
    };
    return pkg.peerDependencies?.["discord.js"] ?? "^14.28.1";
  } catch {
    return "^14.28.1";
  }
}

/**
 * Copies template entries into `target` without overwriting anything already
 * there. Existing directories are merged into instead of skipped: re-running
 * `init --force` on a project that already has `src/` must still scaffold the
 * missing starter files inside it. Returns a conflict description, or null.
 */
function scaffoldTemplate(sourceDir: string, targetDir: string, prefix = ""): string | null {
  for (const name of readdirSync(sourceDir)) {
    // npm's packlist always drops a template `.gitignore` from the tarball, so
    // it ships as `gitignore` and is restored here. Without it, a project
    // scaffolded from a packed install has nothing ignoring `.env` and a plain
    // `git add .` stages the bot token.
    const destName = name === "gitignore" ? ".gitignore" : name;
    const source = join(sourceDir, name);
    const dest = join(targetDir, destName);
    // A link is an existing entry: keep it and never write through it. This
    // also covers a dangling link, which existsSync() reports as missing and
    // cpSync() would resolve to its target outside the project.
    if (isSymlink(dest)) continue;
    if (existsSync(dest)) {
      // --force only bypasses the package.json refusal. It must not replace
      // files the user already has: the CLI promises existing files are kept.
      const sourceIsDir = isDirectory(source);
      if (sourceIsDir !== isDirectory(dest)) {
        return `${prefix}${destName} exists and is not a ${sourceIsDir ? "directory" : "file"}`;
      }
      if (sourceIsDir) {
        const conflict = scaffoldTemplate(source, dest, `${prefix}${destName}/`);
        if (conflict) return conflict;
      }
      continue;
    }
    cpSync(source, dest, { recursive: true });
  }
  return null;
}

function pointAtPackage(packagePath: string, target: string, packageRoot: string): void {
  const pkg = JSON.parse(readFileSync(packagePath, "utf8")) as {
    dependencies?: Record<string, string>;
  };
  pkg.dependencies = {
    ...(pkg.dependencies ?? {}),
    sparkcord: localDependency(target, packageRoot),
  };
  writeFileSync(packagePath, `${JSON.stringify(pkg, null, 2)}\n`);
}

export interface ValidateExtras {
  /** Directory of component/autocomplete handler modules (like `componentsDir`). */
  components?: string;
  /** Directory of event modules (like `eventsDir`). */
  events?: string;
  /** Directory of plugin modules (like `pluginsDir`). */
  plugins?: string;
}

/** Formats a thrown value for an error line without ever throwing itself. */
function describeError(error: unknown): string {
  try {
    if (error instanceof Error) return error.message || error.name || "unknown error";
    return String(error) || "unknown error";
  } catch {
    return "unknown error";
  }
}

interface ModuleValidation {
  /** Modules that loaded; the valid and invalid ones are separated by issues. */
  count: number;
  issues: ValidationIssue[];
  /** Human label for the summary line. */
  label: string;
}

/** Shape shared by every module loader: directory, optional importer, error sink. */
type ModuleLoader<T> = (
  dir: string,
  importer?: (url: string) => Promise<unknown>,
  onError?: LoadErrorHandler,
) => Promise<T[]>;

/**
 * Loads a module directory with the runtime loader and keeps going after one
 * bad file, exactly like validateCommands() does for commands.
 */
async function loadForValidation<T>(
  dir: string,
  load: ModuleLoader<T>,
  issues: ValidationIssue[],
): Promise<T[]> {
  try {
    return await load(dir, undefined, (file, error) => {
      issues.push({ path: file, message: describeError(error) });
    });
  } catch (error) {
    issues.push({ path: dir, message: describeError(error) });
    return [];
  }
}

/** Same checks SparkBot.load() runs for `componentsDir`, reported per file. */
async function validateComponents(dir: string): Promise<ModuleValidation> {
  const issues: ValidationIssue[] = [];
  const handlers = await loadForValidation(dir, loadInteractionHandlers, issues);
  // Registering mirrors the runtime: it catches a handler without a run
  // function, an invalid or multi-segment customId, and two files for the
  // same id or command.
  const router = new InteractionRouter();
  for (const loaded of handlers) {
    try {
      if (loaded.kind === "component") router.onComponent(loaded.handler);
      else router.onAutocomplete(loaded.handler);
    } catch (error) {
      issues.push({ path: loaded.path, message: describeError(error) });
    }
  }
  return { count: handlers.length, issues, label: "component handler(s)" };
}

/** Same checks SparkBot.load() runs for `eventsDir`, reported per file. */
async function validateEvents(dir: string): Promise<ModuleValidation> {
  const issues: ValidationIssue[] = [];
  const events = await loadForValidation(dir, loadEvents, issues);
  return { count: events.length, issues, label: "event module(s)" };
}

/** Same checks SparkBot.load() runs for `pluginsDir`, reported per file. */
async function validatePlugins(dir: string): Promise<ModuleValidation> {
  const issues: ValidationIssue[] = [];
  const plugins = await loadForValidation(dir, loadPlugins, issues);
  const registry = new PluginRegistry();
  for (const loaded of plugins) {
    try {
      registry.use(loaded.plugin);
    } catch (error) {
      issues.push({ path: loaded.path, message: describeError(error) });
    }
  }
  return { count: plugins.length, issues, label: "plugin(s)" };
}

export async function validateDir(
  requested: string | undefined,
  cwd: string,
  extras: ValidateExtras = {},
): Promise<number> {
  const candidates = requested
    ? [isAbsolute(requested) ? requested : join(cwd, requested)]
    : [join(cwd, "src", "commands"), join(cwd, "commands")];
  const dir = candidates.find(isDirectory);
  const hasExtras =
    extras.components !== undefined || extras.events !== undefined || extras.plugins !== undefined;
  let failed = false;
  if (!dir) {
    // A path that exists but is a file used to reach loadCommands(), where the
    // readdir error was swallowed: validate printed "0 command(s) OK" for e.g.
    // a single command file. Report it instead of a false success.
    const notDirectory = candidates.find((c) => existsSync(c));
    // A caller that only asked for another module kind did not request a
    // commands directory, so the default one simply being absent is not an
    // error; an explicit path that does not exist still is.
    if (requested || !hasExtras) {
      console.error(
        notDirectory
          ? `not a directory: ${notDirectory}`
          : `no commands directory found (looked at: ${candidates.join(", ")})`,
      );
      failed = true;
    }
  } else {
    const { issues, commands } = await validateCommands(dir);
    for (const issue of issues) {
      console.error(`error  ${issue.path}: ${issue.message}`);
    }
    if (issues.length) {
      console.error(`validate  ${commands} command(s), ${issues.length} issue(s) in ${dir}`);
      failed = true;
    } else {
      console.log(`validate  ${commands} command(s) OK in ${dir}`);
    }
  }
  for (const kind of ["components", "events", "plugins"] as const) {
    const value = extras[kind];
    if (value === undefined) continue;
    const target = isAbsolute(value) ? value : join(cwd, value);
    if (!isDirectory(target)) {
      console.error(`not a directory: ${target}`);
      failed = true;
      continue;
    }
    const result =
      kind === "components"
        ? await validateComponents(target)
        : kind === "events"
          ? await validateEvents(target)
          : await validatePlugins(target);
    for (const issue of result.issues) {
      console.error(`error  ${issue.path}: ${issue.message}`);
    }
    if (result.issues.length) {
      console.error(
        `validate  ${result.count} ${result.label}, ${result.issues.length} issue(s) in ${target}`,
      );
      failed = true;
    } else {
      console.log(`validate  ${result.count} ${result.label} OK in ${target}`);
    }
  }
  return failed ? 1 : 0;
}

export function run(argv: string[] = [], cwd = process.cwd()): number {
  // runCli is exported and argv can come from plain JavaScript: a nullish or
  // string argument used to throw on argv[0] or be iterated as characters.
  if (!Array.isArray(argv)) argv = [];
  const cmd = argv[0];
  if (!cmd || cmd === "-h" || cmd === "--help") {
    console.log(help());
    return 0;
  }
  if (cmd === "-v" || cmd === "--version") {
    console.log(packageVersion());
    return 0;
  }
  // A subcommand must never act when asked for help: `init --help` used to
  // scaffold into the current directory and `validate --help` used to lint it.
  if (argv.includes("--help") || argv.includes("-h")) {
    console.log(help());
    return 0;
  }
  // Version is documented next to --help as accepted after a subcommand, but
  // only argv[0] was checked: `init -v` fell through and scaffolded into the
  // current directory, and `validate -v` ran the linter instead.
  if (argv.includes("--version") || argv.includes("-v")) {
    console.log(packageVersion());
    return 0;
  }
  if (cmd === "validate") {
    // The positional argument stays the commands directory; --components,
    // --events and --plugins add the other module kinds. Parse them here so a
    // flag value is never mistaken for the positional directory.
    const extras: ValidateExtras = {};
    const positional: string[] = [];
    const rest = argv.slice(1);
    for (let index = 0; index < rest.length; index += 1) {
      const arg = rest[index] as string;
      const kind =
        arg === "--components" || arg === "--events" || arg === "--plugins"
          ? (arg.slice(2) as keyof ValidateExtras)
          : null;
      if (!kind) {
        if (!arg.startsWith("-")) positional.push(arg);
        continue;
      }
      const value = rest[index + 1];
      if (!value || value.startsWith("-")) {
        console.error(`missing value for ${arg}`);
        return 1;
      }
      extras[kind] = value;
      index += 1;
    }
    void validateDir(positional[0], cwd, extras).then((code) => {
      process.exitCode = code;
    });
    return 0;
  }
  if (cmd !== "init") {
    console.error(`unknown command: ${cmd}`);
    return 1;
  }
  const force = argv.includes("--force");
  const requested = argv.find((a, i) => i >= 1 && !a.startsWith("-")) ?? ".";
  const target = isAbsolute(requested) ? requested : join(cwd, requested);
  const here = dirname(fileURLToPath(import.meta.url));
  const packageRoot = dirname(here);
  // Scaffolding into the framework checkout would copy the starter over it and
  // rewrite its own dependency to "file:.": refuse before touching anything.
  if (isPackageTarget(target, packageRoot)) {
    console.error(`refusing to initialise ${target}: it is the sparkcord package itself`);
    return 1;
  }
  // mkdirSync({ recursive: true }) throws EEXIST for a file target, which used
  // to surface as an unhandled stack trace instead of a CLI error.
  if (existsSync(target) && !isDirectory(target)) {
    console.error(`refusing to initialise ${target}: it exists and is not a directory`);
    return 1;
  }
  try {
    mkdirSync(target, { recursive: true });
  } catch (error) {
    // An ancestor that is a regular file raises ENOTDIR here; report it as a
    // CLI error instead of escaping as an unhandled stack trace.
    console.error(`could not create ${target}: ${(error as Error).message}`);
    return 1;
  }
  const packagePath = join(target, "package.json");
  // scaffoldTemplate() keeps a symlink untouched, but the manifest handling
  // below reads and writes it: an existing link would rewrite its target, and a
  // dangling one is "missing" to existsSync(), so writeFileSync would create
  // the target outside the directory the user pointed init at. Refuse instead.
  if (isSymlink(packagePath)) {
    console.error(`refusing to initialise ${target}: package.json is a symbolic link`);
    return 1;
  }
  const hadPackageJson = existsSync(packagePath);
  if (hadPackageJson && !force) {
    console.error(`refusing to overwrite existing project in ${target} (pass --force)`);
    return 1;
  }
  const template = join(packageRoot, "templates", "basic");
  if (!existsSync(template)) {
    console.error("sparkcord template is missing from the package (templates/basic). Reinstall sparkcord.");
    return 1;
  }
  try {
    const conflict = scaffoldTemplate(template, target);
    if (conflict) {
      console.error(`refusing to initialise ${target}: ${conflict}`);
      return 1;
    }
  } catch (error) {
    console.error(`could not initialise ${target}: ${(error as Error).message}`);
    return 1;
  }
  if (!existsSync(packagePath)) {
    writeFileSync(
      packagePath,
      JSON.stringify(
        {
          name: "sparkcord-bot",
          private: true,
          type: "module",
          dependencies: {
            sparkcord: localDependency(target, packageRoot),
            // Keep the starter on the same peer range the library requires;
            // an older pin makes npm report a peer conflict on install.
            "discord.js": discordPeerRange(packageRoot),
          },
        },
        null,
        2,
      ),
    );
  }
  const templatePackage = existsSync(join(template, "package.json"));
  if (!hadPackageJson || (force && templatePackage)) {
    try {
      pointAtPackage(packagePath, target, packageRoot);
    } catch (error) {
      // A hand-edited package.json can be invalid JSON; keep the CLI's
      // one-line error contract instead of throwing out of run().
      console.error(`could not update ${packagePath}: ${(error as Error).message}`);
      return 1;
    }
  }
  console.log(`sparkcord project ready in ${target}`);
  // The template package.json is skipped when the target already had one, so
  // --force may leave a project without the starter's start script. Only
  // advertise `npm start` when it would actually work.
  let hasStart = false;
  try {
    const pkg = JSON.parse(readFileSync(packagePath, "utf8")) as {
      scripts?: { start?: unknown };
    };
    hasStart = typeof pkg?.scripts?.start === "string" && pkg.scripts.start.length > 0;
  } catch {
    // An unreadable package.json was already reported by pointAtPackage().
  }
  console.log("Next: cp .env.example .env  &&  npm install");
  console.log(
    hasStart
      ? "Then: npm start"
      : 'Then: node --experimental-strip-types src/index.ts (package.json has no start script; the starter expects "type": "module")',
  );
  return 0;
}

if (invokedDirectly(import.meta.url)) process.exitCode = run(process.argv.slice(2));
