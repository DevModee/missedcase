import { existsSync, mkdirSync, readFileSync, realpathSync, symlinkSync } from "node:fs";
import { join } from "node:path";
import { expect, it, vi } from "vitest";
import { Budget, limitsFor } from "../../src/budget.js";
import { committed, revision, snapshots } from "../../src/git.js";
import { runNode, withCopy } from "../../src/isolation.js";
import { repo } from "../repository.js";

it("uses the physical temp directory for worker permissions and discovery", async () => {
  const r = repo();
  const revision = r.commit({ "a.js": "export const a = 1" });
  const physical = join(r.root, "physical");
  const alias = join(r.root, "alias");
  mkdirSync(physical);
  symlinkSync(physical, alias, "junction");
  vi.stubEnv(process.platform === "win32" ? "TEMP" : "TMPDIR", alias);
  try {
    await withCopy(r.root, committed(r.root, revision), new Map(), "none", async (cwd) => {
      expect(cwd).toBe(realpathSync.native(cwd));
      expect(cwd.startsWith(realpathSync.native(physical))).toBe(true);
    });
  } finally {
    vi.unstubAllEnvs();
  }
});

it("uses the common ancestor and snapshots uncommitted content only on request", () => {
  const r = repo();
  const initial = r.commit({ "src/a b.ts": "export const n=0" });
  r.git("switch", "-qc", "side");
  r.commit({ "src/a b.ts": "export const n=1" });
  r.git("switch", "-q", "main");
  const head = r.commit({ "main.ts": "export const n=2" });
  r.put("main.ts", "edited");
  r.put("another.ts", "new");
  r.put(".env.test", "excluded");
  const state = r.git("status", "--porcelain");
  const pair = snapshots(r.root, { base: "side", worktree: false });
  expect(pair.base?.revision).toBe(initial);
  expect(pair.head.files.get("main.ts")?.toString()).toContain("n=2");
  const work = snapshots(r.root, { worktree: true });
  expect(work.base?.revision).toBe(head);
  expect(work.head.tree).not.toEqual(pair.head.tree);
  expect(work.head.files.get("main.ts")?.toString()).toBe("edited");
  expect(work.head.files.has("another.ts")).toBe(true);
  expect(work.head.files.has(".env.test")).toBe(false);
  expect(r.git("status", "--porcelain")).toBe(state);
  expect(() => revision(r.root, "--help")).toThrow(/revision/);
});

it("never edits or cleans originals, including when the test fails", async () => {
  const r = repo();
  const commit = r.commit({ "a.js": "original" });
  r.put("node_modules/marker", "keep");
  let copy = "";
  await expect(
    withCopy(
      r.root,
      committed(r.root, commit),
      new Map([["a.js", "changed"]]),
      "local",
      async (cwd) => {
        copy = cwd;
        expect(readFileSync(join(cwd, "a.js"), "utf8")).toBe("changed");
        expect(existsSync(join(cwd, ".git"))).toBe(false);
        expect(readFileSync(join(cwd, "node_modules/marker"), "utf8")).toBe("keep");
        throw new Error("control");
      },
    ),
  ).rejects.toThrow("control");
  expect(existsSync(copy)).toBe(false);
  expect(readFileSync(join(r.root, "a.js"), "utf8")).toBe("original");
  expect(readFileSync(join(r.root, "node_modules/marker"), "utf8")).toBe("keep");
});

it("filters inherited environment, repeats seeds, stops a loop and accounts for launches", async () => {
  const r = repo();
  const commit = r.commit({ "a.js": "original" });
  const budget = new Budget(limitsFor("quick", { maxProcesses: 3, processTimeoutMs: 750 }));
  await withCopy(r.root, committed(r.root, commit), new Map(), "none", async (cwd) => {
    process.env.MISSEDCASE_SHOULD_DROP = "value";
    const code =
      "console.log([process.env.MISSEDCASE_SHOULD_DROP || 'filtered',process.env.TZ,Math.random()].join(' '))";
    const run = () => runNode(cwd, ["-e", code], budget, 42);
    try {
      const a = await run();
      expect(a.code).toBe(0);
      expect(a.stdout).toMatch(/^filtered UTC /);
      expect((await run()).stdout).toBe(a.stdout);
      expect((await runNode(cwd, ["-e", "for(;;){}"], budget, 42)).timedOut).toBe(true);
      expect((await run()).code).toBeNull();
      expect(budget.summary()).toMatchObject({ processes: 3, partial: true });
    } finally {
      delete process.env.MISSEDCASE_SHOULD_DROP;
    }
  });
});
