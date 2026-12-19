import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { type Config, matches } from "../config.js";
import { git, type Pair } from "../git.js";

export interface Range {
  start: number;
  end: number;
}
export interface Change {
  file: string;
  added: Range[];
  removed: Range[];
}
export function sourceFile(file: string, config: Config): boolean {
  if (
    !/\.[cm]?[jt]sx?$/i.test(file) ||
    /\.(?:d|generated|gen|min|bundle)\.[cm]?[jt]sx?$/i.test(file)
  )
    return false;
  if (
    /(?:^|\/)(?:__tests__|__mocks__|__fixtures__|tests?|specs?|e2e|vendor|out|build|dist|generated|fixtures|benchmarks?|third_party)(?:\/|$)/i.test(
      file,
    )
  )
    return false;
  if (/(?:^|[./_-])(?:spec|test|stories|config|bench|e2e)(?:[./_-]|$)/i.test(file)) return false;
  if (config.suite && config.suite.runner !== "probe" && matches(file, config.suite.files))
    return false;
  if (config.cases.some((c) => "test" in c && (c.test === file || c.control.test === file)))
    return false;
  return matches(file, config.include) && !matches(file, config.exclude);
}

export function parseHunks(text: string, names: string[]): Change[] {
  const changes: Change[] = [];
  let current: Change | undefined;
  for (const line of text.split("\n")) {
    const header = /^diff --git a\/old\/(\d+) b\/new\/(\d+)$/.exec(line);
    if (header) {
      const file = names[Number(header[1])];
      if (!file || header[1] !== header[2])
        throw new Error("Unexpected Git patch path. Check the snapshot and Git version.");
      current = { file, added: [], removed: [] };
      changes.push(current);
      continue;
    }
    const range = /^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@/.exec(line);
    if (range && current) {
      const [, oldFrom, oldCount = "1", newFrom, newCount = "1"] = range;
      if (Number(newCount) > 0)
        current.added.push({ start: Number(newFrom), end: Number(newFrom) + Number(newCount) - 1 });
      if (Number(oldCount) > 0)
        current.removed.push({
          start: Number(oldFrom),
          end: Number(oldFrom) + Number(oldCount) - 1,
        });
    }
  }
  return changes;
}

/** Use indexed names so tabs, spaces, Unicode, quoting and renames cannot redirect a patch. */
export function diff(pair: Pair, config: Config): Change[] {
  const before = pair.base?.files ?? new Map<string, Buffer>();
  const after = pair.head.files;
  const names = [...new Set([...before.keys(), ...after.keys()])]
    .filter(
      (file) =>
        sourceFile(file, config) && !before.get(file)?.equals(after.get(file) ?? Buffer.alloc(0)),
    )
    .sort();
  if (!names.length) return [];
  const folder = mkdtempSync(join(tmpdir(), "missedcase-diff-"));
  try {
    mkdirSync(join(folder, "old"));
    mkdirSync(join(folder, "new"));
    for (const [i, name] of names.entries()) {
      writeFileSync(join(folder, "old", String(i)), before.get(name) ?? "");
      writeFileSync(join(folder, "new", String(i)), after.get(name) ?? "");
    }
    const text = git(
      folder,
      [
        "diff",
        "--no-index",
        "--no-color",
        "--no-ext-diff",
        "--no-textconv",
        "--no-renames",
        "--ignore-cr-at-eol",
        "--unified=0",
        "--src-prefix=a/",
        "--dst-prefix=b/",
        "--",
        "old",
        "new",
      ],
      undefined,
      [0, 1],
    ).toString();
    if (text && !text.startsWith("diff --git a/old/"))
      throw new Error("Unexpected Git diff format. Run with a standard Git executable.");
    return parseHunks(text, names).sort((a, b) => (a.file < b.file ? -1 : 1));
  } finally {
    rmSync(folder, { recursive: true, force: true, maxRetries: 3 });
  }
}
