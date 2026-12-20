import { readdirSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { z } from "zod";
import { agrees, type Direct, type Json } from "../contracts.js";
import type { Overlay } from "../isolation.js";
import { inside, readJson } from "../safety.js";
import type { Session } from "../session.js";
import type { Candidate } from "./operators.js";

const range = z.object({ startOffset: z.int(), endOffset: z.int(), count: z.int() });
const script = z.object({
  url: z.string(),
  functions: z.array(z.object({ ranges: z.array(range) })),
});

function covered(cwd: string, dir: string, c: Candidate, length: number) {
  try {
    const target = pathToFileURL(join(cwd, c.file)).href;
    const actual = inside(cwd, ".missedcase-runtime/coverage");
    if (actual !== dir) return false;
    for (const name of readdirSync(actual).slice(0, 32)) {
      if (!name.endsWith(".json")) continue;
      const chunk = readJson(actual, name, 16 * 1024 * 1024);
      const entries = z.object({ result: z.array(z.unknown()) }).parse(chunk);
      for (const raw of entries.result) {
        if (!raw || typeof raw !== "object" || !("url" in raw) || raw.url !== target) continue;
        const record = script.parse(raw);
        const all = record.functions.flatMap((f) => f.ranges);
        // Node's strip-only TypeScript loader preserves character offsets and appends a source URL.
        const end = /\.[cm]?ts$/.test(c.file)
          ? length + `\n\n//# sourceURL=${target}`.length
          : length;
        if (!all.some((r) => r.startOffset === 0 && r.endOffset === end)) continue;
        const innermost = all
          .filter((r) => r.startOffset <= c.start && r.endOffset > c.start)
          .sort((a, b) => a.endOffset - a.startOffset - (b.endOffset - b.startOffset))[0];
        if (innermost && innermost.count > 0) return true;
      }
    }
  } catch {
    /* Coverage is optional and never changes a mutation verdict. */
  }
  return false;
}

export const ghostSchema = z.strictObject({
  test: z.string(),
  coverage: z.literal("single-test-v8-range"),
  criterion: z.string(),
  args: z.array(z.json()),
  expected: z.json(),
  mutated: z.json(),
  suggestion: z.string(),
});
export type Ghost = z.infer<typeof ghostSchema>;

/** A focused test exercises the mutated range yet misses an independently observed output change. */
export async function ghost(
  s: Session,
  c: Candidate,
  files: string[],
  overlay: Overlay,
  contract: Direct,
  changed: Json,
): Promise<Ghost | null> {
  const suite = s.config.suite;
  if (
    !suite ||
    suite.runner === "vitest" ||
    suite.runner === "jest" ||
    contract.expected === undefined ||
    contract.ignoreFields.length
  )
    return null;
  const tests =
    suite.runner === "probe"
      ? suite.tests
          .filter((t) => t.module === c.file && t.export === contract.export)
          .map((t) => t.id)
      : files;
  for (const test of tests.slice(0, 3)) {
    if (
      s.budget.limits.maxProcesses - s.budget.processes - s.budget.replayReservations.processes <
      2
    )
      return null;
    let both = true;
    for (const variant of [new Map(), overlay]) {
      let hit = false;
      const source = variant.get(c.file) ?? s.pair.head.files.get(c.file);
      const inspect = (cwd: string, dir: string) => {
        hit = covered(cwd, dir, c, source.toString().length);
      };
      const phase = `${c.id}/coverage/${test}`;
      if (suite.runner !== "probe") {
        const result = await s.suite(
          s.pair.head,
          "node",
          [test],
          phase,
          variant,
          undefined,
          inspect,
        );
        both = hit && result.status === "passed" && result.total === 1;
      } else {
        const check = suite.tests.find((x) => x.id === test);
        if (!check) return null;
        const reply = await s.observe(
          s.pair.head,
          [{ module: check.module, export: check.export, args: check.args }],
          phase,
          variant,
          inspect,
        );
        both =
          hit &&
          reply.kind === "observe" &&
          reply.values[0] !== undefined &&
          agrees(reply.values[0], check.expected);
      }
      if (!both) break;
    }
    if (both)
      return {
        test,
        coverage: "single-test-v8-range",
        criterion: contract.id,
        args: contract.args,
        expected: contract.expected,
        mutated: changed,
        suggestion: `Add an exact assertion for ${contract.export} with the recorded arguments and expected output from ${contract.id}. Keep the existing test.`,
      };
  }
  return null;
}
