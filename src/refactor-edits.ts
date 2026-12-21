import ts from "typescript";

export type Edit = {
  kind: "conditional-return" | "expand-conditional" | "expand-arrow" | "revision";
  line: number | null;
  endLine: number | null;
  target: string | null;
  start: number;
  end: number;
  replacement: string;
};

function returned(node: ts.Statement) {
  const stmt = ts.isBlock(node) && node.statements.length === 1 ? node.statements[0] : node;
  return stmt && ts.isReturnStatement(stmt) ? stmt.expression : undefined;
}

// Only rewrite a whole return or a concise arrow body. Never descend into
// nested scopes, reorder operands or duplicate an expression.
export function edits(file: string, text: string, targets: Set<string>) {
  const tree = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true);
  const found: Edit[] = [];
  if ((tree as ts.SourceFile & { parseDiagnostics?: ts.Diagnostic[] }).parseDiagnostics?.length)
    return found;
  function inspect(target: string, body: ts.ConciseBody) {
    if (!targets.has(target)) return;
    function add(node: ts.Node, kind: Edit["kind"], replacement: string) {
      const start = node.getStart(tree);
      found.push({
        kind,
        target,
        start,
        end: node.end,
        replacement,
        line: tree.getLineAndCharacterOfPosition(start).line + 1,
        endLine: tree.getLineAndCharacterOfPosition(node.end - 1).line + 1,
      });
    }
    if (!ts.isBlock(body)) {
      add(body, "expand-arrow", `{ return (${body.getText(tree)}); }`);
      return;
    }
    for (const stmt of body.statements) {
      if (ts.isIfStatement(stmt) && stmt.elseStatement) {
        const yes = returned(stmt.thenStatement),
          no = returned(stmt.elseStatement);
        if (yes && no)
          add(
            stmt,
            "conditional-return",
            `return (${stmt.expression.getText(tree)}) ? (${yes.getText(tree)}) : (${no.getText(tree)});`,
          );
      }
      if (
        ts.isReturnStatement(stmt) &&
        stmt.expression &&
        ts.isConditionalExpression(stmt.expression)
      ) {
        const e = stmt.expression;
        add(
          stmt,
          "expand-conditional",
          `if (${e.condition.getText(tree)}) { return (${e.whenTrue.getText(tree)}); } else { return (${e.whenFalse.getText(tree)}); }`,
        );
      }
    }
  }
  for (const stmt of tree.statements) {
    if (
      !ts.canHaveModifiers(stmt) ||
      !ts.getModifiers(stmt)?.some((m) => m.kind === ts.SyntaxKind.ExportKeyword)
    )
      continue;
    if (ts.isFunctionDeclaration(stmt) && stmt.body && !stmt.asteriskToken) {
      const name = stmt.modifiers?.some((m) => m.kind === ts.SyntaxKind.DefaultKeyword)
        ? "default"
        : stmt.name?.text;
      if (name) inspect(name, stmt.body);
    }
    if (ts.isVariableStatement(stmt) && stmt.declarationList.flags & ts.NodeFlags.Const) {
      for (const decl of stmt.declarationList.declarations) {
        if (ts.isIdentifier(decl.name) && decl.initializer && ts.isArrowFunction(decl.initializer))
          inspect(decl.name.text, decl.initializer.body);
      }
    }
  }
  return found;
}
