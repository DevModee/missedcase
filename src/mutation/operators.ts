import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import ts from "typescript";
import { z } from "zod";
import type { Config } from "../config.js";
import type { Pair, Snapshot } from "../git.js";
import { digest, hash } from "../safety.js";
import { type Change, diff, type Range, sourceFile } from "./diff.js";

const replacements = new Map([
  [">=", ">"],
  [">", ">="],
  ["<=", "<"],
  ["<", "<="],
  ["===", "!=="],
  ["!==", "==="],
  ["==", "!="],
  ["!=", "=="],
  ["&&", "||"],
  ["||", "&&"],
  ["??", "||"],
  ["floor", "ceil"],
  ["ceil", "floor"],
  ["round", "floor"],
  ["+", "-"],
  ["-", "+"],
  ["*", "/"],
  ["/", "*"],
  ["true", "false"],
  ["false", "true"],
]);
const kind = z.enum([
  "boundary",
  "equality",
  "logical",
  "arithmetic",
  "boolean",
  "fallback",
  "rounding",
]);
export const candidateSchema = z.strictObject({
  id: z.string(),
  file: z.string(),
  fileSha256: z.string(),
  operator: kind,
  from: z.string(),
  to: z.string(),
  start: z.int().nonnegative(),
  end: z.int().positive(),
  line: z.int().positive(),
  column: z.int().positive(),
  endColumn: z.int().positive(),
  context: z.string(),
  operandType: z.enum(["number", "bigint", "string", "boolean", "unknown"]),
  callable: z.string().nullable(),
});
export type Candidate = z.infer<typeof candidateSchema>;
type Operand = Candidate["operandType"];
function family(token: string): Candidate["operator"] {
  if (["<=", ">=", "<", ">"].includes(token)) return "boundary";
  if (["===", "!==", "==", "!="].includes(token)) return "equality";
  if (token === "&&" || token === "||") return "logical";
  if (token === "??") return "fallback";
  if (["floor", "ceil", "round"].includes(token)) return "rounding";
  if (token === "true" || token === "false") return "boolean";
  return "arithmetic";
}

function parse(file: string, text: string) {
  const source = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true);
  const diagnostics = (source as ts.SourceFile & { parseDiagnostics?: ts.Diagnostic[] })
    .parseDiagnostics;
  if (diagnostics?.length)
    throw new Error(`Cannot parse ${file}. Fix syntax errors or exclude unsupported syntax.`);
  return source;
}

export function tokens(file: string, text: string): string {
  const source = parse(file, text);
  const leaves: string[] = [];
  function visit(node: ts.Node) {
    if (ts.isJSDoc(node) || node.kind === ts.SyntaxKind.EndOfFileToken) return;
    if (node.getChildCount(source) === 0) {
      leaves.push(node.getText(source));
      return;
    }
    for (const child of node.getChildren(source)) visit(child);
  }
  visit(source);
  return digest(leaves);
}

function enclosing(node: ts.Node) {
  for (let p: ts.Node | undefined = node.parent; p; p = p.parent) {
    if (
      ts.isFunctionDeclaration(p) ||
      ts.isFunctionExpression(p) ||
      ts.isArrowFunction(p) ||
      ts.isMethodDeclaration(p)
    )
      return p;
  }
  return null;
}
function callable(node: ts.Node): string | null {
  const fn = enclosing(node);
  if (!fn) return null;
  if (fn.name && ts.isIdentifier(fn.name)) return fn.name.text;
  if (ts.isVariableDeclaration(fn.parent) && ts.isIdentifier(fn.parent.name))
    return fn.parent.name.text;
  if (
    ts.isExportAssignment(fn.parent) ||
    fn.modifiers?.some((m) => m.kind === ts.SyntaxKind.DefaultKeyword)
  )
    return "default";
  return null;
}
function primitive(node: ts.Expression): Operand {
  if (ts.isNumericLiteral(node)) return "number";
  if (ts.isBigIntLiteral(node)) return "bigint";
  if (ts.isStringLiteral(node)) return "string";
  if (ts.isIdentifier(node)) {
    const type = enclosing(node)?.parameters.find(
      (p) => ts.isIdentifier(p.name) && p.name.text === node.text,
    )?.type;
    if (type?.kind === ts.SyntaxKind.NumberKeyword) return "number";
    if (type?.kind === ts.SyntaxKind.BigIntKeyword) return "bigint";
    if (type?.kind === ts.SyntaxKind.StringKeyword) return "string";
  }
  return "unknown";
}

// Resolve lexical bindings in this snapshot only. Never follow a project's imports,
// load compiler plugins or consult a different checkout's ambient declarations.
let standardLibrary: ts.SourceFile | undefined;
function operandTypes(source: ts.SourceFile) {
  standardLibrary ??= ts.createSourceFile(
    "__standard.d.ts",
    readFileSync(createRequire(import.meta.url).resolve("typescript/lib/lib.es5.d.ts"), "utf8"),
    ts.ScriptTarget.ESNext,
    true,
  );
  const library = standardLibrary;
  const files = new Map([
    [library.fileName, library],
    [source.fileName, source],
  ]);
  const program = ts.createProgram(
    [...files.keys()],
    {
      noLib: true,
      noResolve: true,
      types: [],
      strict: true,
      target: ts.ScriptTarget.ESNext,
    },
    {
      getSourceFile: (name) => files.get(name),
      getDefaultLibFileName: () => library.fileName,
      getCurrentDirectory: () => "",
      getCanonicalFileName: (name) => name,
      getNewLine: () => "\n",
      useCaseSensitiveFileNames: () => true,
      fileExists: (name) => files.has(name),
      readFile: (name) => files.get(name)?.text,
      writeFile() {},
    },
  );
  const checker = program.getTypeChecker();
  return (node: ts.Expression, nullable = false): Operand => {
    if (ts.isCallExpression(node)) {
      const callee = node.expression;
      if (
        !ts.isPropertyAccessExpression(callee) ||
        !ts.isIdentifier(callee.expression) ||
        callee.expression.text !== "Math" ||
        !["sqrt", "abs", "floor", "ceil", "round"].includes(callee.name.text) ||
        node.arguments.length !== 1 ||
        !node.arguments[0] ||
        !(checker.getTypeAtLocation(node.arguments[0]).flags & ts.TypeFlags.NumberLike) ||
        checker.getSymbolAtLocation(callee.expression)?.valueDeclaration?.getSourceFile() !==
          library
      )
        return "unknown";
    } else if (
      !ts.isIdentifier(node) &&
      !ts.isBinaryExpression(node) &&
      !ts.isElementAccessExpression(node) &&
      !ts.isPropertyAccessExpression(node) &&
      node.kind !== ts.SyntaxKind.TrueKeyword &&
      node.kind !== ts.SyntaxKind.FalseKeyword
    )
      return primitive(node);
    const type = checker.getTypeAtLocation(node);
    const flags = (nullable ? checker.getNonNullableType(type) : type).flags;
    if (flags & ts.TypeFlags.BooleanLike) return "boolean";
    if (flags & ts.TypeFlags.NumberLike) return "number";
    if (flags & ts.TypeFlags.BigIntLike) return "bigint";
    if (flags & ts.TypeFlags.StringLike) return "string";
    return "unknown";
  };
}

function matchRange(line: number, ranges?: Range[]) {
  return ranges === undefined || ranges.some((r) => r.start <= line && line <= r.end);
}

export function candidatesFor(file: string, text: string, ranges?: Range[]): Candidate[] {
  const headers = ts.getLeadingCommentRanges(text, 0) ?? [];
  if (
    headers.some((h) =>
      /(?:@generated\b|automatically generated|do not edit)/i.test(text.slice(h.pos, h.end)),
    )
  )
    return [];
  const source = parse(file, text);
  const fileSha256 = hash(text);
  const list: Candidate[] = [];
  let resolveType: ReturnType<typeof operandTypes> | undefined;
  function typedToken(token: ts.Node) {
    return (
      /\.[cm]?tsx?$/i.test(file) &&
      matchRange(source.getLineAndCharacterOfPosition(token.getStart(source)).line + 1, ranges)
    );
  }
  function emit(token: ts.Node, expression: ts.Expression, operandType: Operand) {
    const start = token.getStart(source);
    const end = token.getEnd();
    const pos = source.getLineAndCharacterOfPosition(start);
    if (!matchRange(pos.line + 1, ranges)) return;
    const from = text.slice(start, end);
    const to = replacements.get(from);
    if (!to) return;
    // Do not join slash tokens into comments or concatenate unary signs into ++/--.
    if ((to === "*" || to === "/") && /[*/]/.test(text[end] ?? "")) return;
    if ((to === "+" || to === "-") && (text[start - 1] === to || text[end] === to)) return;
    list.push({
      id: `M-${digest([file, fileSha256, start, end, from, to]).slice(0, 16)}`,
      file,
      fileSha256,
      operator: family(from),
      from,
      to,
      start,
      end,
      line: pos.line + 1,
      column: pos.character + 1,
      endColumn: pos.character + 1 + from.length,
      context: ts.SyntaxKind[expression.parent.kind] ?? "other",
      operandType,
      callable: callable(expression),
    });
  }
  function visit(n: ts.Node) {
    if (
      ts.isTypeNode(n) ||
      ts.isInterfaceDeclaration(n) ||
      ts.isEnumDeclaration(n) ||
      ts.isImportDeclaration(n) ||
      ts.isExportDeclaration(n) ||
      ts.isJSDoc(n) ||
      ts.isModuleDeclaration(n) ||
      (ts.canHaveModifiers(n) &&
        ts.getModifiers(n)?.some((m) => m.kind === ts.SyntaxKind.DeclareKeyword))
    )
      return;
    if (ts.isBinaryExpression(n)) {
      const op = n.operatorToken.getText(source);
      if (replacements.has(op) && typedToken(n.operatorToken)) {
        resolveType ??= operandTypes(source);
        const a = resolveType(n.left, op === "??"),
          b = resolveType(n.right);
        emit(n.operatorToken, n, a === b ? a : "unknown");
      } else {
        const a = primitive(n.left),
          b = primitive(n.right);
        emit(n.operatorToken, n, a === b ? a : "unknown");
      }
    } else if (
      ts.isCallExpression(n) &&
      ts.isPropertyAccessExpression(n.expression) &&
      ["floor", "ceil", "round"].includes(n.expression.name.text) &&
      typedToken(n.expression.name)
    ) {
      resolveType ??= operandTypes(source);
      if (resolveType(n) === "number") emit(n.expression.name, n, "number");
    } else if (n.kind === ts.SyntaxKind.TrueKeyword || n.kind === ts.SyntaxKind.FalseKeyword)
      emit(n, n as ts.Expression, "unknown");
    ts.forEachChild(n, visit);
  }
  visit(source);
  return list.sort((a, b) => a.start - b.start);
}

export function mutate(snap: Snapshot, c: Candidate): Map<string, string> {
  const source = snap.files.get(c.file)?.toString("utf8");
  if (
    !source ||
    hash(source) !== c.fileSha256 ||
    source.slice(c.start, c.end) !== c.from ||
    replacements.get(c.from) !== c.to
  )
    throw new Error("Mutation no longer matches its source. Recompute the candidate list.");
  return new Map([[c.file, source.slice(0, c.start) + c.to + source.slice(c.end)]]);
}

export function scan(
  pair: Pair,
  config: Config,
  onlyDiff: boolean,
  expired: () => boolean = () => false,
) {
  const changes: Change[] = diff(pair, config);
  const hunks = new Map(changes.map((row) => [row.file, row.added]));
  const list: Candidate[] = [];
  const skipped: string[] = [];
  const files: string[] = [];
  let scanned = 0,
    partial = false;
  for (const file of [...pair.head.files.keys()].sort()) {
    if (!sourceFile(file, config)) continue;
    const ranges = hunks.get(file);
    if (onlyDiff && !ranges?.length) continue;
    files.push(file);
    if (expired()) {
      partial = true;
      break;
    }
    const source = pair.head.files.get(file)?.toString("utf8");
    if (!source) continue;
    if (source.length > 2 * 1024 * 1024 || source.includes("\uFFFD") || source.includes("\0")) {
      skipped.push(file);
      continue;
    }
    const before = pair.base?.files.get(file)?.toString("utf8");
    scanned++;
    try {
      if (onlyDiff && before && tokens(file, source) === tokens(file, before)) continue;
      for (const candidate of candidatesFor(file, source, onlyDiff ? ranges : undefined)) {
        if (!config.extendedOperators) {
          if (["fallback", "rounding"].includes(candidate.operator)) continue;
          if (candidate.operandType === "boolean") candidate.operandType = "unknown";
        }
        list.push(candidate);
      }
    } catch {
      skipped.push(file);
    }
  }
  return { changes, scanned, skipped, list, partial, files };
}
