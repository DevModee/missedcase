import { expect, it } from "vitest";
import { configSchema } from "../../src/config.js";
import { quality, qualityText } from "../../src/quality.js";
import { repo } from "../repository.js";

it("maps a survivor, a brittle assertion and exports without explicit checks to the same snapshot", async () => {
  const r = repo();
  const base = r.commit({ "unchanged.mjs": "export const fee=()=>0;" });
  const head = r.commit({
    "ship.mjs":
      "export function fee(paid){if(paid){return 0;}else{return 5;}}\nexport const free=n=>n>=100;",
    "ship.test.mjs": `import {fee} from "./ship.mjs"; import assert from "node:assert/strict";import test from "node:test";test("shape",()=>assert.ok(fee.toString().includes("else")))`,
  });
  const config = configSchema.parse({
    version: 1,
    dependencies: "none",
    suite: { runner: "node" },
    limits: { repetitions: 2 },
    cases: [
      {
        id: "fee",
        criterion: "Paid orders ship free",
        module: "ship.mjs",
        export: "fee",
        args: [true],
        expected: 0,
        control: { args: [false], expected: 5 },
      },
    ],
  });
  const result = await quality(r.root, config, { base, diff: true });
  expect(result.files).toMatchObject([
    {
      file: "ship.mjs",
      withoutExplicitCheck: ["free"],
      survivors: [{ line: 2, witnessed: false }],
    },
  ]);
  expect(result.files[0]?.edits).toContainEqual(
    expect.objectContaining({ testFile: "ship.test.mjs", status: "review" }),
  );
  expect(result.mocks.head).toBe(head);
  expect(qualityText(result)).toContain("No explicit case or property for free");
  expect(r.git("status", "--porcelain")).toBe("");
});
it("keeps missing execution distinct from zero survivors and surfaces mocked assertions", async () => {
  const r = repo();
  r.commit({
    "fee.mjs": "export const fee=()=>5;",
    "mock.test.ts": `import {vi,expect} from "vitest";import {fee} from "./fee.mjs";vi.mock("./fee.mjs",()=>({fee:vi.fn().mockReturnValue(5)}));expect(fee()).toBe(5);`,
  });
  const result = await quality(
    r.root,
    configSchema.parse({
      version: 1,
      dependencies: "none",
      suite: { runner: "node", files: ["**/*.test.ts"] },
    }),
  );
  expect(result.files[0]).toMatchObject({ mutations: "unavailable" });
  expect(result.mocks.findings).toHaveLength(1);
  expect(result.exitCode).toBe(2);
});
