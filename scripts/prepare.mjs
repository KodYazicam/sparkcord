#!/usr/bin/env node
// npm runs `prepare` for git installs, local `file:` installs, `npm pack`, and
// this checkout. Only a checkout has the devDependencies (TypeScript); a
// consumer installing the packed tarball from another project's node_modules
// does not, and that tarball already ships a built dist/. Build when the
// compiler is available, keep the shipped dist/ when there is one, and fail
// with an actionable message when neither is true.
import { existsSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { join } from "node:path";

const root = process.cwd();
// Resolve the compiler through its JS entry instead of node_modules/.bin so
// the same path works on Windows (where the shim is tsc.cmd) without a shell.
const tsc = join(root, "node_modules", "typescript", "bin", "tsc");
const dist = join(root, "dist", "index.js");

if (existsSync(tsc)) {
  const result = spawnSync(process.execPath, [tsc, "-p", "tsconfig.build.json"], {
    cwd: root,
    stdio: "inherit",
  });
  process.exit(result.status ?? 1);
}

if (existsSync(dist)) {
  console.warn(
    "[sparkcord] TypeScript is not installed here; keeping the shipped dist/ instead of rebuilding.",
  );
  process.exit(0);
}

console.error(
  "[sparkcord] Cannot build: TypeScript is not installed and dist/ is missing.\n" +
    "Run `npm install` in the sparkcord checkout before installing it from a local path, " +
    "or install it from git (`npm install github:KodYazicam/sparkcord`).",
);
process.exit(1);
