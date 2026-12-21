import ts from "typescript";
import { type Config, matches, testGlobs } from "./config.js";
import type { Options } from "./engine.js";
import { type Pair, snapshots } from "./git.js";

type Framework = "vitest" | "jest";
export interface MockFinding {
  file: string;
  line: number;
  column: number;
  mockLine: number;
  module: string;
  export: string;
  framework: Framework;
  reason: string;
}

function unwrap(node: ts.Expression) {
  while (
    ts.isParenthesizedExpression(node) ||
    ts.isAwaitExpression(node) ||
    ts.isAsExpression(node) ||
    ts.isNonNullExpression(node) ||
    ts.isSatisfiesExpression(node)
  )
    node = node.expression;
  return node;
}

// Bind only this snapshot's syntax. Do not load tsconfig, libraries or imported files.
function analyze(file: string, text: string): MockFinding[] | undefined {
  const source = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true);
  const program = ts.createProgram(
    [file],
    {
      allowJs: true,
      types: [],
      noLib: true,
      noResolve: true,
      jsx: ts.JsxEmit.Preserve,
    },
    {
      getSourceFile: (name) => (name === file ? source : undefined),
      getDefaultLibFileName: () => "",
      writeFile: () => {},
      getCurrentDirectory: () => "",
      getCanonicalFileName: (name) => name,
      useCaseSensitiveFileNames: () => true,
      getNewLine: () => "\n",
      fileExists: (name) => name === file,
      readFile: (name) => (name === file ? text : undefined),
    },
  );
  if (program.getSyntacticDiagnostics(source).length) return;
  const checker = program.getTypeChecker();
  const imports = new Map<ts.Symbol, { module: string; name: string }>();
  function bind(local: ts.Identifier, module: string, name: string) {
    const symbol = checker.getSymbolAtLocation(local);
    if (symbol) imports.set(symbol, { module, name });
  }
  for (const stmt of source.statements) {
    if (ts.isVariableStatement(stmt) && stmt.declarationList.flags & ts.NodeFlags.Const) {
      for (const decl of stmt.declarationList.declarations) {
        const call = decl.initializer;
        if (
          !call ||
          !ts.isCallExpression(call) ||
          !ts.isIdentifier(call.expression) ||
          call.expression.text !== "require" ||
          checker.getSymbolAtLocation(call.expression)?.declarations?.length
        )
          continue;
        const path = call.arguments[0];
        if (!path || !ts.isStringLiteral(path)) continue;
        if (ts.isIdentifier(decl.name)) bind(decl.name, path.text, "*");
        else if (ts.isObjectBindingPattern(decl.name)) {
          for (const item of decl.name.elements) {
            const key = item.propertyName ?? item.name;
            if (
              item.initializer ||
              item.dotDotDotToken ||
              !ts.isIdentifier(item.name) ||
              !(ts.isIdentifier(key) || ts.isStringLiteral(key))
            )
              continue;
            bind(item.name, path.text, key.text);
          }
        }
      }
      continue;
    }
    if (!ts.isImportDeclaration(stmt) || !ts.isStringLiteral(stmt.moduleSpecifier)) continue;
    const clause = stmt.importClause;
    if (!clause || clause.isTypeOnly) continue;
    const module = stmt.moduleSpecifier.text;
    if (clause.name) bind(clause.name, module, "default");
    const bindings = clause.namedBindings;
    if (!bindings) continue;
    if (ts.isNamespaceImport(bindings)) bind(bindings.name, module, "*");
    else
      for (const spec of bindings.elements)
        if (!spec.isTypeOnly) bind(spec.name, module, (spec.propertyName ?? spec.name).text);
  }
  function framework(node: ts.Expression, expect: boolean): Framework | "global" | undefined {
    if (!ts.isIdentifier(node)) return;
    const symbol = checker.getSymbolAtLocation(node);
    const ref = symbol && imports.get(symbol);
    if (symbol && !ref) return;
    const name = ref?.name ?? node.text;
    if (expect && name === "expect" && !ref) return "global";
    if ((!ref || ref.module === "vitest") && name === (expect ? "expect" : "vi")) return "vitest";
    if ((!ref || ref.module === "@jest/globals") && name === (expect ? "expect" : "jest"))
      return "jest";
    return;
  }
  function isMockFunction(value: ts.Expression, runner: Framework) {
    let node = unwrap(value);
    while (ts.isCallExpression(node) && ts.isPropertyAccessExpression(node.expression)) {
      const { expression, name } = node.expression;
      const arg = node.arguments[0];
      if (
        arg &&
        (name.text === "fn" || name.text.startsWith("mockImplementation")) &&
        !ts.isArrowFunction(arg) &&
        !ts.isFunctionExpression(arg)
      )
        return false;
      if (name.text === "fn") return framework(expression, false) === runner;
      if (
        !/^mock(?:Implementation|ReturnValue|ResolvedValue|RejectedValue|Name)(?:Once)?$/.test(
          name.text,
        )
      )
        return false;
      node = unwrap(expression);
    }
    return false;
  }

  const mocks = new Map<
    string,
    { runner: Framework; line: number; names: Set<string> | undefined } | null
  >();
  const assertions: ts.CallExpression[] = [];
  function collect(call: ts.CallExpression) {
    if (ts.isIdentifier(call.expression)) {
      if (call.arguments.length && framework(call.expression, true)) assertions.push(call);
      return;
    }
    if (!ts.isPropertyAccessExpression(call.expression)) return;
    const method = call.expression.name.text;
    if (!["mock", "doMock", "unmock", "doUnmock", "dontMock"].includes(method)) return;
    const runner = framework(call.expression.expression, false);
    if (!runner || runner === "global") return;
    let [path, factory] = call.arguments;
    if (path && ts.isCallExpression(path) && path.expression.kind === ts.SyntaxKind.ImportKeyword)
      path = path.arguments[0];
    if (!path || !ts.isStringLiteralLike(path) || !/^[\w@./-]{1,256}$/.test(path.text)) return;
    const module = path.text;
    if (
      mocks.has(module) ||
      method !== "mock" ||
      !ts.isExpressionStatement(call.parent) ||
      !ts.isSourceFile(call.parent.parent)
    ) {
      mocks.set(module, null);
      return;
    }
    const line = source.getLineAndCharacterOfPosition(call.getStart()).line + 1;
    const names = factory ? new Set<string>() : undefined;
    mocks.set(module, { runner, line, names });
    if (!factory || !names || !(ts.isArrowFunction(factory) || ts.isFunctionExpression(factory)))
      return;
    let body = factory.body;
    if (ts.isBlock(body)) {
      if (body.statements.slice(0, -1).some((stmt) => !ts.isVariableStatement(stmt))) return;
      const last = body.statements.at(-1);
      if (!last || !ts.isReturnStatement(last) || !last.expression) return;
      body = last.expression;
    }
    const result = unwrap(body);
    if (!ts.isObjectLiteralExpression(result)) return;
    for (const property of result.properties) {
      // A later spread or computed key can overwrite every previous replacement.
      const key = property.name;
      if (!key || !(ts.isIdentifier(key) || ts.isStringLiteral(key))) names.clear();
      else if (ts.isPropertyAssignment(property) && isMockFunction(property.initializer, runner))
        names.add(key.text);
      else names.delete(key.text);
    }
  }
  function visit(node: ts.Node) {
    if (ts.isCallExpression(node)) collect(node);
    ts.forEachChild(node, visit);
  }
  visit(source);

  const findings: MockFinding[] = [];
  for (const assertion of assertions) {
    const arg = assertion.arguments[0];
    if (!arg || !hasMatcher(assertion)) continue;
    let subject = unwrap(arg);
    if (ts.isIdentifier(subject)) {
      const declaration = checker.getSymbolAtLocation(subject)?.valueDeclaration;
      if (
        !declaration ||
        !ts.isVariableDeclaration(declaration) ||
        !ts.isIdentifier(declaration.name) ||
        !(declaration.parent.flags & ts.NodeFlags.Const) ||
        !declaration.initializer
      )
        continue;
      subject = unwrap(declaration.initializer);
    }
    if (!ts.isCallExpression(subject)) continue;
    const callee = unwrap(subject.expression);
    const member = ts.isPropertyAccessExpression(callee) ? callee : undefined;
    const local = member?.expression ?? callee;
    if (!ts.isIdentifier(local)) continue;
    const symbol = checker.getSymbolAtLocation(local);
    const ref = symbol && imports.get(symbol);
    if (!ref || (ref.name === "*") !== !!member) continue;
    const name = member?.name.text ?? ref.name;
    const mock = mocks.get(ref.module);
    if (!mock || (mock.names && !mock.names.has(name)) || !/^[\w$]{1,128}$/.test(name)) continue;
    const runner = framework(assertion.expression, true);
    if (runner !== "global" && runner !== mock.runner) continue;
    const { line, character } = source.getLineAndCharacterOfPosition(assertion.getStart());
    findings.push({
      file,
      line: line + 1,
      column: character + 1,
      mockLine: mock.line,
      module: ref.module,
      export: name,
      framework: mock.runner,
      reason: mock.names
        ? "The assertion checks the return value of an export replaced by a mock function."
        : "The assertion checks an imported function from a module requested for automatic mocking.",
    });
  }
  return findings;
}

function hasMatcher(call: ts.CallExpression) {
  let node = call.parent;
  while (
    ts.isPropertyAccessExpression(node) &&
    ["not", "resolves", "rejects"].includes(node.name.text)
  )
    node = node.parent;
  return (
    ts.isPropertyAccessExpression(node) &&
    ts.isCallExpression(node.parent) &&
    /^to[A-Z]/.test(node.name.text) &&
    !/^to(?:HaveBeen|BeCalled|Return|HaveReturned)/.test(node.name.text)
  );
}

export function auditMocks(pair: Pair, config: Config, diff = false) {
  const globs = config.suite && config.suite.runner !== "probe" ? config.suite.files : testGlobs;
  const findings: MockFinding[] = [];
  const skipped: string[] = [];
  let scanned = 0;
  for (const file of [...pair.head.files.keys()].sort()) {
    if (!matches(file, globs) || !/\.[cm]?[jt]sx?$/i.test(file)) continue;
    const data = pair.head.files.get(file);
    if (!data || (diff && pair.base?.files.get(file)?.equals(data))) continue;
    let result: MockFinding[] | undefined;
    try {
      if (data.length <= 1024 * 1024) result = analyze(file, data.toString("utf8"));
    } catch (error) {
      // Deeply nested expressions can exceed the parser's recursion limit.
      if (!(error instanceof RangeError)) throw error;
    }
    if (!result) skipped.push(file);
    else {
      scanned++;
      findings.push(...result);
    }
  }
  return {
    schemaVersion: 1 as const,
    head: pair.head.revision,
    base: pair.base?.revision ?? null,
    worktree: pair.worktree,
    tree: pair.head.tree,
    scanned,
    findings,
    skipped,
    exitCode: skipped.length ? 2 : 0,
  };
}

export async function mockAudit(
  root: string,
  config: Config,
  options: Options = {},
  frozen?: Pair,
) {
  const pair =
    frozen ??
    snapshots(root, {
      base: options.base ?? config.base,
      head: options.head,
      worktree: options.worktree ?? false,
    });
  return auditMocks(pair, config, options.diff ?? options.base !== undefined);
}
