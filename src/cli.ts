#!/usr/bin/env node
import { existsSync, mkdirSync, mkdtempSync } from "node:fs";
import { basename, join } from "node:path";
import { parseArgs } from "node:util";
import { type Limits, limitsSchema, profileSchema } from "./budget.js";
import { configFile, configSchema, init, loadConfig } from "./config.js";
import { check, type Options } from "./engine.js";
import { generate } from "./generate.js";
import { git, revision } from "./git.js";
import { history, learn } from "./history.js";
import { onStop, readEvent } from "./hook.js";
import { matrix } from "./matrix.js";
import { serve } from "./mcp.js";
import { cards, forget, remember } from "./memory.js";
import { metamorphic } from "./metamorphic.js";
import { mockAudit } from "./mock-audit.js";
import { postReview, prReview } from "./pr-review.js";
import { quality, qualityText } from "./quality.js";
import { refactors } from "./refactors.js";
import { regressions } from "./regressions.js";
import { replay } from "./replay.js";
import { persist, type Report, readReport, version } from "./report.js";
import { htmlReport, junit, markdown, terminal, writeCI } from "./reporters.js";
import { brief, reviewPlan } from "./review.js";
import {
  assertPublicData,
  inside,
  projectFile,
  publicMessage,
  readJson,
  saveLocal,
} from "./safety.js";
import { scanPlan } from "./scan.js";
import { stateful } from "./stateful.js";
import { runVisual } from "./visual.js";

const help = `MissedCase ${version}   Verify what the tests would catch.

Usage   missedcase <command> [options]

  init                     Create a new missedcase.json without overwriting
  matrix --config FILE     Check independent combinations without Git
  stateful --config FILE   Check sequences against a transition model
  metamorphic --config FILE  Compare outputs after transforming inputs
  mock-audit [--diff]      Find assertions on mocked calls
  quality [--diff]         Map survivors, refactor sensitivity and checks
  pr-review --base REF     Reproduce changed-line findings and preview comments
  post-review MC-<id> --repo OWNER/REPO --pr NUMBER
                           Send a verified local draft to GitHub
  regressions --base REF   Find previously detected mutations that now survive
  refactors [--base REF]   Review assertion failures after isolated rewrites
  scan                     Discover tests and check changed code without init
  generate MC-<id>         Print a verified node:test regression (--case ID)
  mcp                      Serve read-only report summaries over stdio
  doctor                   Check Git, the runtime, configuration and runner
  review [--freeze]        Show a requirements brief or pin the reviewed cases
  check [--diff]           Run the configured suite, cases and scoped mutations
  replay MC-<id> [--scan]  Repeat saved observations with trusted local adapters
  history                  Inspect Git clues and confirmed patterns
  history --learn REF --case ID
                           Validate one correction and its inverse
  memory [export]          List local cards or print the full JSON export
  memory forget REG-<id>   Remove one local regression card
  report [MC-<id>]         Read saved evidence (--format markdown|html|junit)
  visual                   Check the configured synthetic page with Playwright
  hook                     Accept a passive Stop event on standard input

Check options
  --incremental            Reuse eligible results from a trusted local report
  --base REF  --head REF   Resolve the merge base and candidate (default HEAD)
  --worktree               Include current uncommitted and untracked files
  --profile NAME           quick | standard | deep | local
  --strategy NAME          generic | history
  --timeout MS             Limit verification time in milliseconds
  --max-mutants N          Limit variants (0 disables mutation)
  --max-processes N        Limit adapter launches
  --max-iterations N       Limit input generation and domain checks
  --repetitions N          Run each check 2 to 10 times
  --seed N                 Fix the random seed
  --min-score PERCENT      Require an original-suite mutation score
  --ci                     Save a Markdown summary and JUnit results

Other options
  --config FILE  --json  --verbose  --no-color  --version  --help

Only run trusted projects. MissedCase executes local tests and dependencies.`;

const flag = { type: "boolean" } as const;
const value = { type: "string" } as const;
const options = {
  help: { ...flag, short: "h" },
  version: { ...flag, short: "v" },
  json: flag,
  verbose: flag,
  "no-color": flag,
  config: value,
  profile: value,
  base: value,
  head: value,
  worktree: flag,
  diff: flag,
  timeout: value,
  "max-mutants": value,
  "max-processes": value,
  "max-iterations": value,
  repetitions: value,
  seed: value,
  strategy: value,
  "min-score": value,
  ci: flag,
  freeze: flag,
  incremental: flag,
  scan: flag,
  format: value,
  case: value,
  learn: value,
  repo: value,
  pr: value,
  limit: value,
};
const checkFlags =
  "profile base head worktree diff timeout max-mutants max-processes max-iterations repetitions seed strategy min-score ci incremental";
const allowed: Record<string, string> = {
  init: "config",
  matrix: "config",
  stateful: "config",
  metamorphic: "config",
  "mock-audit": "config base head worktree diff",
  quality:
    "config base head worktree diff profile timeout max-mutants max-processes max-iterations repetitions seed strategy",
  "pr-review":
    "config base head profile timeout max-mutants max-processes max-iterations repetitions seed strategy",
  "post-review": "repo pr",
  regressions: "config base",
  refactors: "config base head worktree diff profile timeout max-mutants max-processes repetitions",
  generate: "config case scan",
  mcp: "",
  doctor: "config",
  review: "config freeze",
  check: `config ${checkFlags}`,
  scan: `config ${checkFlags}`,
  replay: "config scan",
  history: "config learn case limit head",
  memory: "",
  report: "format",
  visual: "config",
  hook: "config",
};
function parse(args: string[]) {
  try {
    return parseArgs({ args, options, strict: true, allowPositionals: true });
  } catch {
    throw new Error("Unknown option or missing value. Run missedcase --help for supported flags.");
  }
}
type Flags = ReturnType<typeof parse>["values"];
function numeric(key: string, input: string, min: number, max: number, integer = true) {
  const n = Number(input);
  if (
    !/^\d+(?:\.\d+)?$/.test(input) ||
    !Number.isFinite(n) ||
    n < min ||
    n > max ||
    (integer && !Number.isInteger(n))
  )
    throw new Error(
      `Invalid --${key}. Choose ${integer ? "an integer" : "a number"} from ${min} to ${max}.`,
    );
  return n;
}
function checkOptions(v: Flags): Options {
  const limits: Partial<Limits> = {};
  const map = {
    "max-mutants": "maxMutants",
    "max-processes": "maxProcesses",
    "max-iterations": "maxIterations",
    repetitions: "repetitions",
    timeout: "timeoutMs",
  } as const;
  for (const [flag, key] of Object.entries(map)) {
    const input = v[flag as keyof typeof map];
    const range = limitsSchema.shape[key];
    if (input !== undefined)
      limits[key] = numeric(flag, input, range.minValue ?? 0, range.maxValue ?? 100000);
  }
  if (v.profile && !profileSchema.safeParse(v.profile).success)
    throw new Error("Invalid profile. Choose quick, standard, deep or local.");
  if (v.strategy !== undefined && v.strategy !== "generic" && v.strategy !== "history")
    throw new Error("Invalid strategy. Choose generic or history.");
  return {
    limits,
    base: v.base,
    head: v.head,
    worktree: v.worktree,
    diff: v.diff ?? v.base !== undefined,
    profile: profileSchema.optional().parse(v.profile),
    strategy: v.strategy,
    minScore:
      v["min-score"] === undefined
        ? undefined
        : numeric("min-score", v["min-score"], 0, 100, false),
    seed: v.seed === undefined ? undefined : numeric("seed", v.seed, 1, 2147483647),
  };
}

function doctor(root: string, file: string) {
  const checks: { name: string; ok: boolean; detail: string }[] = [];
  function inspect(name: string, fn: () => string) {
    try {
      checks.push({ name, ok: true, detail: fn() });
    } catch (error) {
      checks.push({ name, ok: false, detail: publicMessage(error) });
    }
  }
  inspect("Node", () => {
    const [major = 0, minor = 0] = process.versions.node.split(".").map(Number);
    if (major < 24 || (major === 24 && minor < 12))
      throw new Error("Install Node.js 24.12 or later.");
    return process.version;
  });
  inspect("Git", () => {
    if (git(root, ["rev-parse", "--show-prefix"]).toString().trim())
      throw new Error("Run MissedCase at the repository root.");
    return `${git(root, ["--version"]).toString().trim()} · ${revision(root, "HEAD").slice(0, 12)}`;
  });
  let c: ReturnType<typeof loadConfig> | undefined;
  try {
    c = loadConfig(root, file);
    checks.push({
      name: "Configuration",
      ok: true,
      detail: `${file} · ${c.cases.length} cases · ${c.properties.length} properties`,
    });
  } catch (error) {
    checks.push({ name: "Configuration", ok: false, detail: publicMessage(error) });
  }
  if (c) {
    const base = c.base;
    if (base !== undefined)
      inspect("Base", () => {
        try {
          return `${base} · ${revision(root, base).slice(0, 12)}`;
        } catch {
          throw new Error(
            `Configured base ${base} is not available locally. Fetch it or change "base" in ${file}.`,
          );
        }
      });
    if (c.suite?.runner === "jest" || c.cases.some((t) => "runner" in t && t.runner === "jest"))
      inspect("Jest", () => {
        const path = "node_modules/jest/package.json";
        const pkg = existsSync(inside(root, path)) ? readJson(root, path) : null;
        if (
          !pkg ||
          typeof pkg !== "object" ||
          !("name" in pkg) ||
          pkg.name !== "jest" ||
          !("version" in pkg) ||
          typeof pkg.version !== "string" ||
          !/^30\.\d+\.\d+/.test(pkg.version)
        )
          throw new Error("Install Jest 30 locally before running this suite.");
        return pkg.version;
      });
    if (c.suite?.runner === "vitest" || c.cases.some((c) => "runner" in c && c.runner === "vitest"))
      inspect("Vitest", () => {
        if (!existsSync(inside(root, "node_modules/vitest/package.json")))
          throw new Error("Install Vitest 5 locally before running this suite.");
        const v = readJson(root, "node_modules/vitest/package.json");
        if (
          !v ||
          typeof v !== "object" ||
          !("version" in v) ||
          typeof v.version !== "string" ||
          !/^5\.\d+\.\d+/.test(v.version)
        )
          throw new Error("Install Vitest 5 locally before running this suite.");
        return v.version;
      });
  }
  return { version, ok: checks.every((c) => c.ok), checks };
}

function print(data: unknown) {
  assertPublicData(data);
  process.stdout.write(`${JSON.stringify(data, null, 2)}\n`);
}
function output(r: Report, v: Flags) {
  if (v.json || v.format === "json") print(r);
  else if (v.format === "markdown") console.log(markdown(r));
  else if (v.format === "html") console.log(htmlReport(r));
  else if (v.format === "junit") console.log(junit(r));
  else if (v.format !== undefined && v.format !== "text")
    throw new Error("Unknown report format. Use text, json, markdown, html or junit.");
  else
    console.log(
      terminal(
        r,
        v.verbose,
        !!process.stdout.isTTY && !v["no-color"] && !process.env.NO_COLOR && !v.ci,
      ),
    );
}
let passiveHook = process.argv[2] === "hook";
async function cli(args: string[]) {
  const {
    values: v,
    positionals: [cmd, ...rest],
  } = parse(args);
  passiveHook = cmd === "hook";
  const root = process.cwd();
  if (v.version) {
    console.log(version);
    return 0;
  }
  if (v.help || !cmd) {
    console.log(help);
    return 0;
  }
  if (!Object.hasOwn(allowed, cmd))
    throw new Error("Unknown command. Run missedcase --help to see available commands.");
  for (const key of Object.keys(v))
    if (!["json", "no-color", "verbose", ...(allowed[cmd] ?? "").split(" ")].includes(key))
      throw new Error(`--${key} is not valid for ${cmd}. Run missedcase --help.`);
  if (
    (["replay", "generate", "post-review"].includes(cmd) && rest.length !== 1) ||
    (cmd === "report" && rest.length > 1) ||
    (!["replay", "generate", "report", "memory", "post-review"].includes(cmd) && rest.length)
  )
    throw new Error(`Unexpected arguments for ${cmd}. Run missedcase --help for usage.`);
  const file = v.config ?? configFile;
  if (!projectFile(file)) throw new Error("Choose a project-relative JSON configuration path.");
  switch (cmd) {
    case "mcp":
      await serve(root);
      return 0;
    case "stateful":
    case "metamorphic": {
      if (!v.config) throw new Error(`Provide a plan with ${cmd} --config ${cmd}.json.`);
      const result = await (cmd === "stateful" ? stateful : metamorphic)(root, file);
      print(result);
      return result.exitCode;
    }
    case "mock-audit": {
      const config =
        v.config || existsSync(inside(root, file))
          ? loadConfig(root, file)
          : configSchema.parse({ version: 1 });
      const result = await mockAudit(root, config, checkOptions(v));
      print(result);
      return result.exitCode;
    }
    case "quality": {
      const result = await quality(root, loadConfig(root, file), checkOptions(v));
      assertPublicData(result);
      if (v.json) print(result);
      else console.log(qualityText(result));
      return result.exitCode;
    }
    case "pr-review": {
      const result = await prReview(root, loadConfig(root, file), checkOptions(v));
      print(result);
      return result.exitCode;
    }
    case "post-review": {
      print(await postReview(root, rest[0] ?? "", v.repo ?? "", v.pr ?? ""));
      return 0;
    }
    case "matrix": {
      if (!v.config) throw new Error("Provide a decision table with --config matrix.json.");
      const result = await matrix(root, file);
      print(result);
      return result.exitCode;
    }
    case "refactors": {
      const result = await refactors(root, loadConfig(root, file), {
        ...checkOptions(v),
        diff: v.diff ?? false,
      });
      assertPublicData(result);
      if (v.json) print(result);
      else {
        console.log(
          `Refactors  ${result.rows.length} checked · ${result.findings} to review · ${result.incomplete ? "incomplete" : "complete"}`,
        );
        if (result.baseline !== "passed") console.log(result.baselineReason);
        for (const row of result.rows) {
          console.log(
            `  ${row.file}${row.line ? `:${row.line}` : ""}  ${row.kind}  ${row.status}  (${row.samples} samples)`,
          );
          if (row.testFile) console.log(`    Inspect ${row.testFile}`);
          if (row.difference)
            console.log(
              `    ${row.difference.name} sample ${row.sample} changed. Use --json for the input and both outputs.`,
            );
          if (v.verbose || row.status !== "stable") console.log(`    ${row.reason}`);
        }
        if (result.skipped.length)
          console.log(
            `Skipped: ${result.skipped.join(", ")}. Check source eligibility and distinct passing examples.`,
          );
        if (!result.rows.length)
          console.log("No refactor evaluated. Check the suite, examples and selected revisions.");
        if (result.budget.partial) console.log(result.budget.pending.join(", "));
        console.log(result.limitation);
      }
      return result.exitCode;
    }
    case "regressions": {
      if (!v.base) throw new Error("Specify the comparison branch with --base main.");
      const result = await regressions(root, loadConfig(root, file), v.base);
      print(result);
      return result.exitCode;
    }
    case "init": {
      const config = init(root, file);
      if (v.json) print({ file, config });
      else
        console.log(
          `Created ${file} for ${config.suite.runner}. Review the selected test files, then run missedcase doctor.`,
        );
      return 0;
    }
    case "doctor": {
      const result = doctor(root, file);
      if (v.json) print(result);
      else
        for (const item of result.checks)
          console.log(`${item.ok ? "ok" : "!"}  ${item.name}  ${item.detail}`);
      return result.ok ? 0 : 2;
    }
    case "scan":
    case "check": {
      const opts = checkOptions(v);
      opts.incremental = v.incremental;
      const scan = cmd === "scan" ? scanPlan(root, file, opts, v.config !== undefined) : undefined;
      const config = scan?.config ?? loadConfig(root, file);
      if (scan) {
        opts.diff = !!scan.pair.base;
        opts.scan = {
          added: scan.added,
          notes:
            scan.notes.length > 100
              ? [...scan.notes.slice(0, 100), "More discovery notes omitted."]
              : scan.notes,
        };
      }
      const report = await check(root, config, opts, undefined, scan?.pair);
      persist(root, report, config);
      remember(root, config, report);
      if (v.ci) writeCI(root, report);
      output(report, v);
      return report.exitCode;
    }
    case "generate":
    case "replay": {
      const id = rest[0] ?? "";
      const git = v.scan ? readReport(root, id).environment.git : undefined;
      const config = git
        ? scanPlan(
            root,
            file,
            {
              base: git.base?.revision,
              head: git.worktree ? undefined : git.head.revision,
              worktree: git.worktree,
            },
            v.config !== undefined,
          ).config
        : loadConfig(root, file);
      if (cmd === "generate") {
        const result = await generate(root, config, id, v.case);
        if (v.json) print(result);
        else process.stdout.write(result.source);
        return 0;
      }
      const report = await replay(root, config, id);
      if (!v.json) console.log("Replay matched the saved observations.");
      output(report, v);
      return report.exitCode;
    }
    case "report":
      output(readReport(root, rest[0]), v);
      return 0;
    case "review": {
      const config = loadConfig(root, file);
      if (!config.review)
        throw new Error(
          "Add a review block with source, interface and seen before creating a brief.",
        );
      print(v.freeze ? reviewPlan(root, config, true) : brief(root, config));
      return 0;
    }
    case "memory": {
      if (!rest.length) {
        print(
          cards(root).map(({ id, card }) => ({
            id,
            module: card.module,
            criterion: card.criterion,
            evidence: card.evidence.length,
          })),
        );
        return 0;
      }
      if (rest[0] === "forget" && rest.length === 2) {
        print({ removed: forget(root, rest[1] ?? "") });
        return 0;
      }
      if (rest[0] === "export" && rest.length === 1) {
        print({ schemaVersion: 1, records: cards(root) });
        return 0;
      }
      throw new Error("Choose missedcase memory, memory export, or memory forget REG-<id>.");
    }
    case "history": {
      const config =
        existsSync(inside(root, file)) || v.config
          ? loadConfig(root, file)
          : configSchema.parse({ version: 1 });
      if (v.learn || v.case) {
        if (!v.learn || !v.case || v.head || v.limit)
          throw new Error("Use history --learn REF --case ID to validate one isolated correction.");
        print(await learn(root, config, v.learn, v.case));
        return 0;
      }
      const data = history(
        root,
        config,
        v.head,
        v.limit === undefined ? 100 : numeric("limit", v.limit, 1, 500),
      );
      if (v.json || v.verbose) print(data);
      else {
        console.log(
          `Project DNA  ${data.confirmed.length} confirmed patterns  ·  ${data.hints.length} unverified clues  ·  ${data.modules.length} modules`,
        );
        for (const c of data.confirmed)
          console.log(
            `  ${c.fix.slice(0, 10)}  ${c.module}  ${c.case}  ${c.operator.join(" -> ")}`,
          );
        for (const h of data.hints.slice(0, 8))
          console.log(
            `  ${h.commit.slice(0, 10)}  clue  ${h.modules.slice(0, 3).join(", ") || "no matching module"}`,
          );
      }
      return 0;
    }
    case "visual": {
      const visual = loadConfig(root, file).visual;
      if (!visual)
        throw new Error(
          "Add a visual block with synthetic data and a safe crop to the configuration.",
        );
      const path = inside(root, ".missedcase/visual");
      mkdirSync(path, { recursive: true, mode: 0o700 });
      const dir = mkdtempSync(join(path, "run-"));
      const result = await runVisual(root, visual, dir);
      const outputPath = `visual/${basename(dir)}/visual-report.json`;
      saveLocal(root, outputPath, result);
      if (v.json) print({ ...result, artifact: `.missedcase/${outputPath}` });
      else
        console.log(
          `Visual  ${result.status}  ${result.reason}\nEvidence  .missedcase/${outputPath}`,
        );
      return result.status === "passed" ? 0 : result.status === "failed" ? 1 : 2;
    }
    case "hook":
      print(await onStop(root, file, await readEvent(process.stdin)));
      return 0;
    default:
      return 2;
  }
}

try {
  process.exitCode = await cli(process.argv.slice(2));
} catch (error) {
  const message = publicMessage(error);
  if (passiveHook) {
    console.log("{}");
    process.exitCode = 0;
  } else {
    if (process.argv.includes("--json"))
      console.log(JSON.stringify({ error: message, exitCode: 2 }));
    else console.error(`MissedCase  ${message}`);
    process.exitCode = 2;
  }
}
