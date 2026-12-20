import { spawnSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { expect, it } from "vitest";
import { repo } from "../repository.js";

function cli(cwd: string, args: string[], code = 0, input = "", env: Record<string, string> = {}) {
  const result = spawnSync(process.execPath, [resolve("dist/cli.js"), ...args], {
    cwd,
    encoding: "utf8",
    input,
    env: { ...process.env, ...env },
    timeout: 40000,
    windowsHide: true,
    maxBuffer: 4 * 1024 * 1024,
  });
  expect(
    result.status,
    `${args} ${result.error?.message ?? ""} ${result.stderr} ${result.stdout.slice(0, 1000)}`,
  ).toBe(code);
  return result.stdout.trim() || result.stderr.trim();
}
const target = { module: "src/coupon.ts", export: "accept" };
const config = {
  version: 1,
  limits: { repetitions: 2 },
  suite: {
    runner: "probe",
    tests: [
      { id: "early", ...target, args: [17], expected: true },
      { id: "late", ...target, args: [19], expected: false },
    ],
  },
  cases: [
    {
      id: "C1",
      criterion: "Accept through 18.",
      ...target,
      args: [18],
      expected: true,
      boundary: "inclusive",
      control: { args: [19], expected: false },
    },
  ],
};
const fixed = "export const accept = (h:number) => h <= 18";
it("keeps hook errors passive with global flags before or after the command", () => {
  const r = repo();
  for (const args of [
    ["hook", "--json"],
    ["--json", "hook"],
  ]) {
    expect(cli(r.root, [...args, "--config", "../outside.json"])).toBe("{}");
  }
  const error = JSON.parse(cli(r.root, ["--json", "check", "--config", "hook"], 2));
  expect(error.exitCode).toBe(2);
});

it("preserves JSON verdicts and exit codes when reading and replaying saved runs", () => {
  const r = pair();
  for (const [extra, code, status] of [
    [["--min-score", "100"], 1, "failed"],
    [["--max-processes", "1"], 2, "incomplete"],
  ] as const) {
    const result = JSON.parse(cli(r.root, ["check", "--diff", "--json", ...extra], code));
    expect(result).toMatchObject({ schemaVersion: 1, exitCode: code, status });
    expect(JSON.parse(cli(r.root, ["report", result.id, "--format", "json"]))).toEqual(result);
    expect(JSON.parse(cli(r.root, ["replay", result.id, "--json"], code))).toMatchObject({
      id: result.id,
      exitCode: code,
      status,
    });
  }
});
function pair() {
  const r = repo();
  r.commit({ "src/coupon.ts": fixed.replace("<=", "<") });
  r.commit({ "src/coupon.ts": fixed, "missedcase.json": JSON.stringify(config) });
  return r;
}

it("initializes safely, identifies missing configuration and rejects conflicting CLI inputs", () => {
  const r = repo();
  r.commit({ "index.js": "export const n=0" });
  expect(JSON.parse(cli(r.root, ["doctor", "--json"], 2)).ok).toBe(false);
  expect(cli(r.root, ["init"])).toContain("Created");
  expect(cli(r.root, ["init"], 2)).toContain("already exists");
  expect(cli(r.root, ["doctor"])).toContain("ok");
  expect(cli(r.root, ["check", "--timeout", "bad"], 2)).toContain("Invalid --timeout");
  expect(cli(r.root, ["check", "--max-mutants", "-1"], 2)).toMatch(/option|mutants/);
  expect(cli(r.root, ["replay", "../../escape", "--json"], 2)).toContain("Invalid run ID");
  expect(cli(r.root, ["check", "--head", "HEAD^", "--worktree"], 2)).toContain("Choose either");
  expect(cli(r.root, ["check", "--unknown"], 2)).toContain("--help");
});

it("delivers evidence, machine-readable CI output, replay and memory through the installed entry point", () => {
  const r = pair();
  const text = cli(r.root, ["check", "--ci", "--diff", "--profile", "quick", "--json"]);
  const report = JSON.parse(text);
  expect(report.cases[0].verdict).toBe("verified-fix");
  expect(report.mutation.summary.additional).toBe(1);
  expect(report.id).toMatch(/^MC-[A-F0-9]{20}$/);
  expect(readFileSync(join(r.root, ".missedcase/summary.md"), "utf8")).toContain(report.id);
  expect(readFileSync(join(r.root, ".missedcase/junit.xml"), "utf8")).toContain("testsuite");
  expect(cli(r.root, ["report", report.id, "--format", "markdown"])).toContain("Verified fixes");
  expect(cli(r.root, ["report", "--format", "html"])).toContain("Content-Security-Policy");
  expect(cli(r.root, ["report", "--format", "junit"])).toContain('failures="0"');
  expect(cli(r.root, ["replay", report.id, "--no-color"])).toContain("Replay matched");
  const cards = JSON.parse(cli(r.root, ["memory", "export"])).records;
  expect(cards).toHaveLength(1);
  expect(cli(r.root, ["memory", "forget", cards[0].id])).toContain("removed");
  expect(JSON.parse(cli(r.root, ["memory"]))).toHaveLength(0);
  const pattern = JSON.parse(cli(r.root, ["history", "--learn", "HEAD", "--case", "C1"]));
  expect(JSON.parse(cli(r.root, ["history", "--json"])).confirmed[0].id).toBe(pattern.id);
  expect(r.git("status", "--porcelain")).toBe("");
});

it("protects a frozen criteria brief and surfaces conflicting outcomes without HTML injection", () => {
  const r = pair();
  const rule = "<b>Reject old behavior.</b>";
  r.put("SPEC.md", `C1: ${rule}`);
  r.put(
    "review.json",
    JSON.stringify({
      ...config,
      cases: config.cases.map((c) => ({ ...c, criterion: rule })),
      review: {
        source: "SPEC.md",
        interface: "accept(hour)",
        seen: ["spec", "interface", "patch"],
        isolation: "shared",
      },
    }),
  );
  const flag = ["--config", "review.json"];
  const brief = cli(r.root, ["review", ...flag]);
  expect(brief).not.toContain("coupon.ts");
  expect(JSON.parse(brief).criteria.C1).toBe(rule);
  expect(cli(r.root, ["check", ...flag], 2)).toContain("--freeze");
  expect(JSON.parse(cli(r.root, ["review", "--freeze", ...flag])).isolation).toBe("shared");
  expect(
    cli(r.root, ["check", ...flag, "--profile", "local", "--verbose", "--no-color"]),
  ).toContain("verified-fix");
  expect(cli(r.root, ["report", "--format", "html"])).toContain("&lt;b&gt;");
  r.put("SPEC.md", "C1: A different policy.");
  expect(cli(r.root, ["check", ...flag], 2)).toContain("Criterion");
});

it("accepts passive Stop events once per snapshot and never stores session input", () => {
  const r = pair();
  const event = {
    hook_event_name: "Stop",
    stop_hook_active: false,
    transcript_path: "PRIVATE-EXAMPLE",
  };
  const invoke = (input: unknown = event, env = {}) =>
    JSON.parse(cli(r.root, ["hook"], 0, JSON.stringify(input), env));
  expect(invoke({ ...event, stop_hook_active: true })).toEqual({});
  expect(invoke({ ...event, hook_event_name: "PostToolUse" })).toEqual({});
  expect(invoke(event, { MISSEDCASE_ACTIVE: "1" })).toEqual({});
  r.put("src/coupon.ts", fixed.replace("<=", "<"));
  const first = invoke();
  expect(first.systemMessage).toContain("C1");
  expect(first.decision).toBeUndefined();
  expect(invoke()).toEqual({});
  expect(readFileSync(join(r.root, ".missedcase/hook.json"), "utf8")).not.toContain(
    "PRIVATE-EXAMPLE",
  );
  expect(existsSync(join(r.root, ".missedcase/hook.lock"))).toBe(false);
  expect(r.git("status", "--porcelain")).toBe("M src/coupon.ts");
});

it("doctor checks that the configured base is available locally", () => {
  const run = (root: string) => {
    const result = spawnSync(process.execPath, [resolve("dist/cli.js"), "doctor", "--json"], {
      cwd: root,
      encoding: "utf8",
    });
    return { code: result.status, body: JSON.parse(result.stdout) };
  };

  const none = repo();
  none.commit({ "index.js": "export const n=0", "missedcase.json": JSON.stringify(config) });
  const noBase = run(none.root);
  expect(noBase.code).toBe(0);
  expect(noBase.body.checks.some((c: { name: string }) => c.name === "Base")).toBe(false);

  const existing = repo();
  existing.commit({ "index.js": "export const n=0" });
  existing.commit({
    "index.js": "export const n=1",
    "missedcase.json": JSON.stringify({ ...config, base: "HEAD~1" }),
  });
  const ok = run(existing.root);
  expect(ok.code).toBe(0);
  expect(ok.body.ok).toBe(true);
  expect(ok.body.checks.find((c: { name: string }) => c.name === "Base")).toMatchObject({
    ok: true,
  });

  const missing = repo();
  missing.commit({
    "index.js": "export const n=0",
    "missedcase.json": JSON.stringify({ ...config, base: "origin/does-not-exist" }),
  });
  const bad = run(missing.root);
  expect(bad.code).not.toBe(0);
  expect(bad.body.ok).toBe(false);
  const base = bad.body.checks.find((c: { name: string }) => c.name === "Base");
  expect(base.ok).toBe(false);
  expect(base.detail).toContain("origin/does-not-exist");
  expect(base.detail).toContain("not available locally");
});

it("reports missing base and runner together without editing the checkout", () => {
  const r = repo();
  r.commit({
    "missedcase.json": JSON.stringify({
      version: 1,
      base: "origin/missing",
      suite: { runner: "vitest" },
    }),
  });
  const report = JSON.parse(cli(r.root, ["doctor", "--json"], 2));
  expect(report.checks).toEqual(
    expect.arrayContaining([
      expect.objectContaining({ name: "Base", ok: false }),
      expect.objectContaining({
        name: "Vitest",
        ok: false,
        detail: expect.stringContaining("Install Vitest 5"),
      }),
    ]),
  );
  expect(r.git("status", "--porcelain")).toBe("");
});
