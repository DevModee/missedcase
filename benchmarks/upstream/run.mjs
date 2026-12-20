import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { environment, fingerprint, inside, manifest, sha } from "../comparators/fixture.mjs";
import { observe, policy, summary } from "./observe.mjs";

const root = resolve(import.meta.dirname, "../..");
const scratch = inside(root, ".scratch/upstream");
const tools = inside(scratch, "tools/node_modules");
const mode = process.argv[2];
assert.equal(process.versions.node, "26.15.1");
assert(["--prepare", "--all", "--self-test"].includes(mode) && process.argv.length === 3);
mkdirSync(scratch, { recursive: true });
function read(file) {
  return readFileSync(file, "utf8").replaceAll("\r\n", "\n");
}
for (const path of ["package.json", "package-lock.json"]) {
  const target = inside(scratch, `tools/${path}`);
  const bytes = read(join(import.meta.dirname, path));
  if (mode === "--prepare") {
    mkdirSync(join(scratch, "tools"), { recursive: true });
    writeFileSync(target, bytes, { flag: "wx" });
  } else assert.equal(read(target), bytes);
}
if (mode === "--prepare") process.exit(0);
const versions = JSON.parse(read(join(import.meta.dirname, "package.json"))).dependencies;
for (const [name, version] of Object.entries(versions)) {
  const actual = JSON.parse(read(inside(tools, `${name}/package.json`))).version;
  assert.equal(actual, version.split("@").at(-1));
}
const batch = mkdtempSync(join(scratch, "batch-"));
const env = environment(join(batch, "git-home"));

function snapshots(row) {
  const cwd = inside(root, `.scratch/selection/${row.repo.split("/")[1]}`);
  const git = (args, input) =>
    execFileSync("git", args, {
      cwd,
      env,
      input,
      windowsHide: true,
      timeout: 15000,
      maxBuffer: 32 * 1024 * 1024,
      stdio: ["pipe", "pipe", "pipe"],
    });
  const ref = (id) => git(["rev-parse", id]).toString().trim();
  assert.equal(ref(`${row.head}^1`), row.base);
  function tree(commit) {
    if (row.lockfile) assert.equal(ref(`${commit}:${row.lockfile}`), row.lockBlob);
    const names = git([
      "ls-tree",
      "-rz",
      "--name-only",
      commit,
      "--",
      "package.json",
      "test.js",
      "test",
      ...(row.repo === "d3/d3-array" ? ["src", "vitest.config.js"] : [row.module]),
    ])
      .toString()
      .split("\0")
      .filter(Boolean);
    const bytes = git(["cat-file", "--batch"], names.map((path) => `${commit}:${path}\n`).join(""));
    const source = new Map(),
      tests = new Map();
    let offset = 0;
    for (const name of names) {
      const end = bytes.indexOf(10, offset);
      const [, size] = bytes
        .subarray(offset, end)
        .toString()
        .match(/^[a-f0-9]+ blob (\d+)$/);
      const content = bytes.subarray(end + 1, end + 1 + Number(size));
      offset = end + 2 + Number(size);
      assert.equal(bytes[offset - 1], 10);
      const collection = name.startsWith("test/") || name === "test.js" ? tests : source;
      collection.set(name, content);
    }
    assert.equal(offset, bytes.length);
    const digest = (files) =>
      sha(JSON.stringify(Array.from(files, ([name, content]) => [name, sha(content)])));
    return {
      source,
      tests,
      meta: {
        commit,
        moduleSha256: sha(source.get(row.module)),
        testSha256: sha(tests.get(row.test)),
        sourceTreeSha256: digest(source),
        testTreeSha256: digest(tests),
      },
    };
  }
  return [tree(row.base), tree(row.head)];
}

async function measure(row) {
  const [parent, candidate] = snapshots(row);
  const result = { id: row.id, runner: row.runner, parent: parent.meta, candidate: candidate.meta };
  for (const [suite, tests] of [
    ["old", parent.tests],
    ["new", candidate.tests],
  ]) {
    const attempts = { before: [], after: [] };
    for (let n = 0; n < policy.repeats; n++) {
      const sides = [
        ["before", parent],
        ["after", candidate],
      ];
      for (const [side, revision] of n % 2 ? sides.reverse() : sides) {
        attempts[side].push(await observe(batch, tools, row.runner, revision.source, tests, row));
      }
    }
    result[suite] = { before: summary(attempts.before), after: summary(attempts.after) };
    console.log(row.id, suite, result[suite].before.status, result[suite].after.status);
  }
  return result;
}

async function selfTest() {
  for (const runner of Object.keys(policy.options)) {
    const code =
      runner === "ava"
        ? `import test from "ava";
test("bound", t=>t.is(false,true));`
        : `import assert from "node:assert/strict";
${runner === "vitest" ? 'import {it} from "vitest";' : runner === "node:test" ? 'import {it} from "node:test";' : ""}
it("bound",()=>assert.equal(false,true));`;
    const source = new Map([["package.json", '{"type":"module"}']]);
    if (runner === "vitest")
      source.set("vitest.config.js", 'export default {test:{include:["test.js"]}};');
    for (const [expected, text] of [
      ["passed", code.replace("false", "true")],
      ["assertion", code],
      ["RangeError", code.replace("false", "(()=>{throw new RangeError()})()")],
    ]) {
      const result = await observe(batch, tools, runner, source, new Map([["test.js", text]]), {});
      console.log(runner, expected, result.status, result.failures?.[0]?.type);
      assert.equal(result.failures?.[0]?.type ?? result.status, expected);
    }
  }
}

try {
  if (mode === "--self-test") await selfTest();
  else {
    const start = performance.now();
    const all = manifest(),
      rows = new Array(all.length);
    let next = 0;
    async function worker() {
      while (next < all.length) {
        const index = next++;
        rows[index] = await measure(all[index]);
      }
    }
    const workers = await Promise.allSettled([worker(), worker(), worker()]);
    for (const outcome of workers) {
      if (outcome.status === "rejected") throw outcome.reason;
    }
    const result = {
      schemaVersion: 1,
      selectionSha256: fingerprint,
      policy,
      concurrency: 3,
      environment: {
        node: process.version,
        platform: process.platform,
        arch: process.arch,
        versions,
        lockSha256: sha(read(join(import.meta.dirname, "package-lock.json"))),
      },
      wallMs: Math.round(performance.now() - start),
      rows,
    };
    writeFileSync(
      inside(scratch, "upstream-results.json"),
      `${JSON.stringify(result, null, 2)}\n`,
      { flag: "wx" },
    );
  }
} finally {
  rmSync(batch, { recursive: true, force: true, maxRetries: 4, retryDelay: 150 });
}
