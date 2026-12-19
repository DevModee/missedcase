import { spawnSync } from "node:child_process";
import { lstatSync, readFileSync } from "node:fs";
import { basename } from "node:path";
import { digest, excluded, hash, inside, portable } from "./safety.js";

const maxFiles = 20_000;
const maxBytes = 128 * 1024 * 1024;
const fullHash = /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/;
const oversized =
  "Snapshot exceeds 20,000 files or 128 MiB. Select a smaller checkout and exclude generated artifacts.";

export function git(root: string, args: string[], input?: string, acceptable = [0]): Buffer {
  const result = spawnSync(
    "git",
    [
      "--no-pager",
      "--no-replace-objects",
      "-c",
      "core.fsmonitor=false",
      "-c",
      "core.hooksPath=none",
      ...args,
    ],
    {
      cwd: root,
      windowsHide: true,
      timeout: 30_000,
      maxBuffer: maxBytes + 4 * 1024 * 1024,
      input,
      env: {
        ...process.env,
        GIT_OPTIONAL_LOCKS: "0",
        GIT_TERMINAL_PROMPT: "0",
        GIT_NO_LAZY_FETCH: "1",
        GIT_CONFIG_NOSYSTEM: "1",
        GIT_CONFIG_GLOBAL: process.platform === "win32" ? "NUL" : "/dev/null",
      },
    },
  );
  if (result.error || result.status === null || !acceptable.includes(result.status)) {
    throw new Error(
      `Git ${args[0]} failed. Run from the repository root and fetch the required revisions and blobs first.`,
    );
  }
  return result.stdout;
}

export function validRef(ref: string): boolean {
  return (
    ref.length <= 256 && /^[\p{L}\p{N}_][\p{L}\p{N}_./~^+-]*$/u.test(ref) && !ref.includes("..")
  );
}

export function revision(root: string, ref: string): string {
  if (!validRef(ref))
    throw new Error("Invalid Git revision. Specify a branch, tag or commit hash.");
  const commit = git(root, ["rev-parse", "--verify", "--end-of-options", `${ref}^{commit}`])
    .toString()
    .trim();
  if (!fullHash.test(commit)) throw new Error("Cannot resolve commit. Fetch the missing revision.");
  return commit;
}

export function parents(root: string, commit: string): string[] {
  if (!fullHash.test(commit)) throw new Error("Resolve a commit before reading its parents.");
  return git(root, ["rev-list", "--parents", "-n", "1", commit])
    .toString()
    .trim()
    .split(" ")
    .slice(1);
}

export function commonBase(root: string, head: string, base?: string): string | null {
  if (!base) return parents(root, head)[0] ?? null;
  const sha = git(root, ["merge-base", head, revision(root, base)])
    .toString()
    .trim();
  if (!fullHash.test(sha)) throw new Error("No common ancestor. Fetch full Git history.");
  return sha;
}

export type Snapshot = {
  revision: string;
  tree: string;
  files: ReadonlyMap<string, Buffer>;
  locks: Record<string, string>;
  omitted: number;
};

function summarize(commit: string, files: Map<string, Buffer>, omitted: number): Snapshot {
  const entries = Array.from(files.keys())
    .sort()
    .map((file) => [file, hash(files.get(file) ?? "")] as const);
  const locks = Object.fromEntries(
    entries.filter(([file]) =>
      /^(?:package-lock\.json|npm-shrinkwrap\.json|yarn\.lock|pnpm-lock\.yaml|bun\.lockb?)$/.test(
        basename(file),
      ),
    ),
  );
  return { revision: commit, tree: digest(entries), files, locks, omitted };
}

function checkPath(seen: Set<string>, file: string) {
  const name = file.normalize("NFC").toLowerCase();
  if (!portable(file) || seen.has(name)) {
    throw new Error(
      "Unportable or case-colliding Git paths. Rename these files before checking across platforms.",
    );
  }
  seen.add(name);
}

/** Read raw Git blobs, without checkout hooks, smudge filters, submodule fetches or worktree registration. */
export function committed(root: string, commit: string): Snapshot {
  if (!fullHash.test(commit)) throw new Error("Use a resolved commit for a snapshot.");
  const records = git(root, ["ls-tree", "-rz", "--full-tree", commit]).toString().split("\0");
  const blobs: { file: string; oid: string }[] = [];
  const seen = new Set<string>();
  let omitted = 0;
  for (const record of records) {
    if (!record) continue;
    const tab = record.indexOf("\t");
    const file = record.slice(tab + 1);
    const [mode, type, oid] = record.slice(0, tab).split(" ");
    if (excluded(file) || mode === "120000" || type !== "blob") {
      omitted++;
      continue;
    }
    if (!oid || !fullHash.test(oid))
      throw new Error("Unreadable Git tree. Run git fsck before checking.");
    checkPath(seen, file);
    blobs.push({ file, oid });
  }
  if (blobs.length > maxFiles) throw new Error(oversized);
  const files = new Map<string, Buffer>();
  if (blobs.length === 0) return summarize(commit, files, omitted);
  const data = git(root, ["cat-file", "--batch"], `${blobs.map(({ oid }) => oid).join("\n")}\n`);
  let pos = 0;
  for (const { file, oid } of blobs) {
    const end = data.indexOf(10, pos);
    const [actual, kind, length] = data.toString("ascii", pos, end).split(" ");
    const size = Number(length);
    if (
      actual !== oid ||
      end < 0 ||
      kind !== "blob" ||
      !Number.isSafeInteger(size) ||
      size < 0 ||
      data[end + 1 + size] !== 10
    ) {
      throw new Error("Missing or invalid Git blob. Fetch the complete revision before checking.");
    }
    pos = end + 1;
    files.set(file, data.subarray(pos, pos + size));
    pos += size + 1;
    if (pos > maxBytes) throw new Error(oversized);
  }
  return summarize(commit, files, omitted);
}

/** Explicitly selected working files. Untracked, non-ignored files participate in the fingerprint. */
export function working(root: string, commit: string): Snapshot {
  const names = git(root, ["ls-files", "--cached", "--others", "--exclude-standard", "-z"])
    .toString()
    .split("\0");
  const files = new Map<string, Buffer>();
  const seen = new Set<string>();
  let omitted = 0,
    bytes = 0;
  for (const file of names) {
    if (!file || file.startsWith(".missedcase/")) continue;
    if (excluded(file)) {
      omitted++;
      continue;
    }
    checkPath(seen, file);
    const path = inside(root, file);
    const stat = lstatSync(path, { throwIfNoEntry: false });
    if (!stat?.isFile()) {
      if (stat) omitted++;
      continue;
    }
    bytes += stat.size;
    if (bytes > maxBytes || files.size >= maxFiles) throw new Error(oversized);
    files.set(file, readFileSync(path));
  }
  return summarize(commit, files, omitted);
}

export interface Pair {
  root: string;
  base: Snapshot | null;
  head: Snapshot;
  worktree: boolean;
}
export function snapshots(
  root: string,
  options: { base?: string | undefined; head?: string | undefined; worktree: boolean },
): Pair {
  if (git(root, ["rev-parse", "--show-prefix"]).toString().trim())
    throw new Error("Run MissedCase at the Git repository root.");
  if (options.worktree && options.head && options.head !== "HEAD")
    throw new Error("Choose either --worktree or --head. A working snapshot starts at HEAD.");
  const head = revision(root, options.head ?? "HEAD");
  const base = options.worktree && !options.base ? head : commonBase(root, head, options.base);
  return {
    root,
    worktree: options.worktree,
    base: base ? committed(root, base) : null,
    head: options.worktree ? working(root, head) : committed(root, head),
  };
}
