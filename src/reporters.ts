import { styleText } from "node:util";
import { type Report, reportFile } from "./report.js";
import { saveText } from "./safety.js";

function percent(x: number | null) {
  return x === null ? "no data" : `${Number(x.toFixed(1))}%`;
}
function short(x: unknown) {
  const text = JSON.stringify(x) ?? "";
  return text.length > 120 ? `${text.slice(0, 117)}...` : text;
}
function clean(text: string) {
  return text.replace(/[\p{Cc}\p{Cf}]/gu, " ");
}
function html(text: string) {
  return clean(text)
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}
export function terminal(r: Report, verbose = false, color = false) {
  const { head, base, worktree } = r.environment.git;
  const tone = r.exitCode === 1 ? "red" : r.exitCode === 2 ? "yellow" : "green";
  const status = color ? styleText(tone, r.status) : r.status;
  const lines = [
    `MissedCase  ${status}  ${r.id}`,
    `${base?.revision.slice(0, 8) ?? "no base"} -> ${head.revision.slice(0, 8)}${worktree ? " + working files" : ""}  ·  ${r.settings.profile}  ·  ${r.budget.durationMs} ms`,
  ];
  if (r.baseline) {
    const o = r.baseline.outcomes[0];
    lines.push(
      `Suite       ${r.baseline.status}  ${o?.passed ?? 0}/${o?.total ?? 0} passed  ·  ${r.baseline.outcomes.length} runs`,
    );
    if (r.baseline.status !== "passed") lines.push(`  ${r.baseline.reason}`);
  }
  for (const c of r.cases) {
    const a = c.before[0],
      b = c.after[0];
    lines.push(`${c.id}  ${c.verdict}  ${c.criterion ?? "Compare outputs"}`);
    if (c.input && b?.actual !== undefined)
      lines.push(
        `  ${short(c.input)}  ${short(a?.actual) || "n/a"} -> ${short(b.actual)}${c.expected === undefined ? "" : `  expected ${short(c.expected)}`}`,
      );
    if (verbose || ["inconclusive", "flaky", "difference"].includes(c.verdict))
      lines.push(`  ${c.reason}`);
  }
  for (const p of r.properties) {
    lines.push(`${p.id}  ${p.verdict}  ${p.reason}`);
    if (p.result?.counterexample)
      lines.push(
        `  Input ${short(p.result.counterexample)}  ·  seed ${p.result.seed}  ·  path ${p.result.shrinkPath}`,
      );
  }
  if (r.mutation) {
    const { summary: m, results } = r.mutation;
    lines.push(
      `Mutations   ${m.detected}/${m.denominator} detected (${percent(m.score)})  ·  ${m.survived} survived  ·  ${m.excluded} excluded`,
    );
    if (m.additional)
      lines.push(
        `Added tests detect ${m.additional} more  ·  ${percent(m.augmentedScore)} on the same variants`,
      );
    const shown = results
      .filter((o) => verbose || o.status !== "detected")
      .slice(0, verbose ? results.length : 5);
    for (const row of shown) {
      const c = row.candidate;
      lines.push(
        `  ${c.file}:${c.line}:${c.column}  ${c.from} -> ${c.to}  ${row.status}${row.detectedBy ? `  ·  caught by ${row.detectedBy}` : ""}${row.review ? "  ·  review" : ""}`,
      );
      if (row.witness)
        lines.push(
          `    ${short(row.witness.args)}  ${short(row.witness.original)} -> ${short(row.witness.mutated)}`,
        );
      if (row.origin)
        lines.push(`    History ${row.origin.fix.slice(0, 10)}  ${row.origin.reason}`);
      if (row.ghost) lines.push(`    ${row.ghost.test} covered the range. ${row.ghost.suggestion}`);
      if (verbose || row.status === "inconclusive" || row.status === "timeout")
        lines.push(`    ${row.reason}`);
    }
    if (m.score !== null && r.settings.minScore !== null && m.score < r.settings.minScore)
      lines.push(
        `Below the ${r.settings.minScore}% threshold. Add assertions for the surviving variants.`,
      );
  }
  for (const c of r.memory)
    if (c.status === "review-required")
      lines.push(
        `Review saved regression ${c.id}. The contract or test for ${c.criterion} changed.`,
      );
  if (r.budget.partial)
    lines.push(
      `Partial     ${r.budget.pending.slice(0, 4).join(", ")}. Narrow the scope or raise the limits.`,
    );
  if (verbose)
    lines.push(
      `Resources   ${r.budget.processes} processes  ·  ${r.budget.iterations} iterations  ·  no model calls`,
      ...r.limitations,
    );
  lines.push(
    `Evidence    .missedcase/runs/${r.id}/${reportFile}`,
    `Replay      missedcase replay ${r.id}`,
  );
  return lines.map((l, i) => (i === 0 ? l : clean(l))).join("\n");
}

export function markdown(r: Report) {
  const s = r.mutation?.summary;
  const { head, base } = r.environment.git;
  const lines = [
    `## MissedCase · ${r.status}`,
    "",
    `Run \`${r.id}\` on \`${head.revision}\`${r.environment.git.worktree ? " with working files" : ""}.`,
    `Base \`${base?.revision ?? "none"}\`. Profile \`${r.settings.profile}\` completed in ${r.budget.durationMs} ms.`,
    "",
    "| Observation | Result |",
    "| --- | --- |",
    `| Baseline | ${r.baseline?.status ?? "not selected"} |`,
    `| Verified fixes | ${r.cases.filter((c) => c.verdict === "verified-fix").length} of ${r.cases.length} cases |`,
    `| Property violations | ${r.properties.filter((p) => p.verdict === "violation").length} of ${r.properties.length} properties |`,
    `| Detected / executable | ${s ? `${s.detected} / ${s.denominator} (${percent(s.score)})` : "no data"} |`,
    `| Survivors / awaiting review | ${s?.survived ?? 0} / ${s?.review ?? 0} |`,
    `| Extra detections / exclusions | ${s?.additional ?? 0} / ${s?.excluded ?? 0} |`,
    `| Invalid / timeouts / flaky | ${s?.invalid ?? 0} / ${s?.timeouts ?? 0} / ${s?.flaky ?? 0} |`,
    `| Unexecuted variants | ${r.mutation?.unexecuted ?? 0} |`,
    ...(r.mutation
      ? [
          `| Mutation strategy | ${r.settings.strategy} |`,
          `| Executed variants linked to a historical origin | ${r.mutation.results.filter((m) => m.origin !== null).length} of ${r.mutation.results.length} |`,
        ]
      : [
          "| Mutation strategy | no data |",
          "| Executed variants linked to a historical origin | no data |",
        ]),
    "",
  ];
  if (r.budget.partial) lines.push("**Partial scope.** Check the pending work in the report.", "");
  for (const c of r.cases) lines.push(`- \`${html(c.id).replaceAll("`", "")}\` · ${c.verdict}`);
  lines.push(
    "",
    `See \`${reportFile}\` in the run artifact. Replay with \`missedcase replay ${r.id}\`.`,
  );
  return lines.join("\n");
}

export function htmlReport(r: Report) {
  const body = terminal(r, true).split("\n").map(html).join("\n");
  return `<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width"><meta http-equiv="Content-Security-Policy" content="default-src 'none';style-src 'unsafe-inline'"><title>MissedCase ${r.id}</title><style>body{font:17px system-ui;color:#162a2b;max-width:68rem;margin:5vh auto;padding:1rem}h1{font-size:1.6rem}pre{font:14px/1.7 monospace;white-space:pre-wrap;overflow-wrap:anywhere;background:#f3f7f6;padding:1.5rem;border-left:4px solid #17665b}</style><main><h1>Verification report</h1><pre>${body}</pre></main></html>`;
}

export function junit(r: Report) {
  const rows: { id: string; status: "pass" | "failure" | "skipped"; reason: string }[] = [];
  if (r.baseline)
    rows.push({
      id: "original-suite",
      status:
        r.baseline.status === "passed"
          ? "pass"
          : r.baseline.status === "failed"
            ? "failure"
            : "skipped",
      reason: r.baseline.reason,
    });
  for (const c of r.cases)
    rows.push({
      id: c.id,
      reason: c.reason,
      status: ["regression", "persistent-failure"].includes(c.verdict)
        ? "failure"
        : ["inconclusive", "difference", "flaky"].includes(c.verdict)
          ? "skipped"
          : "pass",
    });
  for (const p of r.properties)
    rows.push({
      id: p.id,
      status: p.verdict === "violation" ? "failure" : p.verdict === "passed" ? "pass" : "skipped",
      reason: p.reason,
    });
  if (r.settings.minScore !== null) {
    const score = r.mutation?.summary.score;
    rows.push({
      id: "minimum-score",
      status: score == null ? "skipped" : score < r.settings.minScore ? "failure" : "pass",
      reason: "Original mutation score threshold.",
    });
  }
  if (r.exitCode === 2 || r.budget.partial)
    rows.push({
      id: "scope",
      status: "skipped",
      reason: "Incomplete verification. See the JSON evidence.",
    });
  const cases = rows.map(
    (row) =>
      `  <testcase classname="MissedCase" name="${html(row.id)}">${row.status === "pass" ? "" : `<${row.status} message="${html(row.reason)}"/>`}</testcase>`,
  );
  return [
    `<?xml version="1.0" encoding="UTF-8"?>`,
    `<testsuite name="${r.id}" tests="${rows.length}" failures="${rows.filter((r) => r.status === "failure").length}" skipped="${rows.filter((r) => r.status === "skipped").length}" time="${r.budget.durationMs / 1000}">`,
    ...cases,
    "</testsuite>",
  ].join("\n");
}

export function writeCI(root: string, r: Report) {
  saveText(root, "summary.md", `${markdown(r)}\n`);
  saveText(root, "junit.xml", `${junit(r)}\n`);
}
