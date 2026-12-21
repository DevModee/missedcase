import ts from "typescript";
import type { Config } from "./config.js";
import { check, type Options } from "./engine.js";
import { snapshots } from "./git.js";
import { auditMocks } from "./mock-audit.js";
import { diff, sourceFile } from "./mutation/diff.js";
import { refactorCases, refactors } from "./refactors.js";

function exportedFunctions(file: string, data: Buffer | undefined) {
  if (!data || data.length > 2 * 1024 * 1024) return null;
  const ast = ts.createSourceFile(file, data.toString(), ts.ScriptTarget.Latest);
  const names = new Set<string>();
  for (const node of ast.statements) {
    if (
      !ts.canHaveModifiers(node) ||
      !ts.getModifiers(node)?.some((m) => m.kind === ts.SyntaxKind.ExportKeyword)
    )
      continue;
    if (ts.isFunctionDeclaration(node) && node.body) {
      if (node.modifiers?.some((m) => m.kind === ts.SyntaxKind.DefaultKeyword))
        names.add("default");
      else if (node.name) names.add(node.name.text);
    }
    if (ts.isVariableStatement(node))
      for (const d of node.declarationList.declarations) {
        if (
          ts.isIdentifier(d.name) &&
          d.initializer &&
          (ts.isArrowFunction(d.initializer) || ts.isFunctionExpression(d.initializer))
        )
          names.add(d.name.text);
      }
  }
  return [...names];
}

export async function quality(root: string, config: Config, options: Options = {}) {
  const pair = snapshots(root, {
    base: options.base ?? config.base,
    head: options.head,
    worktree: options.worktree ?? false,
  });
  const report = await check(root, config, options, undefined, pair);
  const audit = auditMocks(pair, config, options.diff);
  const m = report.mutation;
  const changed = options.diff
    ? new Set((m?.changes ?? diff(pair, config)).filter((c) => c.added.length).map((c) => c.file))
    : null;
  const eligible = refactorCases(config).some((c) => !changed || changed.has(c.module));
  const sensitivity =
    m && eligible && config.suite?.runner !== "probe"
      ? await refactors(root, config, { ...options, base: undefined }, pair)
      : null;
  const files = [...pair.head.files.keys()]
    .sort()
    .filter((f) => sourceFile(f, config) && (!changed || changed.has(f)))
    .map((file) => {
      const cases = config.cases.filter((c) => c.module === file);
      const properties = config.properties.filter((c) => c.module === file);
      const declared = new Set([
        ...cases.flatMap((c) => ("args" in c ? [c.export] : [])),
        ...properties.map((p) => p.export),
      ]);
      const known = exportedFunctions(file, pair.head.files.get(file));
      const results = m?.results.filter((r) => r.candidate.file === file) ?? [];
      const edits = sensitivity?.rows.filter((row) => row.file === file) ?? [];
      return {
        file,
        cases: report.cases
          .filter((c) => c.module === file)
          .map(({ id, verdict }) => ({ id, verdict })),
        properties: report.properties
          .filter((p) => properties.some((c) => c.id === p.id))
          .map(({ id, verdict }) => ({ id, verdict })),
        withoutExplicitCheck: known?.filter((name) => !declared.has(name)) ?? null,
        mutations: !m
          ? "unavailable"
          : m.skipped.includes(file)
            ? "skipped"
            : results.length
              ? "observed"
              : "no-results",
        detected: results.filter((r) => r.status === "detected").length,
        survivors: results
          .filter((r) => r.status === "survived")
          .map(({ candidate: c, witness, detectedBy }) => ({
            line: c.line,
            id: c.id,
            from: c.from,
            to: c.to,
            witnessed: !!witness,
            detectedBy,
          })),
        unresolved: results.filter((r) => ["flaky", "timeout", "inconclusive"].includes(r.status))
          .length,
        excluded: results.filter((r) => r.status === "equivalent-in-domain").length,
        edits: edits.map(({ line, status, kind, testFile, failures }) => ({
          line,
          status,
          kind,
          testFile,
          failures,
        })),
        threshold: m?.files?.find((f) => f.file === file)?.status ?? null,
      };
    });
  const partial =
    report.reproducibility === "incomplete" ||
    report.reproducibility === "unstable" ||
    report.budget.partial ||
    !!audit.skipped.length ||
    !!sensitivity?.incomplete;
  return {
    schemaVersion: 1,
    git: report.environment.git,
    baseline: report.baseline?.status ?? null,
    files,
    mocks: audit,
    checks: report.status,
    budget: report.budget,
    refactors: sensitivity
      ? {
          baseline: sensitivity.baseline,
          skipped: sensitivity.skipped,
          budget: sensitivity.budget,
          incomplete: sensitivity.incomplete,
        }
      : null,
    partial,
    exitCode: report.exitCode === 1 ? 1 : partial ? 2 : report.exitCode,
    limitation:
      "Explicit export checks are a configuration inventory. Other tests may exercise the same behavior.",
  };
}

export function qualityText(data: Awaited<ReturnType<typeof quality>>) {
  const lines = [
    `Test quality  ${data.files.length} files  |  checks ${data.checks}  |  refactors ${data.refactors ? (data.refactors.incomplete ? "incomplete" : "run") : "not run"}`,
  ];
  for (const f of data.files) {
    lines.push(
      `${f.file}  ${f.mutations === "observed" ? `${f.detected} detected, ${f.survivors.length} survived, ${f.unresolved} unresolved` : f.mutations}  |  ${f.edits.length} edits`,
    );
    for (const s of f.survivors)
      lines.push(
        `  line ${s.line}  ${s.from} -> ${s.to}  ${s.witnessed ? "output changed" : "review"}`,
      );
    for (const e of f.edits)
      if (e.status !== "stable")
        lines.push(`  ${e.kind}  ${e.status}  ${e.testFile ?? "see --json"}`);
    if (f.withoutExplicitCheck?.length)
      lines.push(`  No explicit case or property for ${f.withoutExplicitCheck.join(", ")}`);
  }
  for (const m of data.mocks.findings) lines.push(`${m.file}:${m.line}  review mocked result`);
  if (data.partial)
    lines.push("Incomplete evidence. Inspect budgets and skipped files with --json.");
  lines.push(data.limitation);
  return lines.join("\n");
}
