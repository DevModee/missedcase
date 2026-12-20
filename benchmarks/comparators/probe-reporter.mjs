// Copied unchanged to each disposable repository. Never emit stacks, output values or paths.
import { createHash } from "node:crypto";

function digest(value) {
  try {
    const raw = JSON.stringify(value);
    return raw === undefined ? null : createHash("sha256").update(raw).digest("hex");
  } catch {
    return null;
  }
}

export default async function* reporter(events) {
  const tests = [];
  for await (const { type, data } of events) {
    if (type !== "test:pass" && type !== "test:fail") continue;
    const error = data.details?.error?.cause;
    const failed = type === "test:fail";
    const asserted = error?.code === "ERR_ASSERTION" && error?.operator === "deepStrictEqual";
    const status =
      data.skip || data.todo ? "skipped" : !failed ? "passed" : asserted ? "assertion" : "error";
    const name = /^(?:base-[123]|control|regression)$/.test(data.name) ? data.name : "unrecognized";
    const errorName = error?.cause?.name ?? error?.name;
    const exception = ["RangeError", "TypeError", "SyntaxError"].includes(errorName)
      ? errorName
      : null;
    tests.push({ name, status, exception, actualSha256: asserted ? digest(error.actual) : null });
  }
  const summary = { tests, peakKiB: process.resourceUsage().maxRSS };
  yield `MC_RESULT ${JSON.stringify(summary)}\n`;
}
