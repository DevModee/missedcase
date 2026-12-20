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
  ["+", "-"],
  ["-", "+"],
  ["*", "/"],
  ["/", "*"],
  ["true", "false"],
  ["false", "true"],
]);
const kind = z.enum(["boundary", "equality", "logical", "arithmetic", "boolean"]);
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
  operandType: z.enum(["number", "bigint", "string", "unknown"]),
  callable: z.string().nullable(),
});
export type Candidate = z.infer<typeof candidateSchema>;
type Operand = Candidate["operandType"];
function family(token: string): Candidate["operator"] {
  if (["<=", ">=", "<", ">"].includes(token)) return "boundary";
  if (["===", "!==", "==", "!="].includes(token)) return "equality";
  if (token === "&&" || token === "||") return "logical";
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
      const a = primitive(n.left),
        b = primitive(n.right);
      emit(n.operatorToken, n, a === b ? a : "unknown");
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
  let scanned = 0,
    partial = false;
  for (const file of [...pair.head.files.keys()].sort()) {
    if (!sourceFile(file, config)) continue;
    const ranges = hunks.get(file);
    if (onlyDiff && !ranges?.length) continue;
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
      list.push(...candidatesFor(file, source, onlyDiff ? ranges : undefined));
    } catch {
      skipped.push(file);
    }
  }
  return { changes, scanned, skipped, list, partial };
}
