import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { join, resolve } from "node:path";
import { expect, it } from "vitest";
import { repo } from "../repository.js";

function cli(root: string, args: string[], input = "") {
  const r = spawnSync(process.execPath, [resolve("dist/cli.js"), ...args], {
    cwd: root,
    encoding: "utf8",
    input,
    windowsHide: true,
  });
  expect(r.status, r.stderr + r.stdout.slice(0, 500)).toBe(0);
  return r.stdout.trim();
}
const testFile = (name: string, n: number) => `import test from "node:test";
import assert from "node:assert/strict";
import {ok} from "./limit.mjs";
test("${name}",()=>assert.equal(ok(${n}),true));`;
function fixture(n: number) {
  const r = repo();
  r.commit({ "limit.mjs": "export const ok=n=>n<18", "old.test.mjs": testFile("control", 16) });
  r.commit({
    "limit.mjs": "export const ok=n=>n<=18",
    "new.test.mjs": testFile("new boundary", n),
  });
  return r;
}
it("discovers a new test, replays its evidence and serves only the summary", () => {
  const r = fixture(18);
  const report = JSON.parse(
    cli(r.root, ["scan", "--json", "--max-mutants", "1", "--repetitions", "2"]),
  );
  expect(report.cases[0].verdict).toBe("verified-fix");
  expect(report.baseline.files).toEqual(["old.test.mjs"]);
  expect(report.mutation.summary.additional).toBe(1);
  const html = cli(r.root, ["report", "--format", "html"]);
  expect(html).toContain("Hide detected variants");
  expect(html).toContain("<details");
  expect(html).not.toContain("<script");
  expect(existsSync(join(r.root, "missedcase.json"))).toBe(false);
  expect(JSON.parse(cli(r.root, ["replay", report.id, "--scan", "--json"])).id).toBe(report.id);
  const messages = `${[
    {
      id: 1,
      method: "initialize",
      params: {
        protocolVersion: "2025-06-18",
        clientInfo: { name: "test", version: "1" },
        capabilities: {},
      },
    },
    { method: "notifications/initialized" },
    { id: 2, method: "tools/list" },
    { id: 3, method: "tools/call", params: { name: "missedcase_report" } },
    {
      id: 4,
      method: "tools/call",
      params: { name: "missedcase_report", arguments: { id: "../outside" } },
    },
  ]
    .map((m) => JSON.stringify({ jsonrpc: "2.0", ...m }))
    .join("\n")}\n`;
  const replies = cli(r.root, ["mcp"], messages)
    .split("\n")
    .map((s) => JSON.parse(s));
  expect(replies[1].result.tools[0].annotations.readOnlyHint).toBe(true);
  expect(replies[2].result.content[0].text).toContain("verified-fix");
  expect(replies[2].result.content[0].text).not.toContain("new boundary");
  expect(replies[3].error.code).toBe(-32602);
  expect(r.git("diff", "--name-only")).toBe("");
});
it("does not credit a new test which also passed on the parent", () => {
  const r = fixture(17);
  const report = JSON.parse(
    cli(r.root, ["scan", "--json", "--max-mutants", "0", "--repetitions", "2", "--ci"]),
  );
  expect(report.cases[0].verdict).toBe("passed-both");
});
