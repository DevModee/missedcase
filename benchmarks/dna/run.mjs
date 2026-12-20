import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { configSchema } from "../../dist/config.js";
import { check } from "../../dist/engine.js";
import { commonBase, git, parents } from "../../dist/git.js";
import { learn } from "../../dist/history.js";
import { replay } from "../../dist/replay.js";
import { persist, version } from "../../dist/report.js";
import { assertPublicData, digest, readJson } from "../../dist/safety.js";

assert.equal(process.versions.node, "26.15.1");
assert(process.allowedNodeEnvironmentFlags.has("--allow-net"));
const pair = readJson(import.meta.dirname, "pair.json");
const pairSha256 = digest(pair);
assert.equal(pairSha256, "1a7386e5a48dbe2ab7536b54f6724bf13d9013204eeb56ff5d5166c1913994d4");
const { prior, target } = pair;
function configFor(entry, maxMutants) {
  const { module, export: name } = entry.case;
  return configSchema.parse({
    version: 1,
    dependencies: "none",
    seed: pair.seed,
    include: [module],
    cases: [entry.case],
    limits: { ...pair.limits, maxMutants },
    suite: entry.baseline && {
      runner: "probe",
      tests: entry.baseline.map((probe, i) => ({
        id: `parent-${i}`, module, export: name, ...probe,
      })),
    },
  });
}

async function measure(repo, cap, strategy, proof) {
  const config = configFor(target, cap);
  const report = await check(repo, config, {
    head: target.head, base: target.base, strategy, diff: true,
  });
  persist(repo, report, config);
  let replayMatched = true;
  try {
    await replay(repo, config, report.id);
  } catch (error) {
    const result = readJson(repo, `.missedcase/runs/${report.id}/replay.json`);
    if (result.matched !== false) throw error;
    replayMatched = false;
  }
  const { candidates, results, unexecuted, summary } = report.mutation;
  const { durationMs, controllerPeakKiB, workerPeakKiB, processes, pending } = report.budget;
  const variants = results.map(({ candidate, origin, status, detectedBy }) => {
    const { id, line, from, to } = candidate;
    if (origin) {
      assert.equal(strategy, "history");
      assert.equal(origin.id, proof.id);
    }
    return { id, line, from, to, status, detectedBy, origin: origin?.id ?? null };
  });
  return {
    cap, strategy, id: report.id, exitCode: report.exitCode,
    verdict: report.cases[0].verdict, baseline: report.baseline.status,
    candidates, unexecuted, summary, variants, replayMatched,
    durationMs, controllerPeakKiB, workerPeakKiB, processes, pending,
  };
}

const scratch = resolve(import.meta.dirname, "../../.scratch");
mkdirSync(scratch, { recursive: true });
const source = join(scratch, "dna-research", "TypeScript");
const work = mkdtempSync(join(scratch, "dna-pilot-"));
try {
  const repo = join(work, "repo");
  const empty = join(work, "empty");
  mkdirSync(empty);
  process.env.GIT_ALLOW_PROTOCOL = "file";
  git(work, ["clone", "--quiet", "--local", "--no-checkout", "--no-hardlinks",
    `--template=${empty}`, "--", source, repo]);
  git(repo, ["update-ref", "--no-deref", "HEAD", target.head]);
  for (const entry of [prior, target]) assert.deepEqual(parents(repo, entry.head), [entry.base]);
  assert.equal(commonBase(repo, target.base, prior.head), prior.head);
  const proof = await learn(repo, configFor(prior, 0), prior.head, prior.case.id);
  const record = readJson(repo, `.missedcase/dna/${proof.id}.json`);
  const { before, after } = record.verification;
  const training = { ...proof, before: before.map(r => r.actual), after: after.map(r => r.actual),
    inverse: record.inverseOutputs };
  console.log(proof.id, proof.verification);
  const arms = [];
  for (const [i, cap] of pair.budgets.entries()) {
    for (const strategy of i % 2 ? ["history", "generic"] : ["generic", "history"]) {
      const arm = await measure(repo, cap, strategy, proof);
      arms.push(arm);
      console.log(cap, strategy, arm.id, arm.verdict, arm.baseline, arm.replayMatched);
    }
  }
  const result = { version, node: process.version, platform: process.platform, arch: process.arch,
    pairSha256, training, arms };
  assertPublicData(result);
  writeFileSync(join(scratch, "dna-results.json"), JSON.stringify(result, null, 2) + "\n", { flag: "wx" });
} finally {
  rmSync(work, { recursive: true, force: true, maxRetries: 4 });
}
