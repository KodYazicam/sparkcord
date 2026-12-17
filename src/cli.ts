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
import { validateCommands } from "./validate.js";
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
  node dist/cli.js --help
  node dist/cli.js --version

-h/--help and -v/--version are also accepted after a subcommand.

The library itself runs on Node 20+ with compiled .js command files.
The starter uses --experimental-strip-types, so it needs Node 22.6+.

validate checks every command file the same way the bot loads them,
then reports name/description/option/cooldown problems, duplicate command
and option names, option ordering, choice value types, and Discord's
25-option/25-choice/100-char limits.
Exit code 0 means the directory is ready to run.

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

export async function validateDir(requested: string | undefined, cwd: string): Promise<number> {
  const candidates = requested
    ? [isAbsolute(requested) ? requested : join(cwd, requested)]
    : [join(cwd, "src", "commands"), join(cwd, "commands")];
  const dir = candidates.find(isDirectory);
  if (!dir) {
    // A path that exists but is a file used to reach loadCommands(), where the
    // readdir error was swallowed: validate printed "0 command(s) OK" for e.g.
    // a single command file. Report it instead of a false success.
    const notDirectory = candidates.find((c) => existsSync(c));
    console.error(
      notDirectory
        ? `not a directory: ${notDirectory}`
        : `no commands directory found (looked at: ${candidates.join(", ")})`,
    );
    return 1;
  }
  const { issues, commands } = await validateCommands(dir);
  for (const issue of issues) {
    console.error(`error  ${issue.path}: ${issue.message}`);
  }
  if (issues.length) {
    console.error(`validate  ${commands} command(s), ${issues.length} issue(s) in ${dir}`);
    return 1;
  }
  console.log(`validate  ${commands} command(s) OK in ${dir}`);
  return 0;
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
    const requested = argv.find((a, i) => i >= 1 && !a.startsWith("-"));
    void validateDir(requested, cwd).then((code) => {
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
