import { strict as assert } from "node:assert";
import { execFileSync, spawn, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  existsSync,
  lstatSync,
  mkdirSync,
  readFileSync,
  realpathSync,
  writeFileSync,
} from "node:fs";
import { delimiter, dirname, join, resolve, sep } from "node:path";

const root = realpathSync(resolve(import.meta.dirname, "../.."));
export const scratch = inside(root, ".scratch/comparators");
export const tools = inside(scratch, "tools/node_modules");
export const fingerprint = "97633063ffe1b03fd72ffa92da01502c7b7cf02f3c71e0374064050cde344f12";
const reporter = readFileSync(join(import.meta.dirname, "probe-reporter.mjs"), "utf8").replaceAll(
  "\r\n",
  "\n",
);

export function sha(bytes) {
  return createHash("sha256").update(bytes).digest("hex");
}

export function inside(base, rel) {
  let current = base;
  for (const part of rel.split("/")) {
    assert(/^[\w.@-]+$/.test(part) && !part.endsWith(".") && !/^\.git$/i.test(part), "Unsafe path");
    current = join(current, part);
    assert(
      !lstatSync(current, { throwIfNoEntry: false })?.isSymbolicLink(),
      "Refusing a redirected path",
    );
  }
  assert(current.startsWith(base + sep));
  return current;
}

const isWindows = process.platform === "win32";
const gitPaths = [];
if (isWindows) {
  const where = join(process.env.SystemRoot, "System32", "where.exe");
  gitPaths.push(
    dirname(
      execFileSync(where, ["git.exe"], { encoding: "utf8", windowsHide: true }).split(/\r?\n/)[0],
    ),
  );
}
const systemPaths = isWindows
  ? [join(process.env.SystemRoot, "System32")]
  : ["/usr/bin", "/bin", "/usr/local/bin", "/opt/homebrew/bin"];

export function environment(home) {
  mkdirSync(home, { recursive: true });
  const env = {
    PATH: [dirname(process.execPath), ...gitPaths, ...systemPaths].join(delimiter),
    HOME: home,
    USERPROFILE: home,
    TMP: home,
    TEMP: home,
    TMPDIR: home,
    APPDATA: home,
    LOCALAPPDATA: home,
    CI: "true",
    DO_NOT_TRACK: "1",
    NO_COLOR: "1",
    TZ: "UTC",
    LANG: "C.UTF-8",
    npm_config_offline: "true",
    GIT_CONFIG_NOSYSTEM: "1",
    GIT_CONFIG_GLOBAL: join(home, "no-global-config"),
    GIT_TERMINAL_PROMPT: "0",
    GIT_OPTIONAL_LOCKS: "0",
    GIT_NO_LAZY_FETCH: "1",
    GIT_NO_REPLACE_OBJECTS: "1",
    GIT_CONFIG_COUNT: "3",
    GIT_CONFIG_KEY_0: "core.hooksPath",
    GIT_CONFIG_VALUE_0: join(home, "empty-hooks"),
    GIT_CONFIG_KEY_1: "core.autocrlf",
    GIT_CONFIG_VALUE_1: "false",
    GIT_CONFIG_KEY_2: "core.fsmonitor",
    GIT_CONFIG_VALUE_2: "false",
  };
  if (isWindows) {
    for (const k of ["SystemRoot", "WINDIR", "ComSpec", "PATHEXT"])
      if (process.env[k]) env[k] = process.env[k];
  }
  return env;
}

function git(cwd, env, ...args) {
  return execFileSync("git", args, {
    cwd,
    env,
    windowsHide: true,
    stdio: ["ignore", "pipe", "pipe"],
    maxBuffer: 10 * 1024 * 1024,
    timeout: 10000,
  });
}

export function manifest() {
  const data = JSON.parse(readFileSync(join(import.meta.dirname, "../selection.json"), "utf8"));
  assert.equal(
    sha(JSON.stringify(data)),
    fingerprint,
    "Selection changed. Restore the frozen manifest.",
  );
  return [...data.cases, ...data.controls];
}

export function sourcePair(row, env) {
  const repo = inside(root, `.scratch/selection/${row.repo.split("/")[1]}`);
  const read = (...args) => git(repo, env, ...args);
  assert.equal(
    read("rev-parse", `${row.head}^1`).toString().trim(),
    row.base,
    "Wrong first parent",
  );
  function snapshot(ref) {
    const paths = ["package.json", row.module];
    if (row.module.startsWith("src/")) {
      for (const file of read("ls-tree", "-rz", "--name-only", ref, "--", "src")
        .toString()
        .split("\0")) {
        if (/^src\/[\w-]+\.js$/.test(file) && file !== row.module) paths.push(file);
      }
    }
    const files = new Map(paths.map((file) => [file, read("cat-file", "blob", `${ref}:${file}`)]));
    const officialTest = read("cat-file", "blob", `${ref}:${row.test}`);
    if (row.lockfile)
      assert.equal(read("rev-parse", `${ref}:${row.lockfile}`).toString().trim(), row.lockBlob);
    return {
      files,
      meta: {
        revision: ref,
        sourceSha256: sha(files.get(row.module)),
        testSha256: sha(officialTest),
        treeSha256: sha(JSON.stringify([...files].map(([name, bytes]) => [name, sha(bytes)]))),
      },
    };
  }
  return { before: snapshot(row.base), after: snapshot(row.head) };
}

function testSource(row, probes) {
  const cases = probes.map(({ name, args, expected }) => [name, args, expected]);
  return `import { test } from "node:test";
import { deepStrictEqual } from "node:assert/strict";
import * as source from ${JSON.stringify(`./${row.module}`)};

if (!process.permission || ["net", "child", "fs.write"].some(key => process.permission.has(key))) {
  throw new Error("Run with the documented Node permissions.");
}

for (const [name, args, expected] of ${JSON.stringify(cases)}) {
  test(name, () => {
    let value;
    try {
      value = source[${JSON.stringify(row.export)}](...args);
    } catch (cause) {
      // An exception inside the implementation cannot be our equality assertion.
      throw new Error("Target threw", { cause });
    }
    deepStrictEqual(value, expected);
  });
}
`;
}

export function fixtures(row) {
  return {
    "probe-reporter.mjs": reporter,
    "control.test.mjs": testSource(row, [{ name: "control", ...row.control }]),
    "baseline.test.mjs": testSource(
      row,
      row.baseline.map((probe, i) => ({ name: `base-${i + 1}`, ...probe })),
    ),
    "regression.test.mjs": testSource(row, [
      { name: "regression", args: row.args, expected: row.expected },
    ]),
  };
}

export function writeTree(cwd, files, tests) {
  mkdirSync(cwd, { recursive: true });
  for (const [name, bytes] of [...files, ...Object.entries(tests)]) {
    const file = inside(cwd, name);
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, bytes);
  }
}

export function project(cwd, env, pair, tests, module) {
  const ref = (...args) =>
    git(cwd, env, ...args)
      .toString()
      .trim();
  const { "regression.test.mjs": regression, ...common } = tests;
  writeTree(cwd, pair.before.files, common);
  ref("init", "-q", "-b", "fixture");
  function commit(name, files) {
    ref("add", "--", ...files);
    ref(
      "-c",
      "user.name=Temporary benchmark fixture",
      "-c",
      "user.email=fixture@example.invalid",
      "commit",
      "-q",
      "-m",
      name,
    );
    return ref("rev-parse", "HEAD");
  }
  const base = commit("Project frozen baseline", [
    ...pair.before.files.keys(),
    ...Object.keys(common),
  ]);
  for (const name of pair.before.files.keys())
    if (!pair.after.files.has(name)) ref("rm", "--", name);
  writeTree(cwd, pair.after.files, { "regression.test.mjs": regression });
  const head = commit("Project candidate and add exact probe", [
    ...pair.after.files.keys(),
    "regression.test.mjs",
  ]);
  for (const [ref, source] of [
    [base, pair.before],
    [head, pair.after],
  ]) {
    assert.deepEqual(
      git(cwd, env, "cat-file", "blob", `${ref}:${module}`),
      source.files.get(module),
    );
  }
  assert.equal(ref("show", `${head}:regression.test.mjs`), regression.trim());
  const diff = ref(
    "diff",
    "--no-ext-diff",
    "--no-textconv",
    "--unified=0",
    base,
    head,
    "--",
    module,
  );
  const hunks = [];
  for (const h of diff.matchAll(/^@@ -\d+(?:,\d+)? \+(\d+)(?:,(\d+))? @@/gm)) {
    const start = Number(h[1]),
      count = Number(h[2] ?? 1);
    if (count > 0) hunks.push(`${module}:${start}-${start + count - 1}`);
  }
  return { base, head, hunks };
}

const maxBytes = 4 * 1024 * 1024;
export function run(cwd, env, args, timeoutMs) {
  const begin = performance.now();
  return new Promise((resolve) => {
    const child = spawn(process.execPath, args, {
      cwd,
      env,
      windowsHide: true,
      detached: !isWindows,
      stdio: ["ignore", "pipe", "pipe"],
    });
    const stdout = [];
    let timedOut = false,
      size = 0;
    const kill = () => {
      if (!child.pid) return;
      if (isWindows)
        spawnSync(
          join(process.env.SystemRoot, "System32", "taskkill.exe"),
          ["/PID", String(child.pid), "/T", "/F"],
          { windowsHide: true, stdio: "ignore", timeout: 5000 },
        );
      else {
        try {
          process.kill(-child.pid, "SIGKILL");
        } catch {
          /* Already exited. */
        }
      }
      child.kill("SIGKILL");
    };
    const timer = setTimeout(() => {
      timedOut = true;
      kill();
    }, timeoutMs);
    let driverPeakKiB = null,
      tail = "";
    child.stderr.on("data", (chunk) => {
      const text = tail + chunk.toString();
      const marker = text.match(/(?:^|\n)DRIVER_RSS (\d+)\r?\n/);
      if (marker) driverPeakKiB = Number(marker[1]);
      tail = text.slice(-32);
    });
    child.stdout.on("data", (chunk) => {
      size += chunk.length;
      if (size <= maxBytes) stdout.push(chunk);
      else if (size - chunk.length <= maxBytes) kill();
    });
    child.once("error", () => {
      clearTimeout(timer);
      resolve({
        code: null,
        durationMs: Math.round(performance.now() - begin),
        timedOut: false,
        stdout: "",
        driverPeakKiB,
      });
    });
    child.once("close", (code) => {
      clearTimeout(timer);
      resolve({
        code,
        durationMs: Math.round(performance.now() - begin),
        timedOut,
        driverPeakKiB,
        stdout: size <= maxBytes ? Buffer.concat(stdout).toString() : "",
      });
    });
  });
}

export function requireTools() {
  const pkg = JSON.parse(readFileSync(join(import.meta.dirname, "package.json"), "utf8"));
  const lock = readFileSync(join(import.meta.dirname, "package-lock.json"), "utf8").replaceAll(
    "\r\n",
    "\n",
  );
  assert(existsSync(tools), "Install the pinned comparator tools as documented in README.md.");
  assert.equal(
    readFileSync(join(scratch, "tools/package-lock.json"), "utf8").replaceAll("\r\n", "\n"),
    lock,
  );
  for (const [name, version] of Object.entries({ ...pkg.dependencies, ...pkg.overrides })) {
    assert.equal(
      JSON.parse(readFileSync(inside(tools, `${name}/package.json`), "utf8")).version,
      version,
    );
  }
  return {
    node: process.version,
    os: process.platform,
    arch: process.arch,
    ...pkg.dependencies,
    overrides: pkg.overrides,
    lockSha256: sha(lock),
  };
}
