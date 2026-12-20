import { isDeepStrictEqual } from "node:util";
import { z } from "zod";
import { projectFile } from "./safety.js";

export const idSchema = z.string().regex(/^[A-Za-z][A-Za-z0-9_.-]{0,63}$/);
export const fileSchema = z
  .string()
  .min(1)
  .max(1024)
  .refine(projectFile, "Use a regular relative project file");
export const moduleSchema = fileSchema.refine(
  (s) => /\.[cm]?[jt]s$/.test(s),
  "Use a .js, .ts, .mjs, .cjs, .mts or .cts module",
);
const exportName = z.string().regex(/^[A-Za-z_$][A-Za-z0-9_$]*$/);
const argsSchema = z.array(z.json()).max(32);
const criterion = z.string().trim().min(1).max(2048);
const target = { module: moduleSchema, export: exportName };
const assertion = { args: argsSchema, expected: z.json() };
export const probeSchema = z.strictObject({ id: idSchema, ...target, ...assertion });
export const directSchema = z
  .strictObject({
    id: idSchema,
    ...target,
    args: argsSchema,
    observe: z.enum(["RangeError", "TypeError", "SyntaxError", "numberKind"]).optional(),
    expected: z.json().optional(),
    criterion: criterion.optional(),
    control: z.strictObject(assertion),
    ignoreFields: z.array(idSchema).max(20).default([]),
    intent: z.enum(["verify", "intentional", "compare"]).default("verify"),
    reference: z.strictObject(target).optional(),
    boundary: z.enum(["inclusive", "exclusive"]).optional(),
  })
  .superRefine((row, ctx) => {
    if (row.observe) {
      const allowed =
        row.observe === "numberKind"
          ? ["finite", "NaN", "Infinity", "-Infinity", "-0"]
          : ["returned", row.observe];
      if (
        row.ignoreFields.length ||
        row.intent === "compare" ||
        ![row.expected, row.control.expected].every(
          (value) => typeof value === "string" && allowed.includes(value),
        )
      ) {
        ctx.addIssue({
          code: "custom",
          message:
            "Provide explicit observed outcomes for both inputs. Choose " +
            allowed.join(", ") +
            ".",
        });
      }
    }
    if (row.intent !== "compare" && (row.expected === undefined || !row.criterion)) {
      ctx.addIssue({
        code: "custom",
        message: "Give both criterion and expected, or choose intent compare.",
      });
    }
    if (
      row.ignoreFields.length &&
      row.control.expected &&
      typeof row.control.expected === "object" &&
      !Array.isArray(row.control.expected) &&
      !fieldsRemain(row.control.expected, row.ignoreFields)
    )
      ctx.addIssue({
        code: "custom",
        path: ["ignoreFields"],
        message: "Keep an observable field in the control.",
      });
    if (row.intent === "compare" && row.expected !== undefined)
      ctx.addIssue({ code: "custom", message: "Choose intent verify for an expected output." });
    if (
      row.ignoreFields.length > 0 &&
      row.expected !== undefined &&
      !fieldsRemain(row.expected, row.ignoreFields)
    ) {
      ctx.addIssue({
        code: "custom",
        path: ["ignoreFields"],
        message: "Keep at least one observable, expected field.",
      });
    }
  });
export const namedSchema = z
  .strictObject({
    id: idSchema,
    criterion,
    module: fileSchema,
    runner: z.enum(["node", "vitest", "jest"]),
    test: fileSchema,
    assertion: z.string().trim().min(1).max(240),
    control: z.strictObject({ test: fileSchema, assertion: z.string().trim().min(1).max(240) }),
  })
  .refine(
    (c) => new Set([c.module, c.test, c.control.test].map((s) => s.toLowerCase())).size === 3,
    "Use separate module, control and assertion files.",
  );
export const caseSchema = z.union([directSchema, namedSchema]);
export type Contract = z.infer<typeof caseSchema>;
export type Direct = z.infer<typeof directSchema>;
export type Named = z.infer<typeof namedSchema>;
export type Probe = z.infer<typeof probeSchema>;
export type Json = z.infer<ReturnType<typeof z.json>>;

function fieldsRemain(value: Json, ignore: string[]): boolean {
  return (
    !!value &&
    typeof value === "object" &&
    !Array.isArray(value) &&
    Object.keys(value).some((k) => !ignore.includes(k))
  );
}
export function normalized(value: Json, ignore: string[]): Json {
  if (!ignore.length || !value || typeof value !== "object" || Array.isArray(value)) return value;
  return Object.fromEntries(Object.entries(value).filter(([k]) => !ignore.includes(k)));
}

export function agrees(actual: Json, expected: Json, ignore: string[] = []): boolean {
  return isDeepStrictEqual(normalized(actual, ignore), normalized(expected, ignore));
}

export const statusSchema = z.enum(["passed", "failed", "error", "timeout", "missing", "skipped"]);
export type Observation = z.infer<typeof statusSchema>;
export const verdictSchema = z.enum([
  "verified-fix",
  "regression",
  "persistent-failure",
  "passed-both",
  "difference",
  "intentional-change",
  "same",
  "candidate-only",
  "flaky",
  "inconclusive",
]);
export type Verdict = z.infer<typeof verdictSchema>;

export function decide(
  before: Observation,
  after: Observation,
  mode: Direct["intent"],
  same: boolean,
  unstable = false,
): Verdict {
  if (unstable) return "flaky";
  if (!["passed", "failed"].includes(before) || !["passed", "failed"].includes(after))
    return "inconclusive";
  if (mode === "compare") return same ? "same" : "difference";
  if (after === "failed") return before === "passed" ? "regression" : "persistent-failure";
  if (mode === "intentional" && !same) return "intentional-change";
  return before === "failed" ? "verified-fix" : "passed-both";
}
