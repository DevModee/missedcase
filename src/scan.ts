import { existsSync } from "node:fs";
import { posix } from "node:path";
import ts from "typescript";
import { configSchema, detectRunner, loadConfig, matches, testGlobs } from "./config.js";
import type { Named } from "./contracts.js";
import type { Options } from "./engine.js";
import { type Pair, snapshots } from "./git.js";
import { assertPublicData, digest, inside } from "./safety.js";

function inspect(file: string, bytes: Buffer) {
  const tree = ts.createSourceFile(file, bytes.toString(), ts.ScriptTarget.Latest, false);
  const titles: string[] = [],
    imports: string[] = [];
  for (const stmt of tree.statements) {
    if (
      ts.isImportDeclaration(stmt) &&
      !stmt.importClause?.isTypeOnly &&
      ts.isStringLiteral(stmt.moduleSpecifier)
    )
      imports.push(stmt.moduleSpecifier.text);
    if (ts.isVariableStatement(stmt))
      for (const d of stmt.declarationList.declarations) {
        const e = d.initializer;
        if (
          e &&
          ts.isCallExpression(e) &&
          ts.isIdentifier(e.expression) &&
          e.expression.text === "require" &&
          e.arguments.length === 1 &&
          e.arguments[0] &&
          ts.isStringLiteral(e.arguments[0])
        )
          imports.push(e.arguments[0].text);
      }
    if (!ts.isExpressionStatement(stmt) || !ts.isCallExpression(stmt.expression)) continue;
    const { expression, arguments: args } = stmt.expression;
    if (
      ts.isIdentifier(expression) &&
      ["it", "test"].includes(expression.text) &&
      args[0] &&
      ts.isStringLiteralLike(args[0]) &&
      args[0].text.trim() === args[0].text &&
      args[0].text.length > 0 &&
      args[0].text.length <= 240
    )
      titles.push(args[0].text);
  }
  return { titles, imports };
}
export function discover(pair: Pair, globs: string[], runner: Named["runner"]) {
  const { head, base } = pair;
  const files = [...head.files.keys()].filter((f) => matches(f, globs)).sort();
  const cases: Named[] = [];
  const notes: string[] = [];
  if (!base) return { cases, notes: ["No base revision. Running the candidate suite only."] };
  const touched = files.filter(
    (f) => !head.files.get(f)?.equals(base.files.get(f) ?? Buffer.alloc(0)),
  );
  if (!touched.length) return { cases, notes: ["No changed test files matched the suite."] };
  const tests = new Set(files);
  let control: Named["control"] | undefined;
  for (const test of files) {
    const source = head.files.get(test);
    if (!source || !base.files.get(test)?.equals(source)) continue;
    const { titles } = inspect(test, source);
    const assertion = titles.find((t) => titles.indexOf(t) === titles.lastIndexOf(t));
    if (assertion) {
      control = { test, assertion };
      break;
    }
  }
  if (!control)
    return {
      cases,
      notes: [
        "No unchanged test file with a literal control title. Configure a separate control to verify new assertions.",
      ],
    };
  for (const test of touched) {
    const { imports, titles } = inspect(test, head.files.get(test) ?? Buffer.alloc(0));
    const old = new Set(inspect(test, base.files.get(test) ?? Buffer.alloc(0)).titles);
    const modules = new Set<string>();
    for (const name of imports) {
      if (!name.startsWith(".")) continue;
      const raw = posix.join(posix.dirname(test), name);
      const path =
        !head.files.has(raw) && !base.files.has(raw) ? raw.replace(/\.([cm]?)js$/, ".$1ts") : raw;
      for (const suffix of [
        "",
        ".ts",
        ".js",
        ".mjs",
        ".mts",
        ".cjs",
        ".cts",
        ".tsx",
        ".jsx",
        "/index.ts",
        "/index.js",
      ]) {
        const f = path + suffix;
        const source = head.files.get(f);
        if (
          source &&
          base.files.has(f) &&
          !tests.has(f) &&
          /\.[mc]?[jt]sx?$/.test(f) &&
          !base.files.get(f)?.equals(source)
        )
          modules.add(f);
      }
    }
    const [module] = modules;
    if (!module || modules.size !== 1) {
      notes.push(`${test}: need one changed relative import present on both revisions.`);
      continue;
    }
    const added = titles.filter((t) => !old.has(t) && titles.indexOf(t) === titles.lastIndexOf(t));
    if (!added.length) notes.push(`${test}: no unique new top-level test title.`);
    for (const assertion of added) {
      if (cases.length >= 100) {
        notes.push("Discovery stopped at 100 cases.");
        return { cases, notes };
      }
      cases.push({
        id: `Auto-${digest([test, assertion]).slice(0, 16)}`,
        criterion: assertion,
        runner,
        module,
        test,
        assertion,
        control,
      });
    }
  }
  return { cases, notes };
}
export function scanPlan(root: string, file: string, opts: Options, explicit = false) {
  const configured =
    explicit || existsSync(inside(root, file)) ? loadConfig(root, file) : undefined;
  const pair = snapshots(root, {
    base: opts.base ?? configured?.base,
    head: opts.head,
    worktree: opts.worktree ?? false,
  });
  if (configured?.review)
    return {
      config: configured,
      pair,
      notes: ["Review plan preserved. Only configured checks run."],
      added: 0,
    };
  const suite = configured?.suite ?? { runner: detectRunner(root), files: testGlobs };
  const discovered =
    suite.runner === "probe"
      ? { cases: [], notes: ["Probe suites use explicit cases."] }
      : discover(pair, suite.files, suite.runner);
  const cases = configured?.cases ?? [];
  const extra = discovered.cases.filter(
    (c) =>
      !cases.some((old) => "test" in old && old.test === c.test && old.assertion === c.assertion),
  );
  if (cases.length + extra.length > 100)
    throw new Error("Too many discovered cases. Narrow suite.files.");
  const config = configSchema.parse({
    version: 1,
    extendedOperators: true,
    ...configured,
    suite,
    cases: [...cases, ...extra],
  });
  assertPublicData(config);
  return { config, pair, notes: discovered.notes, added: extra.length };
}
