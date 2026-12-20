import { lstatSync, readFileSync, realpathSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { z } from "zod";
import { digest, hash, inside, projectFile } from "../safety.js";
import { marker } from "./node-reporter.js";

export type Run = (
  args: string[],
  env?: Record<string, string>,
) => Promise<{ code: number | null; timedOut: boolean; stdout: string; stderr: string }>;

const fingerprint = z.string().regex(/^[0-9a-f]{64}$/);
const counts = {
  total: z.int().nonnegative(),
  passed: z.int().nonnegative(),
  skipped: z.int().nonnegative(),
  failedTests: z.array(fingerprint),
};
const frameSchema = z.strictObject({
  ...counts,
  files: fingerprint,
  discovery: fingerprint,
  errors: z.int().nonnegative(),
  matches: z.array(z.enum(["passed", "failed", "skipped", "error"])),
});
export const suiteOutcomeSchema = z.strictObject({
  ...counts,
  discovery: fingerprint.nullable(),
  status: z.enum(["passed", "failed", "error", "timeout"]),
  reason: z.string(),
  failed: z.int().nonnegative(),
});
export type SuiteOutcome = z.infer<typeof suiteOutcomeSchema>;

function problem(reason: string, status: "error" | "timeout" = "error"): SuiteOutcome {
  return {
    status,
    reason,
    discovery: null,
    total: 0,
    passed: 0,
    failed: 0,
    skipped: 0,
    failedTests: [],
  };
}

function decode(stdout: string) {
  const lines = stdout.split(/\r?\n/).filter((line) => line.startsWith(marker));
  if (lines.length !== 1 || !lines[0]) return;
  try {
    return frameSchema.safeParse(JSON.parse(lines[0].slice(marker.length))).data;
  } catch {
    return;
  }
}

function command(
  cwd: string,
  runner: "node" | "vitest" | "jest",
  files: string[],
  seed: number,
): string[] | undefined {
  const ext = import.meta.url.endsWith(".ts") ? "ts" : "js";
  const reporter = new URL(`./${runner}-reporter.${ext}`, import.meta.url);
  if (runner === "node") {
    return ["--test", "--test-concurrency=1", `--test-reporter=${reporter.href}`, "--", ...files];
  }
  if (runner === "jest") {
    const root = join(cwd, "node_modules", "jest");
    const manifest = JSON.parse(readFileSync(join(root, "package.json"), "utf8"));
    if (manifest.name !== "jest" || !/^30\./.test(manifest.version)) return;
    return [
      join(root, "bin", "jest.js"),
      `--reporters=${fileURLToPath(reporter)}`,
      `--seed=${seed}`,
      "--ci",
      "--runInBand",
      "--maxConcurrency=1",
      "--no-watch",
      "--no-watchAll",
      "--no-cache",
      "--no-coverage",
      "--no-updateSnapshot",
      "--no-passWithNoTests",
      "--silent",
      "--no-colors",
      "--runTestsByPath",
      ...files.map((file) => join(cwd, file)),
    ];
  }
  const root = join(cwd, "node_modules", "vitest");
  const manifest = JSON.parse(readFileSync(join(root, "package.json"), "utf8"));
  if (manifest.name !== "vitest" || !/^5\./.test(manifest.version)) return;
  return [
    join(root, "vitest.mjs"),
    "run",
    `--reporter=${fileURLToPath(reporter)}`,
    "--pool=threads",
    "--maxWorkers=1",
    "--maxConcurrency=1",
    "--no-file-parallelism",
    "--isolate",
    "--retry=0",
    "--repeats=0",
    "--bail=0",
    "--update=none",
    "--no-allow-only",
    "--no-cache",
    "--no-fs-module-cache",
    "--configLoader=runner",
    "--no-coverage",
    "--no-open",
    "--no-browser",
    "--no-api",
    "--no-ui",
    "--no-watch",
    "--no-typecheck",
    "--no-passWithNoTests",
    "--no-color",
    "--silent=true",
    ...files.map((file) => join(cwd, file)),
  ];
}

/** Run explicit test files in a trusted, disposable snapshot. No project shell commands. */
export async function runSuite(
  cwd: string,
  runner: "node" | "vitest" | "jest",
  files: string[],
  run: Run,
  assertion?: string,
  seed = 42,
): Promise<SuiteOutcome> {
  try {
    if (
      !files.length ||
      files.some(
        (file) =>
          !projectFile(file) ||
          !/\.[cm]?[jt]sx?$/i.test(file) ||
          !lstatSync(inside(cwd, file), { throwIfNoEntry: false })?.isFile(),
      ) ||
      new Set(files).size !== files.length
    ) {
      return problem(
        "Choose distinct, existing JavaScript or TypeScript test files inside the project.",
      );
    }
  } catch {
    return problem("Cannot inspect the tests. Check permissions and remove links from test paths.");
  }
  let args: string[] | undefined;
  try {
    args = command(realpathSync.native(cwd), runner, files, seed);
  } catch {
    args = undefined;
  }
  if (!args && runner === "jest")
    return problem("Install Jest 30 in the project before using the Jest adapter.");
  if (!args) return problem("Install Vitest 5 in the project before using the Vitest adapter.");
  const result = await run(args, {
    CI: "true",
    MISSEDCASE_ASSERTION: assertion === undefined ? "" : hash(assertion),
  });
  if (result.timedOut)
    return problem("Suite timed out. Narrow its scope or increase the timeout.", "timeout");
  const frame = decode(result.stdout);
  if (!frame || frame.files !== digest([...files].sort())) {
    return problem(
      "Incomplete test discovery. Check file filters, runner setup and module imports.",
    );
  }
  const { total, passed, skipped, failedTests, matches, errors } = frame;
  const failed = failedTests.length;
  const outcome = (status: SuiteOutcome["status"], reason: string): SuiteOutcome => ({
    status,
    reason,
    total,
    passed,
    failed: status === "failed" ? failed : 0,
    skipped,
    discovery: frame.discovery,
    failedTests: status === "failed" ? failedTests : [],
  });
  if (errors || total !== passed + skipped + failed || result.code !== (failed ? 1 : 0)) {
    return outcome(
      "error",
      "Unverified failure. Check imports, hooks, retries and non-assertion errors.",
    );
  }
  if (assertion !== undefined) {
    if (matches.length !== 1 || matches[0] === "skipped" || matches[0] === "error") {
      return outcome(
        "error",
        "Run exactly one test with the configured title. Check skips and duplicates.",
      );
    }
    if (failed !== (matches[0] === "failed" ? 1 : 0)) {
      return outcome(
        "error",
        "A different test failed. Isolate the configured assertion and rerun.",
      );
    }
  }
  if (!passed && !failed)
    return outcome("error", "No test ran. Remove skips or choose a different test file.");
  return failed
    ? outcome("failed", "Test assertion failed. Inspect the selected test at this revision.")
    : outcome("passed", "Selected tests passed.");
}
