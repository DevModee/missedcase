import { resolve } from "node:path";
import type {
  ReportedHookContext,
  Reporter,
  TestCase,
  TestModule,
  TestRunEndReason,
} from "vitest/node";
import { Summary } from "./node-reporter.js";

function collect(summary: Summary, test: TestCase) {
  const result = test.result();
  const file = test.module.moduleId;
  if (result.state === "skipped")
    return summary.record(file, test.name, "skipped", undefined, test.fullName);
  if (test.attempts().length !== 1 || test.options.fails) {
    return summary.record(file, test.name, "error", undefined, test.fullName);
  }
  if (result.state === "passed" && !result.errors?.length) {
    return summary.record(file, test.name, "passed", undefined, test.fullName);
  }
  const error =
    result.state === "failed" && result.errors.length === 1 ? result.errors[0] : undefined;
  const frame = error?.stacks?.[0];
  if (
    error?.name !== "AssertionError" ||
    !("actual" in error && "expected" in error) ||
    !frame ||
    resolve(frame.file) !== resolve(file)
  ) {
    return summary.record(file, test.name, "error", undefined, test.fullName);
  }
  summary.record(file, test.name, "failed", `${frame.line}:${frame.column}`, test.fullName);
}

export default class SuiteReporter implements Reporter {
  private activeHooks = 0;

  onHookStart(_hook: ReportedHookContext) {
    this.activeHooks++;
  }

  onHookEnd(_hook: ReportedHookContext) {
    this.activeHooks--;
  }

  onTestRunEnd(
    modules: readonly TestModule[],
    errors: readonly unknown[],
    reason: TestRunEndReason,
  ) {
    const summary = new Summary();
    // Vitest emits a hook start without a matching end when beforeEach or
    // afterEach throws, even if its assertion appears on the test result.
    if (this.activeHooks || errors.length || reason === "interrupted") summary.errors++;
    for (const file of modules) {
      summary.files.push(file.moduleId);
      if (file.errors().length || !file.children.size) summary.errors++;
      for (const suite of file.children.allSuites()) {
        if (suite.errors().length) summary.errors++;
      }
      for (const test of file.children.allTests()) collect(summary, test);
    }
    process.stdout.write(summary.encode());
  }
}
