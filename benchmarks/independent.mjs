// A post-selection study. Only the fixture loader knows the Git revisions.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { isDeepStrictEqual } from "node:util";
import { Budget, limitsFor } from "../dist/budget.js";
import { configSchema } from "../dist/config.js";
import { committed } from "../dist/git.js";
import { Session } from "../dist/session.js";

// Define expectations independently of the subject's outputs and its tests.
function medianPositions() {
  const cases = [];
  for (const values of [[8, 3, 5], [6, 2, 9, 4, 1], [9, 8, 7, 6, 5, 4, 3]]) {
    const median = [...values].sort((a,b) => a-b)[Math.floor(values.length / 2)];
    for (let gap = 0; gap <= values.length; gap++) {
      const input = values.toSpliced(gap, 0, null);
      cases.push({args: [input, 0.5], expected: input.indexOf(median)});
    }
  }
  return cases;
}

function directoryIndexes() {
  const cases = [];
  for (const scheme of ["http", "https"]) for (const prefix of ["", "/store"]) {
    for (const index of ["home", "catalog"]) for (const suffix of ["", "/"]) {
      const expected = scheme + "://example.org" + prefix;
      cases.push({args: [expected + "/" + index + suffix, {removeDirectoryIndex: [index]}], expected});
    }
  }
  return cases;
}

function floorCases() {
  const cases = [];
  for (const exponent of [2, 8, 12, 13, 14, 15]) {
    for (const fraction of [0, 0.25, 0.5, 0.75]) {
      const expected = 10 ** exponent + 7;
      cases.push({args: [expected + fraction, 0], expected});
    }
  }
  return cases;
}

async function evaluate(root, snapshot, row, examples) {
  const config = configSchema.parse({version: 1, dependencies: "none"});
  const session = new Session({root, head: snapshot, base: null, worktree: false}, config, new Budget(limitsFor("standard")));
  const calls = examples.map(({args}) => ({module: row.module, export: row.export, args}));
  const runs = [];
  for (let i = 0; i < 3; i++) {
    const response = await session.observe(snapshot, calls, "independent");
    assert.equal(response.kind, "observe", "Incomplete batch for " + row.id);
    runs.push(response.values);
  }
  assert.deepEqual(runs[0], runs[1]);
  assert.deepEqual(runs[1], runs[2]);
  const failures = examples.flatMap(({args,expected}, i) =>
    isDeepStrictEqual(expected, runs[0][i]) ? [] : [{args,expected,actual:runs[0][i]}]);
  return {total: examples.length, failures: failures.length, first: failures[0] ?? null};
}

const selection = JSON.parse(readFileSync(new URL("selection.json", import.meta.url)));
for (const [id, inputs] of [["array-index",medianPositions()],["url-directory",directoryIndexes()],["round-floor",floorCases()]]) {
  const row = selection.cases.find(r => r.id === id);
  const root = resolve(".scratch/selection", row.repo.split("/")[1]);
  const results = {id};
  for (const side of ["base","head"]) {
    const snapshot = committed(root, row[side]);
    const controls = await evaluate(root, snapshot, row, row.baseline);
    const generated = await evaluate(root, snapshot, row, inputs);
    results[side] = {revision: row[side], controls, generated};
  }
  console.log(JSON.stringify(results));
}
