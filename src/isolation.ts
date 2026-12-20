import { spawn, spawnSync } from "node:child_process";
import {
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, dirname, join } from "node:path";
import type { Budget } from "./budget.js";
import type { Snapshot } from "./git.js";
import { inside, portable } from "./safety.js";

export type Overlay = ReadonlyMap<string, Buffer | string>;
export type Dependencies = "none" | "local";

export async function withCopy<T>(
  root: string,
  snapshot: Snapshot,
  overlay: Overlay,
  deps: Dependencies,
  action: (cwd: string) => Promise<T>,
): Promise<T> {
  // The child's cwd is canonical, even when TMPDIR uses /var or an 8.3 alias.
  // Permission grants and test discovery must refer to that same directory.
  const folder = mkdtempSync(join(realpathSync.native(tmpdir()), "missedcase-"));
  const cwd = join(folder, "project");
  mkdirSync(cwd, { mode: 0o700 });
  try {
    const dirs = new Set([cwd]);
    for (const [name, content] of new Map<string, string | Buffer>([
      ...snapshot.files,
      ...overlay,
    ])) {
      if (!portable(name) || /^node_modules(?:\/|$)/i.test(name))
        throw new Error("Invalid path in snapshot. Use regular project files.");
      const file = join(cwd, name);
      const dir = dirname(file);
      if (!dirs.has(dir)) {
        mkdirSync(dir, { recursive: true, mode: 0o700 });
        dirs.add(dir);
      }
      writeFileSync(file, content, { flag: "wx", mode: 0o600 });
    }
    const depsPath = join(root, "node_modules");
    if (deps === "local" && existsSync(depsPath)) {
      if (!lstatSync(depsPath).isDirectory())
        throw new Error("Use a regular local node_modules directory or set dependencies to none.");
      symlinkSync(depsPath, join(cwd, "node_modules"), "junction");
    }
    return await action(cwd);
  } finally {
    // Node removes a directory symlink itself. The original dependency tree is never a cleanup target.
    rmSync(folder, { recursive: true, force: true, maxRetries: 4, retryDelay: 75 });
  }
}

export interface ChildResult {
  code: number | null;
  timedOut: boolean;
  stdout: string;
  stderr: string;
}
const maxOutput = 1024 * 1024;
export function cleanEnv(cwd: string, seed: number): NodeJS.ProcessEnv {
  const home = inside(cwd, ".missedcase-runtime");
  mkdirSync(home, { recursive: true, mode: 0o700 });
  const env: NodeJS.ProcessEnv = {
    PATH: [
      dirname(process.execPath),
      ...(process.platform === "win32"
        ? [join(process.env.SystemRoot ?? "C:\\Windows", "System32")]
        : ["/usr/bin", "/bin"]),
    ].join(delimiter),
    HOME: home,
    USERPROFILE: home,
    TMP: home,
    TEMP: home,
    TMPDIR: home,
    APPDATA: home,
    LOCALAPPDATA: home,
    XDG_CACHE_HOME: home,
    CI: "1",
    TZ: "UTC",
    LANG: "C.UTF-8",
    NO_COLOR: "1",
    DO_NOT_TRACK: "1",
    MISSEDCASE_ACTIVE: "1",
    MISSEDCASE_SEED: String(seed),
    GIT_TERMINAL_PROMPT: "0",
    GIT_CONFIG_NOSYSTEM: "1",
    npm_config_offline: "true",
  };
  if (process.platform === "win32") {
    for (const key of ["SystemRoot", "WINDIR", "PATHEXT", "COMSPEC"])
      if (process.env[key]) env[key] = process.env[key];
  }
  return env;
}

function stopGroup(pid: number) {
  if (process.platform === "win32") {
    const tool = join(process.env.SystemRoot ?? "C:\\Windows", "System32", "taskkill.exe");
    spawnSync(tool, ["/pid", String(pid), "/T", "/F"], {
      windowsHide: true,
      stdio: "ignore",
      timeout: 3000,
    });
  } else {
    try {
      process.kill(-pid, "SIGKILL");
    } catch {
      /* The process group has already exited. */
    }
  }
}

/** Internal adapters supply argv. No command text from configuration or reports is accepted. */
export function runNode(
  cwd: string,
  args: string[],
  budget: Budget,
  seed: number,
  extra: Record<string, string> = {},
  stdin = "",
): Promise<ChildResult> {
  const timeout = budget.begin("a test process");
  const failed = { code: null, timedOut: false, stdout: "", stderr: "" };
  if (!timeout) return Promise.resolve({ ...failed, timedOut: true });
  return new Promise((resolve) => {
    const child = spawn(process.execPath, [`--random-seed=${seed || 1}`, ...args], {
      cwd,
      env: { ...cleanEnv(cwd, seed), ...extra },
      windowsHide: true,
      detached: process.platform !== "win32",
      shell: false,
      stdio: ["pipe", "pipe", "pipe"],
    });
    let timedOut = false,
      overflow = false;
    const stdout: Buffer[] = [],
      stderr: Buffer[] = [];
    let size = 0;
    function stop() {
      if (child.pid) stopGroup(child.pid);
      child.kill("SIGKILL");
    }
    const timer = setTimeout(() => {
      timedOut = true;
      budget.defer("a process exceeded its time limit");
      stop();
    }, timeout);
    function collect(chunks: Buffer[], chunk: Buffer) {
      if (overflow) return;
      size += chunk.length;
      if (size > maxOutput) {
        overflow = true;
        stop();
        return;
      }
      chunks.push(chunk);
    }
    child.stdout.on("data", (chunk) => collect(stdout, chunk));
    child.stderr.on("data", (chunk) => collect(stderr, chunk));
    child.stdin.on("error", () => {
      /* A failed import may close stdin early. */
    });
    child.stdin.end(stdin);
    child.on("error", () => {
      clearTimeout(timer);
      resolve(failed);
    });
    child.on("close", (code) => {
      clearTimeout(timer);
      if (overflow) {
        budget.defer("adapter output exceeded 1 MiB");
        resolve(failed);
        return;
      }
      resolve({
        code,
        timedOut,
        stdout: Buffer.concat(stdout).toString(),
        stderr: Buffer.concat(stderr).toString(),
      });
    });
  });
}
