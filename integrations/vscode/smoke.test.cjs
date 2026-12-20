const { test } = require("node:test");
const assert = require("node:assert/strict");
const { execFileSync } = require("node:child_process");
const { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } = require("node:fs");
const { tmpdir } = require("node:os");
const { join, resolve } = require("node:path");
const { inspect } = require("./extension.cjs");

test("load a real saved survivor and skip stale source", async (t) => {
  const cwd = mkdtempSync(join(tmpdir(), "missedcase-editor-"));
  t.after(() => rmSync(cwd, { recursive: true, force: true, maxRetries: 3 }));
  const git = (...args) =>
    execFileSync(
      "git",
      [
        "-c",
        "core.hooksPath=none",
        "-c",
        "commit.gpgsign=false",
        "-c",
        "user.name=Fixture",
        "-c",
        "user.email=test@example.invalid",
        ...args,
      ],
      { cwd },
    );
  git("init", "-q");
  const file = "limit.mjs";
  const source = "export const accept = x => x <= 18;\n";
  writeFileSync(join(cwd, file), source);
  writeFileSync(
    join(cwd, "missedcase.json"),
    JSON.stringify({
      version: 1,
      dependencies: "none",
      limits: { repetitions: 2, maxMutants: 1 },
      suite: {
        runner: "probe",
        tests: [{ id: "early", module: file, export: "accept", args: [17], expected: true }],
      },
    }),
  );
  git("add", file, "missedcase.json");
  git("commit", "-qm", "Add limit");
  mkdirSync(join(cwd, "node_modules"));
  const pkg = join(cwd, "node_modules", "missedcase");
  symlinkSync(resolve(__dirname, "../.."), pkg, "junction");
  await assert.rejects(inspect(cwd));
  execFileSync(process.execPath, [join(pkg, "dist", "cli.js"), "check"], { cwd });
  const report = await inspect(cwd);
  assert.equal(report.skipped, 0);
  const [item] = report.files.get(file);
  assert.equal(item.line, 0);
  assert.equal(source.slice(item.start, item.end), "<=");
  assert.match(item.message, /Original suite missed/);
  writeFileSync(join(cwd, file), source.replace("<=", "<"));
  const stale = await inspect(cwd);
  assert.equal(stale.skipped, 1);
  assert.equal(stale.files.size, 0);
});
