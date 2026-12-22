import { spawnSync } from "node:child_process";
import { resolve } from "node:path";
import { expect, it, vi } from "vitest";
import { configSchema } from "../../src/config.js";
import { postReview, prReview } from "../../src/pr-review.js";
import { repo } from "../repository.js";

const settings = {
  version: 1,
  dependencies: "none",
  suite: { runner: "node" },
  limits: { repetitions: 2 },
  cases: [
    {
      id: "shipping",
      criterion: "Ship free on orders of 100 or more",
      module: "fee.mjs",
      export: "free",
      args: [100],
      expected: true,
      control: { args: [20], expected: false },
    },
  ],
};
function sample() {
  const r = repo();
  const prefix = "export const other=n=>n>0;\n";
  const base = r.commit({
    "missedcase.json": JSON.stringify(settings),
    "fee.mjs": `${prefix}export const free=n=>n>100;`,
    "fee.test.mjs": `import {free} from "./fee.mjs";
  import test from "node:test";
  import assert from "node:assert/strict";
  test("large order",()=>assert.equal(free(150),true));`,
  });
  const head = r.commit({ "fee.mjs": `${prefix}export const free=n=>n>=100;` });
  return { ...r, base, head };
}
it("repeats the diff and only posts a witnessed line when both tips still match", async () => {
  const r = sample();
  const cli = spawnSync(
    process.execPath,
    [resolve("dist/cli.js"), "pr-review", "--base", r.base, "--json"],
    { cwd: r.root, encoding: "utf8", windowsHide: true },
  );
  expect(cli.status, cli.stdout + cli.stderr).toBe(0);
  const draft = JSON.parse(cli.stdout);
  expect(draft.review).toMatchObject({
    event: "COMMENT",
    commit_id: r.head,
    comments: [{ path: "fee.mjs", line: 2, side: "RIGHT" }],
  });
  expect(draft.review.comments[0].body).not.toContain("orders of 100");
  expect(draft.review.comments[0].body).toMatch(/^Boundary check: changing `>=` to `>`/);
  const calls: string[] = [];
  let head = r.base,
    base = r.base;
  const send: typeof fetch = async (url, init) => {
    calls.push(`${init?.method} ${url}`);
    if (init?.method === "POST") expect(JSON.parse(String(init.body))).toEqual(draft.review);
    return Response.json({ state: "open", head: { sha: head }, base: { sha: base } });
  };
  vi.stubEnv("GITHUB_TOKEN", "fixture");
  try {
    const sendDraft = () => postReview(r.root, draft.id, "org/app", "44", send);
    await expect(sendDraft()).rejects.toThrow(/commits differ/);
    head = r.head;
    base = r.head;
    await expect(sendDraft()).rejects.toThrow(/commits differ/);
    base = r.base;
    expect(await sendDraft()).toMatchObject({ posted: 1 });
    r.put(
      `.missedcase/runs/${draft.id}/pr-review.json`,
      JSON.stringify({ ...draft, review: { ...draft.review, event: "APPROVE" } }),
    );
    await expect(sendDraft()).rejects.toThrow(/draft changed/);
    expect(calls.filter((c) => c.startsWith("POST"))).toEqual([
      "POST https://api.github.com/repos/org/app/pulls/44/reviews",
    ]);
  } finally {
    vi.unstubAllEnvs();
  }
});
it("leaves unwitnessed survivors out of comments and refuses an empty submission", async () => {
  const r = sample();
  const config = configSchema.parse({ ...settings, cases: [] });
  const preview = await prReview(r.root, config, { base: r.base });
  expect(preview.review.comments).toEqual([]);
  await expect(
    postReview(r.root, preview.id, "org/app", "4", async () => {
      throw new Error("unexpected network");
    }),
  ).rejects.toThrow(/No eligible/);
  await expect(prReview(r.root, config, {})).rejects.toThrow(/--base/);
});

it("prioritizes boundary checks over earlier non-boundary survivors on the same line", async () => {
  const r = repo();
  const cfg = {
    version: 1,
    dependencies: "none",
    suite: { runner: "node" },
    limits: { repetitions: 2 },
    cases: [
      {
        id: "tier",
        criterion: "Apply bonus when base plus offset reaches 100",
        module: "tier.mjs",
        export: "qualifies",
        args: [99],
        expected: true,
        control: { args: [50], expected: false },
      },
    ],
  };
  const base = r.commit({
    "missedcase.json": JSON.stringify(cfg),
    "tier.mjs": "export const qualifies=(n)=>n+0>100;\n",
    "tier.test.mjs": `import {qualifies} from "./tier.mjs";
  import test from "node:test";
  import assert from "node:assert/strict";
  test("clearly above",()=>assert.equal(qualifies(150),true));`,
  });
  r.commit({ "tier.mjs": "export const qualifies=(n)=>n+1>=100;\n" });
  const preview = await prReview(r.root, configSchema.parse(cfg), { base });
  expect(preview.review.comments).toHaveLength(1);
  expect(preview.review.comments[0]).toMatchObject({ path: "tier.mjs", line: 1, side: "RIGHT" });
  expect(preview.review.comments[0]?.body).toMatch(/^Boundary check: changing `>=` to `>`/);
});
