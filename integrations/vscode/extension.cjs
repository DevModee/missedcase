const { execFile } = require("node:child_process");
const { createHash } = require("node:crypto");
const { readFile, realpath, stat } = require("node:fs/promises");
const { isAbsolute, join, relative, sep } = require("node:path");
const { promisify } = require("node:util");

async function matches(root, candidate) {
  if (
    !candidate.file ||
    candidate.file.split("/").some((p) => !p || p === "." || p === ".." || /[\\:]/.test(p))
  )
    return false;
  const path = join(root, candidate.file);
  try {
    const rel = relative(root, await realpath(path));
    if (!rel || isAbsolute(rel) || rel.split(sep)[0] === "..") return false;
    const info = await stat(path);
    if (!info.isFile() || info.size > 128 * 1024 * 1024) return false;
    const text = await readFile(path, "utf8");
    const hash = (value) => createHash("sha256").update(value).digest("hex");
    return (
      hash(text) === candidate.fileSha256 ||
      hash(text.replaceAll("\r\n", "\n")) === candidate.fileSha256
    );
  } catch {
    return false;
  }
}

async function inspect(folder) {
  const root = await realpath(folder);
  const cli = join(root, "node_modules", "missedcase", "dist", "cli.js");
  const { stdout } = await promisify(execFile)("node", [cli, "report", "--json"], {
    cwd: root,
    timeout: 15000,
    maxBuffer: 32 * 1024 * 1024,
    windowsHide: true,
  });
  const report = JSON.parse(stdout);
  if (report.schemaVersion !== 1 || !/^MC-[A-F0-9]{20}$/.test(report.id))
    throw Error("Unknown report");
  const checked = new Map();
  const files = new Map();
  let skipped = 0;
  for (const { candidate, status, detectedBy } of report.mutation?.results ?? []) {
    if (status !== "survived") continue;
    const key = JSON.stringify([candidate.file, candidate.fileSha256]);
    if (!checked.has(key)) checked.set(key, await matches(root, candidate));
    if (!checked.get(key)) {
      skipped++;
      continue;
    }
    const items = files.get(candidate.file) ?? [];
    items.push({
      line: candidate.line - 1,
      start: candidate.column - 1,
      end: candidate.endColumn - 1,
      id: candidate.id,
      detectedBy,
      message:
        "Original suite missed " +
        candidate.from +
        " → " +
        candidate.to +
        ". " +
        (detectedBy ? `Caught by ${detectedBy}.` : "Review the expected behavior."),
    });
    files.set(candidate.file, items);
  }
  return { files, skipped, id: report.id, status: report.status, hasMutations: !!report.mutation };
}

function activate(context) {
  const vscode = require("vscode");
  const { workspace, window, commands, languages, DiagnosticSeverity } = vscode;
  const collection = languages.createDiagnosticCollection("MissedCase");
  let revision = 0;
  context.subscriptions.push(
    collection,
    workspace.onDidChangeTextDocument(({ document }) => {
      revision++;
      collection.delete(document.uri);
    }),
    commands.registerCommand("missedcase.inspect", async () => {
      if (!workspace.isTrusted) return;
      const roots = workspace.workspaceFolders ?? [];
      if (!roots.length) return window.showWarningMessage("Open a trusted project folder first.");
      const folder = roots.length === 1 ? roots[0] : await window.showWorkspaceFolderPick();
      if (folder?.uri.scheme !== "file") return;
      const current = ++revision;
      collection.clear();
      try {
        const report = await inspect(folder.uri.fsPath);
        if (current !== revision)
          return window.showWarningMessage("Workspace changed. Inspect the report again.");
        let shown = 0;
        for (const [file, items] of report.files) {
          const uri = vscode.Uri.joinPath(folder.uri, file);
          if (
            workspace.textDocuments.some(
              (doc) => doc.isDirty && doc.uri.toString() === uri.toString(),
            )
          ) {
            report.skipped += items.length;
            continue;
          }
          collection.set(
            uri,
            items.map((item) => {
              const range = new vscode.Range(item.line, item.start, item.line, item.end);
              const diagnostic = new vscode.Diagnostic(
                range,
                item.message,
                item.detectedBy ? DiagnosticSeverity.Information : DiagnosticSeverity.Warning,
              );
              diagnostic.source = "MissedCase";
              diagnostic.code = item.id;
              return diagnostic;
            }),
          );
          shown += items.length;
        }
        if (shown) await commands.executeCommand("workbench.actions.view.problems");
        const result = report.hasMutations
          ? `${shown} survivors shown, ${report.skipped} skipped.`
          : "No mutation results.";
        void window.showInformationMessage(`${report.id} (${report.status}). ${result}`);
      } catch {
        void window.showErrorMessage(
          "Could not read the MissedCase report. Verify Node and run node node_modules/missedcase/dist/cli.js report --json at the project root.",
        );
      }
    }),
  );
}
module.exports = { activate, inspect };
