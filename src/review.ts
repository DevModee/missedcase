import { existsSync, lstatSync, readFileSync } from "node:fs";
import type { Config } from "./config.js";
import { type Contract, directSchema } from "./contracts.js";
import type { Snapshot } from "./git.js";
import { assertPublicData, digest, hash, inside, readJson, readText, saveLocal } from "./safety.js";

export function brief(root: string, config: Config) {
  const spec = config.review;
  if (!spec)
    throw new Error(
      "Set review.source, review.interface and review.seen in the configuration first.",
    );
  const text = readText(root, spec.source, 65536);
  assertPublicData(text);
  const criteria: Record<string, string> = {};
  for (const line of text.split(/\r?\n/)) {
    const m = /^\s*(?:[-*]\s+)?([A-Za-z][\w.-]{0,63}):\s+(.+?)\s*$/.exec(line);
    if (!m?.[1] || !m[2]) continue;
    const [id, rule] = [m[1], m[2]];
    if (Object.hasOwn(criteria, id) && criteria[id] !== rule)
      throw new Error(
        `Conflicting ${id} criteria in ${spec.source}. Resolve the requirement before freezing cases.`,
      );
    criteria[id] = rule;
  }
  if (!Object.keys(criteria).length)
    throw new Error("No numbered criteria found. Add a line like C1: Accept the exact deadline.");
  return { source: spec.source, sourceSha256: hash(text), criteria, interface: spec.interface };
}

export function checkConflicts(cases: Contract[]) {
  const expected = new Map<string, string>();
  for (const c of cases) {
    if ("test" in c || c.expected === undefined) continue;
    for (const item of [c, c.control]) {
      const key = digest([c.module, c.export, item.args, c.observe]);
      const prev = expected.get(key);
      if (prev && prev !== digest(item.expected))
        throw new Error(
          `Conflicting expected results for ${c.id}. Resolve the case or its control before checking.`,
        );
      expected.set(key, digest(item.expected));
    }
  }
}

export function reviewPlan(root: string, config: Config, freeze = false, candidate?: Snapshot) {
  const context = config.review;
  checkConflicts(config.cases);
  if (!context)
    return {
      isolation: "unknown" as const,
      seen: [],
      source: null,
      sourceSha256: null,
      planSha256: null,
      frozen: false,
    };
  const packet = brief(root, config);
  const cases = [...config.cases, ...config.properties];
  if (cases.length === 0)
    throw new Error("Add at least one case or property for the review before freezing it.");
  for (const c of cases) {
    if (!Object.hasOwn(packet.criteria, c.id) || packet.criteria[c.id] !== c.criterion)
      throw new Error(
        `Criterion ${c.id} is missing or differs from the specification. Confirm the wording and freeze a new plan.`,
      );
  }
  const tests = config.cases
    .flatMap((c) => ("test" in c ? [c.test, c.control.test] : []))
    .map((file) => {
      if (candidate) {
        const bytes = candidate.files.get(file);
        if (!bytes)
          throw new Error(
            "A frozen test is missing in the selected revision. Restore it or select --worktree.",
          );
        return [file, hash(bytes)];
      }
      const path = inside(root, file);
      const stat = lstatSync(path, { throwIfNoEntry: false });
      if (!stat?.isFile() || stat.size > 2 * 1024 * 1024)
        throw new Error(
          "A reviewed test is missing or exceeds 2 MiB. Check the test and control files.",
        );
      return [file, hash(readFileSync(path))];
    });
  const planSha256 = digest({ packet, context, cases, tests });
  const receipt = {
    isolation: context.isolation,
    seen: context.seen,
    source: context.source,
    sourceSha256: packet.sourceSha256,
    planSha256,
    frozen: true,
  };
  const file = `reviews/${planSha256}.json`;
  if (freeze) saveLocal(root, file, { receipt, cases, tests });
  if (
    !existsSync(inside(root, `.missedcase/${file}`)) ||
    digest(readJson(root, `.missedcase/${file}`)) !== digest({ receipt, cases, tests })
  )
    throw new Error(
      "The plan is missing or changed. Review it and run missedcase review --freeze before checking.",
    );
  return receipt;
}

export function contractSignature(c: Contract): string {
  return digest([c.id, c.module, c.criterion, "test" in c ? c.assertion : directSchema.parse(c)]);
}
