import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { z } from "zod";
import { runSuite, type SuiteOutcome } from "./adapters/suite.js";
import type { Budget } from "./budget.js";
import type { Config } from "./config.js";
import type { Json } from "./contracts.js";
import type { Pair, Snapshot } from "./git.js";
import { type Overlay, runNode, withCopy } from "./isolation.js";
import { propertyResultSchema } from "./properties.js";
import { assertPublicData, digest, readJson } from "./safety.js";
import type { Request } from "./worker.js";

export const attemptSchema = z.strictObject({
  phase: z.string(),
  tree: z.string(),
  revision: z.string(),
  overlaySha256: z.string().nullable(),
  argv: z.array(z.string()),
  exitCode: z.int().nullable(),
  durationMs: z.int().nonnegative(),
  status: z.string(),
  reason: z.string(),
  evidenceSha256: z.string().nullable(),
});
export type Attempt = z.infer<typeof attemptSchema>;
const responseSchema = z.discriminatedUnion("kind", [
  z.strictObject({ kind: z.literal("observe"), values: z.array(z.json()) }),
  z.strictObject({ kind: z.literal("generate"), result: propertyResultSchema }),
  z.strictObject({
    kind: z.literal("example"),
    status: z.enum(["passed", "failed", "discarded", "error"]),
  }),
  z.strictObject({ kind: z.literal("error"), reason: z.string().max(240) }),
  z.strictObject({ kind: z.literal("timeout"), reason: z.string().max(240) }),
]);
const frame = z.strictObject({ data: responseSchema, peakKiB: z.int().nonnegative() });
export type Response = z.infer<typeof responseSchema>;
export type Call = {
  module: string;
  export: string;
  args: Json[];
  observe?: import("./contracts.js").Direct["observe"];
};

const workerPath = fileURLToPath(
  new URL(import.meta.url.endsWith(".ts") ? "../dist/worker.js" : "./worker.js", import.meta.url),
);

// The built-in permission model limits accidental writes in pure probes. It is not a sandbox.
function workerArgs(cwd: string, root: string, deps: string, coverage: boolean) {
  const libs = ["fast-check", "zod"].map((name) => {
    const path = fileURLToPath(import.meta.resolve(name));
    const end = path.lastIndexOf("node_modules");
    return end < 0 ? dirname(path) : path.slice(0, end + "node_modules".length);
  });
  const allowed = new Set([
    cwd,
    dirname(workerPath),
    ...libs,
    ...(deps === "local" ? [join(root, "node_modules")] : []),
  ]);
  return [
    "--permission",
    ...Array.from(allowed, (p) => `--allow-fs-read=${p}`),
    `--allow-fs-write=${join(cwd, ".missedcase-runtime")}`,
    ...(coverage ? ["--allow-inspector"] : []),
    workerPath,
  ];
}
export class Session {
  attempts: Attempt[] = [];
  constructor(
    readonly pair: Pair,
    readonly config: Config,
    readonly budget: Budget,
  ) {}

  private record(
    snap: Snapshot,
    overlay: Overlay,
    phase: string,
    argv: string[],
    exitCode: number | null,
    start: number,
    status: string,
    reason: string,
    result: unknown,
  ) {
    const overlaySha256 = overlay.size
      ? digest([...overlay].map(([k, v]) => [k, digest(v.toString())]))
      : null;
    this.attempts.push({
      phase,
      tree: snap.tree,
      revision: snap.revision,
      overlaySha256,
      argv,
      exitCode,
      durationMs: Math.round(performance.now() - start),
      status,
      reason,
      evidenceSha256: digest(result),
    });
  }

  async request(
    snap: Snapshot,
    task: Request,
    phase: string,
    overlay: Overlay = new Map(),
    inspect?: (cwd: string, dir: string) => void,
  ): Promise<Response> {
    if (!this.budget.canRun(phase))
      return { kind: "timeout", reason: "Budget exhausted. Narrow the check or raise the limit." };
    const start = performance.now();
    return withCopy(this.pair.root, snap, overlay, this.config.dependencies, async (cwd) => {
      const coverage = join(cwd, ".missedcase-runtime", "coverage");
      const proc = await runNode(
        cwd,
        workerArgs(cwd, this.pair.root, this.config.dependencies, !!inspect),
        this.budget,
        this.config.seed,
        inspect ? { NODE_V8_COVERAGE: coverage } : {},
        JSON.stringify(task),
      );
      let data: Response;
      if (proc.timedOut)
        data = {
          kind: "timeout",
          reason: "Worker timed out. Check for loops or raise the process timeout.",
        };
      else {
        try {
          if (proc.code !== 0) throw new Error();
          const value = frame.parse(readJson(cwd, ".missedcase-runtime/result.json"));
          data = value.data;
          assertPublicData(data);
          this.budget.peakChildKiB = Math.max(this.budget.peakChildKiB, value.peakKiB);
          if (data.kind !== "error" && data.kind !== task.kind) throw new Error();
          if (
            data.kind === "observe" &&
            task.kind === "observe" &&
            data.values.length !== task.calls.length
          )
            throw new Error();
        } catch {
          data = {
            kind: "error",
            reason:
              "Worker returned incomplete evidence. Check runtime compatibility, input size and dependencies.",
          };
        }
      }
      if (inspect && data.kind === "observe") inspect(cwd, coverage);
      const status =
        data.kind === "observe"
          ? "observed"
          : data.kind === "generate"
            ? data.result.status
            : data.kind === "example"
              ? data.status
              : data.kind;
      this.record(
        snap,
        overlay,
        phase,
        [
          "node",
          `--random-seed=${this.config.seed}`,
          "--permission",
          "--allow-fs-read=<snapshot>",
          "--allow-fs-read=<runtime>",
          "--allow-fs-write=<runtime-output>",
          ...(inspect ? ["--allow-inspector"] : []),
          "<missedcase>/worker.js",
        ],
        proc.code,
        start,
        status,
        "reason" in data ? data.reason : "",
        data,
      );
      return data;
    });
  }

  observe(
    snap: Snapshot,
    calls: Call[],
    phase: string,
    overlay?: Overlay,
    inspect?: (cwd: string, dir: string) => void,
  ) {
    return this.request(
      snap,
      { kind: "observe", calls, clock: this.config.clock ?? null },
      phase,
      overlay,
      inspect,
    );
  }

  async suite(
    snap: Snapshot,
    runner: "node" | "vitest" | "jest",
    files: string[],
    phase: string,
    overlay: Overlay = new Map(),
    assertion?: string,
    inspect?: (cwd: string, dir: string) => void,
  ): Promise<SuiteOutcome> {
    if (!this.budget.canRun(phase))
      return {
        status: "timeout",
        reason: "Process budget exhausted. Narrow the suite or increase limits.",
        failedTests: [],
        discovery: null,
        failed: 0,
        passed: 0,
        skipped: 0,
        total: 0,
      };
    const start = performance.now();
    return withCopy(this.pair.root, snap, overlay, this.config.dependencies, async (cwd) => {
      const coverage = join(cwd, ".missedcase-runtime", "coverage");
      let argv: string[] = [];
      let code: number | null = null;
      const outcome = await runSuite(
        cwd,
        runner,
        files,
        async (args, env) => {
          argv = [
            "node",
            `--random-seed=${this.config.seed}`,
            ...args.map((a) => {
              if (a.startsWith("--test-reporter="))
                return "--test-reporter=<missedcase>/adapters/node-reporter.js";
              if (a.startsWith("--reporters="))
                return "--reporters=<missedcase>/adapters/jest-reporter.js";
              if (a.startsWith("--reporter="))
                return "--reporter=<missedcase>/adapters/vitest-reporter.js";
              return a.replace(`${cwd}/`, "").replace(`${cwd}\\`, "").replaceAll("\\", "/");
            }),
          ];
          const proc = await runNode(cwd, args, this.budget, this.config.seed, {
            ...env,
            ...(inspect ? { NODE_V8_COVERAGE: coverage } : {}),
          });
          code = proc.code;
          return proc;
        },
        assertion,
        this.config.seed,
      );
      if (inspect && outcome.status === "passed") inspect(cwd, coverage);
      this.record(snap, overlay, phase, argv, code, start, outcome.status, outcome.reason, outcome);
      return outcome;
    });
  }
}
