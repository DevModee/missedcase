// Rebuild the public observations from local runs, or audit their counts offline.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { assertPublicData, digest, hash, inside } from "../dist/safety.js";
import { fingerprint, fixtures, manifest } from "./comparators/fixture.mjs";

const root = join(import.meta.dirname, "..");
const selected = manifest();
const cases = JSON.parse(readFileSync(join(import.meta.dirname, "selection.json"))).cases.length;
const path = (file) => inside(root, file);
const read = (file) => JSON.parse(readFileSync(path(file)));
const sum = (list, fn) => list.reduce((acc, row) => acc + Number(fn(row)), 0);
const counts = (list) =>
  Object.fromEntries([...new Set(list)].map((k) => [k, list.filter((x) => x === k).length]));
function median(list) {
  const values = list.toSorted((a, b) => a - b);
  const mid = Math.floor(values.length / 2);
  return values.length % 2 ? values[mid] : (values[mid - 1] + values[mid]) / 2;
}
function validate(data) {
  assert.equal(data.selectionSha256, fingerprint);
  assert.deepEqual(
    data.rows.map((r) => r.id),
    selected.map((r) => r.id),
  );
  assertPublicData(data);
}

function comparators(raw) {
  const { versions, modelCalls, rows, generatorSha256 } = raw;
  assert.equal(modelCalls, 0);
  const sha = (file) =>
    hash(readFileSync(path("benchmarks/comparators/" + file), "utf8").replaceAll("\r\n", "\n"));
  assert.equal(versions.lockSha256, sha("package-lock.json"));
  for (const [file, expected] of Object.entries(generatorSha256)) assert.equal(sha(file), expected);
  return {
    versions,
    modelCalls,
    generatorSha256,
    rows: rows.map((row, i) => {
      const { id, before, after, probes, testdelta, stryker, setupMs, extractionMs, durationMs } =
        row;
      const target = selected[i];
      assert.equal(before.revision, target.base);
      assert.equal(after.revision, target.head);
      for (const [name, content] of Object.entries(fixtures(target)))
        assert.equal(row.testSha256[name], hash(content));
      const checks = {};
      for (const side of ["before", "after"]) {
        const p = probes[side];
        for (const kind of ["control", "baseline"]) {
          const attempts = p[kind + "Attempts"];
          assert.equal(attempts.length, 3);
          if (p[kind] === "passed")
            assert(
              attempts.every(
                (a) => a.status === "passed" && a.tests.every((t) => t.status === "passed"),
              ),
            );
        }
        checks[side] = { control: p.control, baseline: p.baseline };
      }
      assert.equal(testdelta.attempts.length, 3);
      if (["verified-fix", "passed-both"].includes(testdelta.evidence)) {
        for (const { before, after } of testdelta.attempts) {
          const failed = testdelta.evidence === "verified-fix";
          assert.equal(before.code, Number(failed));
          assert.equal(after.code, 0);
          for (const side of [before, after]) {
            assert.equal(side.tests.length, 1);
            assert.equal(side.tests[0].name, "regression");
            assert.equal(side.tests[0].status, failed && side === before ? "assertion" : "passed");
          }
        }
      }
      const attempts = testdelta.attempts.map((a) => ({
        verdict: a.verdict,
        before: a.before.tests[0],
        after: a.after.tests[0],
        durationMs: a.durationMs,
        driverPeakKiB: a.driverPeakKiB,
      }));
      assert.equal(stryker.summary.unmatched, 0, "Review one-sided mutations before reporting totals.");
      const variants = stryker.pairs.map(({ patchedSha256, baseline, augmented, file }) => {
        assert.equal(file, target.module);
        const evidence = (x) => (x.status === "Survived" ? "passed" : x.evidence);
        for (const x of [baseline, augmented])
          if (x.evidence === "assertion") {
            assert.equal(x.status, "Killed");
            assert(x.failing.length > 0);
          }
        return {
          patchedSha256,
          baseline: evidence(baseline),
          augmented: evidence(augmented),
          raw: [baseline.status, augmented.status],
          regression: augmented.failing.includes("regression"),
        };
      });
      return {
        id,
        source: [before.sourceSha256, after.sourceSha256],
        tests: [before.testSha256, after.testSha256],
        checks,
        setupMs,
        extractionMs,
        durationMs,
        testdelta: { verdict: testdelta.verdict, evidence: testdelta.evidence, attempts },
        stryker: {
          eligible: stryker.eligible,
          baseline: stryker.baseline,
          augmented: stryker.augmented,
          variants,
        },
      };
    }),
  };
}

function missedcase(raw, dir) {
  const { environment, limits, seed, wallMs, rows, inputs } = raw;
  const repeat = dir === "bench-repeat";
  assert.equal(raw.mode, repeat ? "--repeat" : "--all");
  assert.equal(raw.concurrency, repeat ? 2 : 4);
  assert.equal(limits.processTimeoutMs, repeat ? 20000 : 3000);
  assert.equal(seed, 42);
  assert.equal(limits.repetitions, 3);
  return {
    environment,
    concurrency: raw.concurrency,
    limits,
    seed,
    wallMs,
    inputs,
    rows: rows.map((row, i) => {
      const { id, base, head, parent, dna } = row;
      const target = selected[i];
      assert.equal(base.revision, target.base);
      assert.equal(head.revision, target.head);
      assert.equal(row.control, i >= cases);
      const expectedSuite = target.baseline.map(({ args, expected }, index) => ({
        id: `parent-${index + 1}`, module: target.module, export: target.export, args, expected,
      }));
      // Reconstruct edits independently from the pinned Git blob, without a checkout.
      const cwd = path(".scratch/selection/" + target.repo.split("/")[1]);
      const source = execFileSync("git", ["cat-file", "blob", target.head + ":" + target.module], {
        cwd,
        encoding: "utf8",
        windowsHide: true,
        env: {
          ...process.env,
          GIT_NO_LAZY_FETCH: "1",
          GIT_NO_REPLACE_OBJECTS: "1",
          GIT_ALLOW_PROTOCOL: "file",
        },
      });
      assert.equal(hash(source), head.moduleSha256);
      function observation(run, name) {
        const file = path(`.scratch/${dir}/evidence/${id}/${name}.json`);
        const bytes = readFileSync(file);
        assert.equal(hash(bytes), run.reportSha256);
        const report = JSON.parse(bytes);
        const { budget, criterion, baseline, variants, unexecuted } = run;
        assert.deepEqual(report.budget, budget);
        assert.equal(budget.modelCalls, 0);
        assert.equal(budget.tokens, 0);
        assert.deepEqual(report.baseline, baseline);
        assert.equal(baseline.testSha256, digest(expectedSuite));
        assert.equal(report.id, run.id);
        assert.equal(report.exitCode, run.exitCode);
        assert.equal(report.environment.git.base.revision, target.base);
        assert.equal(
          report.environment.git.head.revision,
          name === "parent" ? target.base : target.head,
        );
        assert.equal(report.settings.seed, seed);
        if (baseline.status === "passed") {
          assert.equal(baseline.outcomes.length, 3);
          assert(baseline.outcomes.every((o) => o.passed === 3 && o.skipped === 0));
        }
        const { processes, controllerPeakKiB, workerPeakKiB, partial } = budget;
        const cost = {
          wallMs: run.wallMs, processes, controllerPeakKiB, workerPeakKiB, partial,
          pending: budget.pending,
          timedOut: report.attempts.filter((t) => t.status === "timeout").map((t) => t.phase),
        };
        const result = { run: run.id, exitCode: run.exitCode, baseline: baseline.status, cost };
        if (name === "parent") return result;
        assert.deepEqual(report.cases, [criterion]);
        assert.deepEqual(criterion.input, target.args);
        assert.deepEqual(criterion.expected, target.expected);
        assert.equal(criterion.criterion, target.requirement);
        assert.equal(criterion.assertion, id);
        assert.deepEqual(budget.limits, limits);
        if (["verified-fix", "passed-both"].includes(criterion.verdict)) {
          for (const side of ["before", "after"]) {
            const tests = criterion[side],
              control = criterion.controls[side];
            assert.equal(control.length, 3);
            assert(control.every((t) => t.status === "passed"));
            for (const t of control) assert.deepEqual(t.actual, target.control.expected);
            assert.equal(tests.length, 3);
            const failed = side === "before" && criterion.verdict === "verified-fix";
            for (const t of tests) {
              assert.equal(t.status, failed ? "failed" : "passed");
              assert.equal(t.failure, failed ? id : null);
              assert.deepEqual(t.actual, tests[0].actual);
              if (failed) assert.notDeepEqual(t.actual, target.expected);
              else assert.deepEqual(t.actual, target.expected);
            }
          }
        }
        const status = (tests) => tests.map((t) => t.status);
        const observations = (tests) =>
          tests.map((t) => (t.actual === undefined ? t.status : digest(t.actual)));
        const checked = variants.map(({ id, patchedSha256, status, detectedBy, origin }, index) => {
          const m = report.mutation.results[index];
          const { start, end, from, to } = m.candidate;
          assert.equal(m.candidate.file, target.module);
          assert.equal(source.slice(start, end), from);
          assert.equal(hash(source.slice(0, start) + to + source.slice(end)), patchedSha256);
          assert.equal(m.candidate.id, id);
          assert.equal(m.status, status);
          assert.equal(m.detectedBy, detectedBy);
          if (["detected", "survived"].includes(status)) {
            assert.equal(m.outcomes.length, limits.repetitions);
            for (const attempt of m.outcomes) {
              assert.equal(attempt.discovery, baseline.outcomes[0].discovery);
              assert.equal(attempt.status, status === "detected" ? "failed" : "passed");
              assert.deepEqual(attempt.failedTests, m.outcomes[0].failedTests);
            }
          }
          if (detectedBy) {
            assert.equal(detectedBy, target.id);
            assert.equal(status, "survived");
            assert.deepEqual(m.witness.args, target.args);
            assert.deepEqual(m.witness.original, target.expected);
            assert.notDeepEqual(m.witness.mutated, target.expected);
            const repeats = report.attempts.filter((t) => t.phase === `${id}/${detectedBy}`);
            assert.equal(repeats.length, limits.repetitions);
            assert(repeats.every((t) => t.status === "observed"));
          }
          return {
            patchedSha256, status, added: !!detectedBy, origin,
            ...(m.witness ? { mutatedSha256: digest(m.witness.mutated) } : {}),
            ...(!["detected", "survived"].includes(status) ? { reason: m.reason } : {}),
          };
        });
        if (run.summary) {
          assert.equal(checked.length + unexecuted, run.candidates);
          assert.equal(
            sum(checked, (x) => x.added),
            run.summary.additional,
          );
          assert.equal(
            sum(checked, (x) => x.status === "detected"),
            run.summary.detected,
          );
        }
        return {
          ...result,
          verdict: criterion.verdict,
          reason: criterion.reason,
          controls: [status(criterion.controls.before), status(criterion.controls.after)],
          before: observations(criterion.before),
          after: observations(criterion.after),
          unexecuted,
          variants: checked,
        };
      }
      function arm(name) {
        const { check, replay } = row[name];
        const first = observation(check, name);
        const second = observation(replay, name + ".replay");
        assert.equal(replay.matched, check.id === replay.id && check.exitCode === replay.exitCode);
        if (replay.matched) assert.deepEqual({ ...first, cost: second.cost }, second);
        return {
          ...first,
          replay: {
            matched: replay.matched,
            run: second.run,
            exitCode: second.exitCode,
            cost: second.cost,
            ...(replay.matched ? {} : { observation: second }),
          },
        };
      }
      return {
        id,
        source: [base.moduleSha256, head.moduleSha256],
        tests: [base.testSha256, head.testSha256],
        dna,
        parent: observation(parent, "parent"),
        generic: arm("generic"),
        history: arm("history"),
      };
    }),
  };
}

function projectRun(dir, project) {
  const raw = read(`.scratch/${dir}/results.json`);
  validate(raw);
  const data = { schemaVersion: 1, selectionSha256: fingerprint, ...project(raw, dir) };
  validate(data);
  return data;
}
function collect(label, dir, project) {
  const data = projectRun(dir, project);
  mkdirSync(path("benchmarks/results"), { recursive: true });
  const file = path(`benchmarks/results/${label}.json`);
  if (existsSync(file)) {
    assert.deepEqual(read(`benchmarks/results/${label}.json`), data,
      "The published snapshot differs. Use --local to audit a new run independently.");
    console.log(`Verified ${data.rows.length} published ${label} rows against local evidence.`);
    return;
  }
  writeFileSync(file, JSON.stringify(data, null, 2) + "\n", { flag: "wx" });
}

function effect(pair) {
  if ([pair.baseline, pair.augmented].includes("inconclusive")) return "inconclusive";
  if (pair.baseline === "assertion") return pair.augmented === "passed" ? "lost" : "detected";
  if (pair.augmented === "assertion") return pair.regression ? "added" : "unattributed";
  return "survived";
}
const outcome = (v) => (v.added ? "added" : v.status);

function audit(compare, mc) {
  validate(compare);
  validate(mc);
  const all = mc.rows;
  const shared = [];
  for (const [i, r] of all.entries()) {
    const c = compare.rows[i];
    assert.deepEqual(r.source, c.source);
    assert.deepEqual(r.tests, c.tests);
    const variants = c.stryker.variants;
    const lookup = new Map(variants.map((v) => [v.patchedSha256, v]));
    assert.equal(lookup.size, variants.length);
    const arm = r.generic;
    assert.equal(new Set(arm.variants.map((v) => v.patchedSha256)).size, arm.variants.length);
    for (const v of arm.variants) {
      const other = lookup.get(v.patchedSha256);
      if (c.stryker.eligible && other)
        shared.push({
          id: r.id,
          sha: v.patchedSha256,
          missedcase: outcome(v),
          stryker: effect(other),
        });
    }
    if (arm.verdict === "verified-fix" && c.testdelta.evidence === "verified-fix") {
      assert.deepEqual(
        arm.before,
        c.testdelta.attempts.map((a) => a.before.actualSha256),
      );
    }
  }
  const eligible = compare.rows.filter((r) => r.stryker.eligible);
  const mutations = eligible.flatMap((r) => r.stryker.variants);
  const output = {};
  for (const name of ["generic", "history"]) {
    const arms = all.map((r) => r[name]);
    output[name] = {
      fixes: counts(arms.slice(0, cases).map((a) => a.verdict)),
      controls: counts(arms.slice(cases).map((a) => a.verdict)),
      mutations: counts(arms.flatMap((a) => a.variants.map(outcome))),
      candidates: sum(arms, (a) => a.variants.length + a.unexecuted),
      executable: sum(
        arms,
        (a) => a.variants.filter((v) => ["detected", "survived"].includes(v.status)).length,
      ),
      unexecuted: sum(arms, (a) => a.unexecuted),
      matched: sum(arms, (a) => a.replay.matched),
      partial: sum(arms, (a) => a.cost.partial),
      incomplete: sum(arms, (a) => a.exitCode === 2),
      medianMs: median(arms.map((a) => a.cost.wallMs)),
      peakKiB: Math.max(...arms.map((a) => a.cost.controllerPeakKiB)),
      workerKiB: Math.max(...arms.map((a) => a.cost.workerPeakKiB)),
    };
  }
  return {
    ...output,
    parentBaselines: counts(all.map((r) => r.parent.baseline)),
    candidateBaselines: counts(all.map((r) => r.generic.baseline)),
    withEligible: sum(all, (r) => r.dna.eligible > 0),
    withOrigins: sum(all, (r) => r.history.variants.some((v) => v.origin)),
    testdelta: counts(compare.rows.map((r) => r.testdelta.verdict)),
    evidence: counts(compare.rows.map((r) => r.testdelta.evidence)),
    testdeltaMedianMs: median(
      compare.rows.map((r) => sum(r.testdelta.attempts, (a) => a.durationMs)),
    ),
    testdeltaPeakKiB: Math.max(
      ...compare.rows.flatMap((r) => r.testdelta.attempts.map((a) => a.driverPeakKiB)),
    ),
    stryker: counts(mutations.map(effect)),
    strykerBaseline: counts(mutations.map((v) => v.raw[0])),
    strykerAugmented: counts(mutations.map((v) => v.raw[1])),
    strykerMedianMs: median(
      eligible.map((r) => r.stryker.baseline.durationMs + r.stryker.augmented.durationMs),
    ),
    strykerPeakKiB: Math.max(
      ...eligible.flatMap((r) => [
        r.stryker.baseline.driverPeakKiB,
        r.stryker.augmented.driverPeakKiB,
      ]),
    ),
    shared: counts(shared.map((v) => v.missedcase + "/" + v.stryker)),
    disagreements: shared.filter((v) => v.missedcase !== v.stryker),
  };
}

switch (process.argv[2]) {
  case "--repeat":
    collect("repeat", "bench-repeat", missedcase);
    break;
  case "--repeat-local":
    console.log(JSON.stringify(audit(read("benchmarks/results/comparators.json"),
      projectRun("bench-repeat", missedcase)), null, 2));
    break;
  case "--repeat-totals":
    console.log(JSON.stringify(audit(read("benchmarks/results/comparators.json"),
      read("benchmarks/results/repeat.json")), null, 2));
    break;
  case "--comparators":
    collect("comparators", "comparators", comparators);
    break;
  case "--missedcase":
    collect("missedcase", "bench", missedcase);
    break;
  case "--local":
    console.log(
      JSON.stringify(
        audit(projectRun("comparators", comparators), projectRun("bench", missedcase)),
        null,
        2,
      ),
    );
    break;
  case undefined:
    console.log(
      JSON.stringify(
        audit(
          read("benchmarks/results/comparators.json"),
          read("benchmarks/results/missedcase.json"),
        ),
        null,
        2,
      ),
    );
    break;
  default:
    throw new Error("Run without options for published totals or use --local for new runs.");
}
