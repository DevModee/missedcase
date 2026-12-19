import { existsSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, expect, it } from "vitest";
import {
  assertPublicData,
  createFile,
  inside,
  projectFile,
  readJson,
  saveLocal,
} from "../../src/safety.js";

const roots: string[] = [];
function temp() {
  const dir = mkdtempSync(join(tmpdir(), "missedcase path "));
  roots.push(dir);
  return dir;
}
afterEach(() => {
  for (const dir of roots.splice(0)) rmSync(dir, { recursive: true, force: true });
});

it("rejects traversal, private files, device names and Git metadata on every OS", () => {
  for (const file of [
    "../x",
    "src/./x",
    "/tmp/x",
    "C:/foo",
    "x\\y",
    "src/.git/index",
    "dir/CON.js",
    ".env.test",
    "src/.npmrc",
    "token.pem",
    "-test",
    "node_modules/x",
    ".missedcase/x",
    "a:b",
    "x./file",
  ]) {
    expect(projectFile(file), file).toBe(false);
  }
  expect(projectFile("a path/λ.test.ts")).toBe(true);
});

it("rejects a redirected output directory before creating files", () => {
  const root = temp(),
    other = temp();
  symlinkSync(other, join(root, ".missedcase"), "junction");
  expect(() => saveLocal(root, "runs/example.json", {})).toThrow(/symlink/);
  expect(existsSync(join(other, "runs"))).toBe(false);
});

it("creates once and only replaces owned data", () => {
  const root = temp();
  createFile(root, "conf.json", "{}");
  expect(() => createFile(root, "conf.json", "false")).toThrow(/already exists/);
  expect(readJson(root, "conf.json")).toEqual({});
  saveLocal(root, "result.json", { a: 1 });
  saveLocal(root, "result.json", { a: 2 });
  expect(readJson(root, ".missedcase/result.json")).toEqual({ a: 2 });
  writeFileSync(inside(root, "bad.json"), "{");
  expect(() => readJson(root, "bad.json")).toThrow(/Invalid JSON/);
  expect(readFileSync(join(root, "conf.json"), "utf8")).toBe("{}");
});

it("rejects likely credentials and user paths in nested data", () => {
  expect(() => assertPublicData([{ apiKey: "example" }])).toThrow(/private/);
  expect(() => assertPublicData(["/home/example/project/config"])).toThrow(/private/);
  expect(() => assertPublicData({ args: ["18:00"], expected: true })).not.toThrow();
});
