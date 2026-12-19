import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { onTestFinished } from "vitest";

export function repo() {
  const root = mkdtempSync(join(tmpdir(), "MissedCase fixture "));
  onTestFinished(() => rmSync(root, { recursive: true, force: true, maxRetries: 4 }));
  function git(...args: string[]) {
    return execFileSync(
      "git",
      [
        "-c",
        "core.hooksPath=none",
        "-c",
        "commit.gpgsign=false",
        "-c",
        "core.autocrlf=false",
        "-c",
        "user.name=Test Fixture",
        "-c",
        "user.email=test@example.invalid",
        ...args,
      ],
      { cwd: root, encoding: "utf8", windowsHide: true, stdio: ["ignore", "pipe", "pipe"] },
    ).trim();
  }
  git("init", "--quiet", "-b", "main");
  function put(name: string, data: string) {
    const file = join(root, name);
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, data);
  }
  function commit(files: Record<string, string>, subject = "Update fixture") {
    for (const [name, data] of Object.entries(files)) put(name, data);
    git("add", "--", ...Object.keys(files));
    git("commit", "-qm", subject);
    return git("rev-parse", "HEAD");
  }
  return { root, git, put, commit };
}
