import { createHash } from "node:crypto";
import { relative, sep } from "node:path";
import type { TestEvent } from "node:test/reporters";
import { pathToFileURL } from "node:url";

export const marker = "MISSEDCASE_SUITE ";
type State = "passed" | "failed" | "skipped" | "error";

// This module also runs directly in Node's test process, without a TS loader.
function sha(text: string) {
  return createHash("sha256").update(text).digest("hex");
}

function local(file: string) {
  return relative(process.cwd(), file).split(sep).join("/");
}

/** Both reporters send only counts and digests, never console output, test titles or error text. */
export class Summary {
  files: string[] = [];
  errors = 0;
  total = 0;
  passed = 0;
  skipped = 0;
  failedTests: string[] = [];
  matches: State[] = [];
  #discovered: string[] = [];

  record(file: string, name: string, state: State, position?: string, identity = name) {
    this.total++;
    this.#discovered.push(sha(JSON.stringify([local(file), identity, state === "skipped"])));
    if (sha(name) === process.env.MISSEDCASE_ASSERTION) this.matches.push(state);
    if (state === "failed") {
      this.failedTests.push(sha(JSON.stringify([local(file), name, position])));
    } else if (state === "error") this.errors++;
    else this[state]++;
  }

  encode() {
    const frame = {
      ...this,
      discovery: sha(JSON.stringify(this.#discovered.sort())),
      files: sha(JSON.stringify(this.files.map(local).sort())),
      failedTests: this.failedTests.sort(),
    };
    return `\n${marker}${JSON.stringify(frame)}\n`;
  }
}

type Failure = Error & { failureType?: string; code?: string };

function assertionPosition(error: Failure, file: string) {
  const cause = error.cause as Failure | undefined;
  if (
    error.failureType !== "testCodeFailure" ||
    cause?.code !== "ERR_ASSERTION" ||
    cause.name !== "AssertionError"
  )
    return;
  // Reject assertions thrown by the implementation itself or a test helper.
  const frame = cause.stack?.split("\n").find((line) => /^\s+at /.test(line));
  const location = frame?.match(/:(\d+:\d+)\)?$/);
  if (!frame || !location) return;
  const origin = frame.slice(0, location.index);
  return origin.endsWith(pathToFileURL(file).href) || origin.endsWith(file)
    ? location[1]
    : undefined;
}

export default async function* reporter(events: AsyncIterable<TestEvent>) {
  const summary = new Summary();
  let complete = false;
  for await (const event of events) {
    if (event.type === "test:summary") {
      // A file with no tests can produce a synthetic passing test. Only a real
      // file summary establishes that the requested file collected tests.
      if (event.data.file) summary.files.push(event.data.file);
      else complete = true;
      if (event.data.counts.cancelled) summary.errors++;
      continue;
    }
    if (event.type === "test:interrupted") summary.errors++;
    if (event.type !== "test:pass" && event.type !== "test:fail") continue;
    const { file, name, details, skip, todo, line, column } = event.data;
    const identity = JSON.stringify([name, line, column]);
    const error: Failure | undefined =
      event.type === "test:fail" ? event.data.details.error : undefined;
    if (!file) {
      summary.errors++;
      continue;
    }
    if (error?.failureType === "subtestsFailed") continue;
    if (details.type === "suite") {
      if (error && !skip && !todo) summary.errors++;
    } else if (skip || todo) summary.record(file, name, "skipped", undefined, identity);
    else if (event.type === "test:pass") summary.record(file, name, "passed", undefined, identity);
    else {
      const position = error && assertionPosition(error, file);
      summary.record(file, name, position ? "failed" : "error", position, identity);
    }
  }
  if (!complete) summary.errors++;
  yield summary.encode();
}
