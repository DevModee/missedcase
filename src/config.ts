import { existsSync } from "node:fs";
import { matchesGlob } from "node:path";
import { z } from "zod";
import { limitsSchema, profileSchema } from "./budget.js";
import { caseSchema, fileSchema, idSchema, probeSchema } from "./contracts.js";
import { validRef } from "./git.js";
import { propertySchema } from "./properties.js";
import { assertPublicData, createFile, digest, inside, projectFile, readJson } from "./safety.js";
import { visualSchema } from "./visual.js";

export const configFile = "missedcase.json";
const glob = z
  .string()
  .min(1)
  .max(256)
  .refine(
    (p) => !p.startsWith("/") && !p.includes("..") && !/[\\:\p{Cc}]/u.test(p),
    "Use forward slashes and project-relative globs.",
  );
export const fileRules = z
  .array(
    z.strictObject({
      pattern: glob,
      minScore: z.number().min(0).max(100),
      maxSurvivors: z.int().nonnegative().optional(),
    }),
  )
  .min(1)
  .max(64);
const patterns = z.array(glob).min(1).max(64);
export const testGlobs = [
  "**/*.{test,spec}.{js,ts,mjs,mts,cjs,cts,jsx,tsx}",
  "**/{test,tests}/**/test-*.{js,mjs,cjs,ts}",
];
export const suiteSchema = z.discriminatedUnion("runner", [
  z.strictObject({
    runner: z.enum(["node", "vitest", "jest"]),
    files: patterns.default(testGlobs),
  }),
  z.strictObject({ runner: z.literal("probe"), tests: z.array(probeSchema).min(1).max(250) }),
]);
export type Suite = z.infer<typeof suiteSchema>;
export const reviewSchema = z.strictObject({
  source: fileSchema,
  interface: z.string().min(1).max(2048),
  isolation: z.enum(["shared", "contract-only", "unknown"]).default("unknown"),
  seen: z
    .array(z.enum(["spec", "interface", "implementation", "tests", "history", "patch"]))
    .min(1)
    .max(6),
});
const role = z.strictObject({
  role: z.enum(["implementer", "test-author", "verifier"]),
  model: z.string().regex(/^[\w./-]{1,80}$/),
  version: z.string().regex(/^[\w.+-]{1,48}$/),
  phase: idSchema,
});
export const agentsSchema = z.strictObject({
  consent: z.literal(true),
  participants: z.array(role).min(1).max(12),
});
const domain = z.strictObject({
  case: idSchema,
  inputs: z.array(z.array(z.json()).max(32)).min(1).max(128),
  scope: z.enum(["sample", "complete"]).default("sample"),
  justification: z.string().trim().min(1).max(1024),
});
const configBase = z.strictObject({
  $schema: z.string().max(512).optional(),
  version: z.literal(1),
  extendedOperators: z.boolean().optional(),
  base: z.string().refine(validRef).optional(),
  profile: profileSchema.default("standard"),
  seed: z.int().min(1).max(2147483647).default(42),
  clock: z.iso.datetime().optional(),
  dependencies: z.enum(["local", "none"]).default("local"),
  include: patterns.default(["**/*.{js,ts,cjs,cts,mjs,mts,jsx,tsx}"]),
  exclude: z.array(glob).max(64).default([]),
  cases: z.array(caseSchema).max(100).default([]),
  review: reviewSchema.optional(),
  suite: suiteSchema.optional(),
  properties: z.array(propertySchema).max(32).default([]),
  domains: z.array(domain).max(32).default([]),
  visual: visualSchema.optional(),
  limits: limitsSchema.partial().optional(),
  fileThresholds: fileRules.optional(),
  minScore: z.number().min(0).max(100).optional(),
  strategy: z.enum(["generic", "history"]).default("generic"),
  agents: agentsSchema.optional(),
});
export const configSchema = configBase.superRefine((config, ctx) => {
  const ids = new Set<string>();
  for (const item of [
    ...config.cases,
    ...config.properties,
    ...(config.suite?.runner === "probe" ? config.suite.tests : []),
  ]) {
    if (ids.has(item.id))
      ctx.addIssue({ code: "custom", message: "Each case, property and probe needs a unique ID." });
    ids.add(item.id);
  }
  for (const domain of config.domains) {
    const c = config.cases.find((c) => c.id === domain.case);
    if (
      !c ||
      !("args" in c) ||
      c.observe !== undefined ||
      new Set(domain.inputs.map(digest)).size !== domain.inputs.length ||
      !domain.inputs.some((a) => digest(a) === digest(c.args)) ||
      (domain.scope === "complete" &&
        !domain.inputs.some((a) => digest(a) === digest(c.control.args)))
    ) {
      ctx.addIssue({
        code: "custom",
        path: ["domains"],
        message:
          "Use distinct inputs for an export case, including the case itself and its control in complete domains.",
      });
    }
  }
  if (new Set(config.domains.map((d) => d.case)).size !== config.domains.length)
    ctx.addIssue({ code: "custom", path: ["domains"], message: "Use only one domain per case." });
  if (
    config.dependencies === "none" &&
    (config.suite?.runner === "vitest" ||
      config.suite?.runner === "jest" ||
      config.cases.some((c) => "runner" in c && (c.runner === "vitest" || c.runner === "jest")))
  ) {
    ctx.addIssue({
      code: "custom",
      path: ["dependencies"],
      message: "Use local dependencies for Vitest or Jest.",
    });
  }
  if (
    config.review?.isolation === "contract-only" &&
    config.review.seen.some((v) => v !== "spec" && v !== "interface")
  )
    ctx.addIssue({
      code: "custom",
      path: ["review"],
      message: "Use shared isolation when code, tests or history were visible.",
    });
});
export type Config = z.infer<typeof configSchema>;

export function loadConfig(root: string, file = configFile): Config {
  if (!projectFile(file) || !file.endsWith(".json"))
    throw new Error("Choose a relative project JSON file for --config.");
  if (!existsSync(inside(root, file)))
    throw new Error(
      `No ${file} found. Run missedcase init or pass --config with an existing file.`,
    );
  const value = readJson(root, file);
  assertPublicData(value);
  const result = configSchema.safeParse(value);
  if (!result.success) {
    const issue = result.error.issues[0];
    const field = issue?.path.join(".") || "configuration";
    const detail =
      issue?.code === "custom"
        ? issue.message
        : "Check field names, types and required fields against the configuration schema.";
    throw new Error(`Invalid ${field} in ${file}. ${detail}`);
  }
  return result.data;
}

export function detectRunner(root: string): "node" | "vitest" | "jest" {
  if (!existsSync(inside(root, "package.json"))) return "node";
  const manifest = z
    .object({
      dependencies: z.record(z.string(), z.unknown()).optional(),
      devDependencies: z.record(z.string(), z.unknown()).optional(),
    })
    .parse(readJson(root, "package.json"));
  const packages = { ...manifest.dependencies, ...manifest.devDependencies };
  return "vitest" in packages ? "vitest" : "jest" in packages ? "jest" : "node";
}

export function init(root: string, file = configFile) {
  if (!projectFile(file) || !file.endsWith(".json") || file === "package.json")
    throw new Error("Choose a project JSON path such as missedcase.json.");
  const config = {
    version: 1,
    suite: { runner: detectRunner(root), files: testGlobs },
    cases: [],
  };
  createFile(root, file, `${JSON.stringify(config, null, 2)}\n`);
  return config;
}

export function matches(file: string, globs: string[]): boolean {
  return globs.some((pattern) => matchesGlob(file, pattern));
}
