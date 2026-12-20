import { Budget } from "./budget.js";
import type { Config } from "./config.js";
import type { Direct } from "./contracts.js";
import { commonBase, revision, snapshots } from "./git.js";
import { environment, readReport } from "./report.js";
import { digest } from "./safety.js";
import { Session } from "./session.js";
import { verifyCase } from "./verify.js";

function literal(value: unknown) {
  const json = JSON.stringify(value);
  // A literal "__proto__" key has different semantics in JS and JSON.
  return json.includes('"__proto__"') ? `JSON.parse(${JSON.stringify(json)})` : json;
}

function render(c: Direct, title: string) {
  const path = c.module.split("/").map(encodeURIComponent).join("/");
  return `import assert from "node:assert/strict";
import test from "node:test";
import { ${c.export} as subject } from ${JSON.stringify(`./${path}`)};

test(${literal(title)}, async () => {
  const actual = await subject(${c.args.map(literal).join(", ")});
  assert.deepStrictEqual(actual, ${literal(c.expected)});
});
`;
}

/** Only the current local config supplies executable test inputs. Never write to the checkout. */
export async function generate(root: string, config: Config, id: string, caseId?: string) {
  const saved = readReport(root, id);
  if (digest(config) !== saved.environment.configSha256)
    throw new Error("Configuration changed. Restore the matching config or run a new check.");
  const eligible = config.cases.filter(
    (c): c is Direct =>
      "args" in c &&
      !("observe" in c && c.observe) &&
      c.intent === "verify" &&
      c.expected !== undefined &&
      !c.reference &&
      !c.ignoreFields.length &&
      (caseId === undefined || caseId === c.id) &&
      saved.cases.some((r) => r.id === c.id && r.verdict === "verified-fix"),
  );
  const c = eligible[0];
  if (!c || config.clock)
    throw new Error(
      "Choose a verified export fix with explicit expected output, no ignored fields and no fixed clock.",
    );
  if (eligible.length !== 1)
    throw new Error("Multiple verified fixes. Select one using --case ID.");

  const { head, base, worktree } = saved.environment.git;
  const current = revision(root, "HEAD");
  if (
    !base ||
    (worktree && head.revision !== current) ||
    commonBase(root, current, head.revision) !== head.revision
  )
    throw new Error("Restore the trusted Git history for this run before generating a test.");
  const pair = snapshots(root, {
    head: worktree ? undefined : head.revision,
    base: base.revision,
    worktree,
  });
  if (!pair.base || digest(environment(pair, config)) !== digest(saved.environment))
    throw new Error("Run inputs changed. Restore the recorded files and runtime or check again.");

  const { limits, seed } = saved.settings;
  const session = new Session(pair, { ...config, seed }, new Budget(limits));
  const file = `missedcase-${c.id}.test.mjs`;
  const title = `${c.id} ${c.criterion}`;
  const source = render(c, title);
  if (pair.head.files.has(file) || pair.base.files.has(file))
    throw new Error("Generated test path already exists in a snapshot. Choose another case ID.");
  const observed = await verifyCase(session, c);
  if (observed.verdict !== "verified-fix")
    throw new Error(
      "The fix did not reproduce. Run check again and inspect the control and budget.",
    );
  const overlay = new Map([[file, source]]);
  for (const [snapshot, status] of [
    [pair.base, "failed"],
    [pair.head, "passed"],
  ] as const) {
    for (let i = 0; i < limits.repetitions; i++) {
      const outcome = await session.suite(snapshot, "node", [file], "generate", overlay, title);
      if (outcome.status !== status || outcome.total !== 1)
        throw new Error(
          `Generated test expected ${status}. ${outcome.reason} Review the export and limits.`,
        );
    }
  }
  return {
    file,
    source,
    caseId: c.id,
    before: pair.base.tree,
    after: pair.head.tree,
    repetitions: limits.repetitions,
  };
}
