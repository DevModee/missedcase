import { styleText } from "node:util";
import { type Report, reportFile } from "./report.js";
import { saveText } from "./safety.js";

function gates(r: Report) {
  if (!r.settings.fileThresholds) return [];
  if (!r.mutation?.files)
    return [
      {
        file: "file thresholds",
        status: "incomplete",
        detail: "No mutation results. Enable mutations and run a passing suite.",
      },
    ];
  return r.mutation.files.map((f) => ({
    file: f.file,
    status: f.status,
    detail: `${f.detected}/${f.detected + f.survived} detected · ${percent(f.score)} · minimum ${f.minScore}% · ${f.survived} survived${f.maxSurvivors === null ? "" : ` (limit ${f.maxSurvivors})`} · ${f.candidates} candidates`,
  }));
}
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
  if (r.budget.reused) lines.push(`Cache       ${r.budget.reused.length} reused mutations`);
  if (r.settings.scan) {
    lines.push(
      `Scan        ${r.baseline?.runner} · ${r.settings.scan.added} new assertions`,
      ...r.settings.scan.notes.map((note) => `  ${clean(note)}`),
    );
  }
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
  if (r.settings.fileThresholds && r.mutation?.files?.length === 0)
    lines.push("No file threshold matched the selected scope.");
  for (const g of gates(r)) lines.push(`File ${g.status}  ${clean(g.file)}  ${g.detail}`);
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
    `Replay      missedcase replay ${r.id}${r.settings.scan ? " --scan" : ""}`,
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
    ...(r.budget.reused ? [`| Reused mutations | ${r.budget.reused.length} |`] : []),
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
  if (r.settings.fileThresholds && r.mutation?.files?.length === 0)
    lines.push("No file threshold matched the selected scope.", "");
  for (const g of gates(r))
    lines.push(`- **${g.status}** \`${html(g.file).replaceAll("`", "")}\` · ${g.detail}`);
  if (r.settings.scan)
    lines.push(
      `Discovered ${r.settings.scan.added} new assertions. ${r.settings.scan.notes.length} discovery notes in the report.`,
      "",
    );
  for (const c of r.cases) lines.push(`- \`${html(c.id).replaceAll("`", "")}\` · ${c.verdict}`);
  lines.push(
    "",
    `See \`${reportFile}\` in the run artifact. Replay with \`missedcase replay ${r.id}${r.settings.scan ? " --scan" : ""}\`.`,
  );
  return lines.join("\n");
}

export function htmlReport(r: Report) {
  const body = terminal(r, true).split("\n").map(html).join("\n");
  const cases = r.cases
    .map(
      (c) =>
        `<details><summary><strong>${html(c.verdict)}</strong> ${html(c.criterion ?? c.id)}</summary><p>${html(c.reason)}</p><code>${html(c.test)}</code><pre>${html(JSON.stringify({ before: c.before, after: c.after }, null, 2))}</pre></details>`,
    )
    .join("");
  const variants =
    r.mutation?.results
      .map(
        ({ candidate: c, status, reason, witness }) =>
          `<details class="${status === "detected" ? "caught" : "remaining"}"><summary><strong>${html(status)}</strong> ${html(c.file)}:${c.line} <code>${html(c.from)} → ${html(c.to)}</code></summary><p>${html(reason)}</p>${witness ? `<pre>${html(JSON.stringify(witness, null, 2))}</pre>` : ""}</details>`,
      )
      .join("") ?? "";
  return `<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta http-equiv="Content-Security-Policy" content="default-src 'none';style-src 'unsafe-inline'"><title>MissedCase ${r.id}</title>
<style>
body{font:16px/1.55 system-ui;color:#162a2b;max-width:64rem;margin:4vh auto;padding:1rem;overflow-wrap:anywhere}
header{border-top:5px solid #17665b;padding:1rem 0}h1{margin:.3rem 0;font-size:2rem}h2{font-size:1.2rem;margin-top:2rem}
code,pre{font:14px/1.7 monospace}pre{white-space:pre-wrap;background:#f3f7f6;padding:1rem}
details{border-bottom:1px solid #c6d7d4;padding:.8rem 0}summary,label{cursor:pointer}
strong{color:#115c53;margin-right:.6rem}#hide:checked~.caught{display:none}label{display:inline-block;padding:.6rem 0}label:hover,summary:hover{text-decoration:underline}
</style><main><header>MissedCase · ${html(r.id)}<h1>Verification report</h1>${html(r.status)} · ${r.budget.durationMs} ms · ${r.cases.filter((c) => c.verdict === "verified-fix").length} verified fixes · ${r.mutation?.summary.survived ?? 0} surviving variants</header>
${cases ? `<h2>Regression checks</h2>${cases}` : ""}
${variants ? `<section><h2>Mutation results</h2><input id="hide" type="checkbox"><label for="hide">Hide detected variants</label>${variants}</section>` : ""}
<details ${!variants && !cases ? "open" : ""}><summary>Full terminal report and replay command</summary><pre>${body}</pre></details></main></html>`;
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
  for (const g of gates(r))
    rows.push({
      id: `threshold/${g.file}`,
      reason: g.detail,
      status: g.status === "failed" ? "failure" : g.status === "passed" ? "pass" : "skipped",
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
