import { readFileSync, writeFileSync } from "node:fs";
import { pathToFileURL } from "node:url";
import { isDeepStrictEqual } from "node:util";
import type { Json } from "./contracts.js";
import type { Property, PropertyResult } from "./properties.js";
import { assertPublicData, inside, projectFile } from "./safety.js";

type Target = { module: string; export: string };
type Task =
  | { kind: "observe"; calls: import("./session.js").Call[] }
  | { kind: "generate"; spec: Property; seed: number; iterations: number }
  | { kind: "example"; spec: Property; args: Json[]; check: number };
export type Request = Task & { clock: string | null };
export type Response =
  | { kind: "observe"; values: Json[] }
  | { kind: "generate"; result: PropertyResult }
  | { kind: "example"; status: "passed" | "failed" | "discarded" | "error" }
  | { kind: "error"; reason: string };

function fixedClock(iso: string) {
  const now = Date.parse(iso);
  const Native = Date;
  globalThis.Date = new Proxy(Native, {
    apply() {
      return new Native(now).toString();
    },
    construct(target, args, newTarget) {
      return Reflect.construct(target, args.length ? args : [now], newTarget);
    },
    get(target, key, receiver) {
      return key === "now" ? () => now : Reflect.get(target, key, receiver);
    },
  });
}

async function target(ref: Target) {
  if (!projectFile(ref.module)) throw new Error();
  const namespace = await import(pathToFileURL(inside(process.cwd(), ref.module)).href);
  const fn: unknown = Object.hasOwn(namespace, ref.export) ? namespace[ref.export] : undefined;
  if (typeof fn !== "function") throw new Error();
  return fn as (...args: unknown[]) => unknown;
}

async function perform(task: Request): Promise<Response> {
  if (task.clock) fixedClock(task.clock);
  if (task.kind === "observe") {
    const values: Json[] = [];
    for (const call of task.calls) {
      const fn = await target(call);
      let actual: unknown;
      try {
        actual = await fn(...call.args);
      } catch (error) {
        if (
          !call.observe ||
          call.observe === "numberKind" ||
          !(error instanceof Error) ||
          error.constructor !== { RangeError, TypeError, SyntaxError }[call.observe]
        )
          throw error;
        values.push(call.observe);
        continue;
      }
      if (call.observe === "numberKind") {
        if (typeof actual !== "number") throw new Error();
        values.push(
          Object.is(actual, -0) ? "-0" : Number.isFinite(actual) ? "finite" : String(actual),
        );
        continue;
      }
      if (call.observe) {
        values.push("returned");
        continue;
      }
      const encoded = JSON.stringify(actual);
      if (!encoded || encoded.length > 65536 || !isDeepStrictEqual(actual, JSON.parse(encoded)))
        return {
          kind: "error",
          reason:
            "The export returned a non-JSON or oversized value. Use a named assertion instead.",
        };
      assertPublicData(actual);
      values.push(JSON.parse(encoded));
    }
    return { kind: "observe", values };
  }
  const { runProperty, checkExample } = await import("./properties.js");
  const fn = await target(task.spec);
  if (task.kind === "generate")
    return {
      kind: "generate",
      result: await runProperty(task.spec, fn, task.seed, task.iterations),
    };
  return { kind: "example", status: await checkExample(task.spec, fn, task.args, task.check) };
}

const out = inside(process.cwd(), ".missedcase-runtime/result.json");
let data: Response;
try {
  const task: Request = JSON.parse(readFileSync(0, "utf8"));
  data = await perform(task);
  assertPublicData(data);
} catch {
  data = {
    kind: "error",
    reason:
      "The module could not load or a call threw. Check the export, dependencies, input domain and use synthetic data.",
  };
}
writeFileSync(out, JSON.stringify({ data, peakKiB: process.resourceUsage().maxRSS }), {
  flag: "wx",
  mode: 0o600,
});
