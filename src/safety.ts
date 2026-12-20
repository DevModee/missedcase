import { createHash, randomUUID } from "node:crypto";
import {
  existsSync,
  lstatSync,
  mkdirSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { dirname, isAbsolute, join, relative, resolve, sep } from "node:path";

export function hash(bytes: string | Uint8Array): string {
  return createHash("sha256").update(bytes).digest("hex");
}

export function digest(value: unknown): string {
  return hash(JSON.stringify(value));
}

/** Portable Git paths. Refuse NTFS streams, device names, alternative separators and dot aliases. */
export function portable(file: string): boolean {
  return (
    file.length > 0 &&
    file.length <= 1024 &&
    !isAbsolute(file) &&
    file
      .split("/")
      .every(
        (part) =>
          part !== "" &&
          !/[. ]$/.test(part) &&
          !/[\p{Cc}<>:"\\|?*]/u.test(part) &&
          !/^(?:con|prn|aux|nul|com[0-9¹²³]|lpt[0-9¹²³])(?:\.|$)/i.test(part) &&
          !/^(?:\.git|git~1)$/i.test(part),
      )
  );
}

export function privatePath(file: string): boolean {
  return file
    .split("/")
    .some((p) =>
      /^(?:\.env(?:\..*)?|\.npmrc|\.netrc|\.pypirc|\.yarnrc(?:\.yml)?|\.ssh|\.aws|\.gnupg|id_(?:rsa|ed25519)|credentials(?:\.json)?|.*\.(?:key|pfx|pem|p12|db|sqlite3?))$/i.test(
        p,
      ),
    );
}

export function excluded(file: string): boolean {
  return (
    privatePath(file) ||
    /(?:^|\/)(?:\.git|\.missedcase|\.scratch|node_modules|\.pnpm-store|coverage|\.cache|\.turbo|\.next|\.vite|playwright-report|test-results)(?:\/|$)/i.test(
      file,
    )
  );
}

export function projectFile(file: string): boolean {
  return portable(file) && !excluded(file) && !file.startsWith("-");
}

/** Follow no symbolic links or junctions on a path under a trusted directory. */
export function inside(root: string, file: string): string {
  if (!portable(file)) throw new Error("Unsafe path. Use a relative path with forward slashes.");
  const abs = resolve(root, file);
  const rel = relative(root, abs);
  if (!rel || isAbsolute(rel) || rel === ".." || rel.startsWith(`..${sep}`)) {
    throw new Error("Path leaves the project. Choose a project file.");
  }
  let path = root;
  for (const part of file.split("/")) {
    path = join(path, part);
    if (lstatSync(path, { throwIfNoEntry: false })?.isSymbolicLink()) {
      throw new Error("Refusing a symlink or junction. Use a regular file in this project.");
    }
  }
  return abs;
}

export function readText(root: string, file: string, maxBytes = 1024 * 1024): string {
  const path = inside(root, file);
  const stat = lstatSync(path, { throwIfNoEntry: false });
  if (!stat?.isFile() || stat.size > maxBytes)
    throw new Error(`Cannot read ${file}. Check its size and that the file exists.`);
  return readFileSync(path, "utf8").replace(/^\uFEFF/, "");
}

export function readJson(root: string, file: string, maxBytes?: number): unknown {
  const text = readText(root, file, maxBytes);
  try {
    return JSON.parse(text);
  } catch {
    throw new Error(
      `Invalid JSON in ${file}. Check the syntax and remove comments or trailing commas.`,
    );
  }
}

export function createFile(root: string, file: string, content: string): void {
  const path = inside(root, file);
  mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
  if (existsSync(path))
    throw new Error(`${file} already exists. Edit that file or select a different path.`);
  writeFileSync(path, content, { flag: "wx", mode: 0o600 });
}

/** Only tool-owned, ignored data can be replaced. Never write through a user-provided hard link. */
export function saveLocal(root: string, file: string, value: unknown): void {
  saveText(root, file, `${JSON.stringify(value, null, 2)}\n`);
}

export function saveText(root: string, file: string, content: string): void {
  const path = inside(root, `.missedcase/${file}`);
  mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
  const ignore = inside(root, ".missedcase/.gitignore");
  if (!existsSync(ignore)) {
    try {
      writeFileSync(ignore, "*\n", { flag: "wx", mode: 0o600 });
    } catch (error) {
      if (!existsSync(ignore)) throw error;
    }
  }
  const tmp = `${path}.${randomUUID()}.tmp`;
  writeFileSync(tmp, content, { flag: "wx", mode: 0o600 });
  try {
    renameSync(tmp, path);
  } finally {
    rmSync(tmp, { force: true });
  }
}

const sensitive =
  /(?:-----BEGIN [A-Z ]*PRIVATE KEY-----|(?:gh[pousr]_|github_pat_|npm_|sk-(?:proj-)?|AKIA)[a-zA-Z0-9_-]{16,}|\bBearer\s+\S{8,}|:\/\/[^/\s:@]+:[^/\s@]+@|(?:\b[A-Za-z]:[\\/]|\/(?:home|Users)\/)[^"'\s]+|\b(?:10\.(?:\d+\.){2}|192\.168\.\d+\.|172\.(?:1[6-9]|2\d|3[01])\.\d+\.)\d{1,3}\b)/i;
const sensitiveKey =
  /^(?:password|passwd|api[_-]?key|access[_-]?token|refresh[_-]?token|secret|authorization|cookie|private[_-]?key|client[_-]?secret)$/i;

/** Best-effort rejection before serialization. Inputs and outputs must still be synthetic. */
export function assertPublicData(data: unknown, depth = 0): void {
  if (depth > 40 || (typeof data === "string" && sensitive.test(data))) {
    throw new Error(
      "Input or evidence is too deep or may contain private data. Use small synthetic examples.",
    );
  }
  if (data && typeof data === "object") {
    for (const [key, value] of Object.entries(data)) {
      if (
        sensitiveKey.test(key) ||
        sensitive.test(key) ||
        ["__proto__", "constructor", "prototype"].includes(key)
      ) {
        throw new Error(
          "A field may contain private data. Use synthetic data without credential fields.",
        );
      }
      assertPublicData(value, depth + 1);
    }
  }
}

export function publicMessage(error: unknown): string {
  if (
    error instanceof Error &&
    !("code" in error) &&
    !sensitive.test(error.message) &&
    error.message.length < 480
  ) {
    return error.message.replace(/\p{Cc}/gu, " ");
  }
  return "Unable to complete the operation. Check project access, configuration and local dependencies with missedcase doctor.";
}
