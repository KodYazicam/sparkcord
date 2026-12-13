import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const FALLBACK_VERSION = "1.0.0";

export function packageVersion(metaUrl: string = import.meta.url): string {
  try {
    const pkgPath = join(dirname(fileURLToPath(metaUrl)), "..", "package.json");
    const pkg = JSON.parse(readFileSync(pkgPath, "utf8")) as { version?: unknown } | null;
    // A hand-edited package.json can hold a number, null, or an empty string.
    // Returning it would break the declared `string` contract for callers that
    // split the version, so only a non-empty string is accepted.
    return typeof pkg?.version === "string" && pkg.version ? pkg.version : FALLBACK_VERSION;
  } catch {
    return FALLBACK_VERSION;
  }
}
