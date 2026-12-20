import type { AggregatedResult, AssertionResult } from "@jest/test-result";
import type { Summary } from "./node-reporter.js";

function failurePosition(test: AssertionResult, file: string) {
  if (test.failureDetails?.length !== 1 || test.failureMessages.length !== 1) return;
  const error = test.failureDetails[0] as { matcherResult?: unknown } | null;
  const message = test.failureMessages[0];
  // A hook can also throw a Jest matcher error in this file. Require a
  // circus test-body frame and reject incomplete or unfamiliar stacks.
  if (
    !error?.matcherResult ||
    !message?.includes(" at _callCircusTest ") ||
    message.includes(" at _callCircusHook ")
  )
    return;
  const frame = message.split("\n").find((line) => /^\s+at /.test(line));
  const position = frame?.match(/:(\d+:\d+)\)?$/);
  if (frame && position && frame.slice(0, position.index).endsWith(file)) return position[1];
  return;
}

function collect(summary: Summary, file: string, test: AssertionResult) {
  const record = (state: Parameters<Summary["record"]>[2], position?: string) =>
    summary.record(file, test.title, state, position, test.fullName);
  if (["skipped", "pending", "todo", "disabled"].includes(test.status)) return record("skipped");
  if (test.invocations !== 1 || test.failing) return record("error");
  if (test.status === "passed" && !test.failureMessages.length) return record("passed");
  const position = test.status === "failed" && failurePosition(test, file);
  return position ? record("failed", position) : record("error");
}

export default class JestReporter {
  async onRunComplete(_contexts: unknown, result: AggregatedResult) {
    // Jest loads this file directly in Node, outside the project's TS transforms.
    const ext = import.meta.url.endsWith(".ts") ? "ts" : "js";
    const shared: typeof import("./node-reporter.js") = await import(`./node-reporter.${ext}`);
    const summary = new shared.Summary();
    if (result.wasInterrupted || result.numRuntimeErrorTestSuites || result.snapshot.failure)
      summary.errors++;
    for (const suite of result.testResults) {
      summary.files.push(suite.testFilePath);
      if (suite.testExecError || !suite.testResults.length) summary.errors++;
      for (const test of suite.testResults) collect(summary, suite.testFilePath, test);
    }
    process.stdout.write(summary.encode());
  }
}
