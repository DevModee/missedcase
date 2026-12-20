import assert from "node:assert/strict";
import { execFile, execFileSync } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import { once } from "node:events";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { createServer } from "node:http";
import { dirname, join, resolve } from "node:path";
import { promisify } from "node:util";

// Opt-in Windows check. A real command-line client receives a fixed loopback reply.
const [archive, client, git] = process.argv.slice(2).map((p) => resolve(p));
assert(
  process.platform === "win32" && archive && client && git,
  "On Windows, supply the release archive, claude.exe and git.exe paths.",
);
const trusted = new Set([
  "2a2fb8268ce2a6b67481971f073e2f70c5acce3574c9f460f2d54fbba466f68c",
  "d1a7d09dc5285f9f10058f2afe246e6199f1e964bfe84ab710c22b404419ef19",
]);
assert(
  trusted.has(createHash("sha256").update(readFileSync(archive)).digest("hex")),
  "Download the pinned release archive and verify SHA256SUMS.",
);
const scratch = join(import.meta.dirname, "../.scratch/hook-lab");
mkdirSync(scratch, { recursive: true });
const base = mkdtempSync(join(scratch, "client-"));
const home = join(base, "home");
const cwd = join(base, "fixture");
const system = process.env.SystemRoot;
const gitBin = join(dirname(git), "../bin");
const bash = join(gitBin, "bash.exe");
const env = {
  PATH: [dirname(process.execPath), dirname(git), gitBin, join(system, "System32"), system].join(
    ";",
  ),
  SystemRoot: system,
  ComSpec: join(system, "System32/cmd.exe"),
  HOME: home,
  USERPROFILE: home,
  TEMP: home,
  TMP: home,
  APPDATA: home,
  LOCALAPPDATA: home,
  GIT_CONFIG_NOSYSTEM: "1",
  GIT_CONFIG_GLOBAL: join(home, "empty"),
  GIT_TERMINAL_PROMPT: "0",
  CLAUDE_CONFIG_DIR: join(home, "config"),
  CLAUDE_CODE_GIT_BASH_PATH: bash,
  CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: "1",
  DISABLE_AUTOUPDATER: "1",
  DISABLE_TELEMETRY: "1",
  DISABLE_ERROR_REPORTING: "1",
  HTTP_PROXY: "http://127.0.0.1:1",
  HTTPS_PROXY: "http://127.0.0.1:1",
  NO_PROXY: "127.0.0.1",
};
const put = (file, data) =>
  writeFileSync(join(cwd, file), typeof data === "string" ? data : JSON.stringify(data));
const options = { env, cwd, encoding: "utf8", timeout: 90000, windowsHide: true };
const runGit = (...args) =>
  execFileSync(
    git,
    [
      "-c",
      "core.hooksPath=none",
      "-c",
      "user.name=Fixture",
      "-c",
      "user.email=fixture@example.invalid",
      ...args,
    ],
    options,
  );
let replies = 0;
const server = createServer((req, res) => {
  req.resume();
  if (req.method !== "POST" || req.url.split("?")[0] !== "/v1/messages") {
    return res.writeHead(404).end();
  }
  replies++;
  const message = {
    id: "msg_fixture",
    type: "message",
    role: "assistant",
    model: "claude-sonnet-4-6",
    content: [],
    stop_reason: null,
    stop_sequence: null,
    usage: { input_tokens: 1, output_tokens: 0 },
  };
  res.writeHead(200, { "Content-Type": "text/event-stream" });
  for (const event of [
    { type: "message_start", message },
    { type: "content_block_start", index: 0, content_block: { type: "text", text: "" } },
    { type: "content_block_delta", index: 0, delta: { type: "text_delta", text: "fixture-ready" } },
    { type: "content_block_stop", index: 0 },
    {
      type: "message_delta",
      delta: { stop_reason: "end_turn", stop_sequence: null },
      usage: { output_tokens: 1 },
    },
    { type: "message_stop" },
  ])
    res.write("event: " + event.type + "\ndata: " + JSON.stringify(event) + "\n\n");
  res.end();
});

try {
  assert(existsSync(bash), "Use Git for Windows with its bundled Bash.");
  mkdirSync(home);
  writeFileSync(env.GIT_CONFIG_GLOBAL, "");
  const pkg = join(cwd, "node_modules/missedcase");
  mkdirSync(pkg, { recursive: true });
  execFileSync(
    join(system, "System32/tar.exe"),
    ["-xzf", archive, "--strip-components=1", "-C", pkg],
    options,
  );
  assert(existsSync(join(pkg, "dist/cli.js")));
  put(".gitignore", "node_modules/\n.missedcase/\n.claude/\n");
  put("limit.mjs", "export const accept = hour => hour <= 18;");
  put("missedcase.json", {
    version: 1,
    dependencies: "none",
    profile: "local",
    cases: [
      {
        id: "C1",
        module: "limit.mjs",
        export: "accept",
        criterion: "Accept through hour 18.",
        args: [18],
        expected: true,
        control: { args: [19], expected: false },
      },
    ],
  });
  runGit("init", "--quiet");
  runGit("add", "--", ".gitignore", "limit.mjs", "missedcase.json");
  runGit("commit", "-qm", "Accept the inclusive limit");
  put("limit.mjs", "export const accept = hour => hour < 18;");
  // Count delivered events separately. The observer retains only a single digit per Stop.
  mkdirSync(join(cwd, ".claude"));
  put(
    ".claude/observe.cjs",
    [
      'const fs = require("node:fs");',
      'const event = JSON.parse(fs.readFileSync(0, "utf8"));',
      'if (event.hook_event_name === "Stop" && event.stop_hook_active !== true)',
      '  fs.appendFileSync(".claude/events", "1");',
    ].join("\n"),
  );
  put(".claude/settings.local.json", {
    hooks: {
      Stop: [
        {
          hooks: [
            {
              type: "command",
              command: "node node_modules/missedcase/dist/cli.js hook",
              timeout: 60,
            },
            { type: "command", command: "node .claude/observe.cjs", timeout: 10 },
          ],
        },
      ],
    },
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  env.ANTHROPIC_BASE_URL = "http://127.0.0.1:" + server.address().port;
  // The local endpoint ignores this synthetic placeholder. No account credentials are needed.
  env.ANTHROPIC_API_KEY = randomUUID();
  console.log(execFileSync(client, ["--version"], options).trim(), process.version);
  const invoke = async (turn) => {
    const { stdout } = await promisify(execFile)(
      client,
      [
        "--setting-sources",
        "local",
        "--no-session-persistence",
        "--strict-mcp-config",
        "--tools",
        "",
        "--disable-slash-commands",
        "--model",
        "claude-sonnet-4-6",
        "--system-prompt",
        "Use only the fixture reply.",
        "-p",
        "Reply with fixture-ready.",
      ],
      options,
    );
    assert(stdout.includes("fixture-ready"), "Client did not receive the fixture reply.");
    assert.equal(replies, turn);
    const events = join(cwd, ".claude/events");
    assert(existsSync(events), "The client did not invoke the local Stop observer.");
    assert.equal(readFileSync(events, "utf8"), "1".repeat(turn));
  };
  const report = join(cwd, ".missedcase/missedcase-report.json");
  assert(!existsSync(report));
  await invoke(1);
  assert(existsSync(report), "No report after the Stop event.");
  const original = readFileSync(report, "utf8");
  const evidence = JSON.parse(original);
  assert.equal(evidence.cases[0].verdict, "regression");
  assert.equal(evidence.cases[0].id, "C1");
  assert.deepEqual(
    evidence.cases[0].before.map((a) => a.actual),
    [true, true, true],
  );
  assert.deepEqual(
    evidence.cases[0].after.map((a) => a.actual),
    [false, false, false],
  );
  assert.equal(evidence.exitCode, 1);
  assert(!original.includes("fixture-ready"));
  await invoke(2);
  assert.equal(readFileSync(report, "utf8"), original);
  assert.deepEqual(readdirSync(join(cwd, ".missedcase/runs")), [evidence.id]);
  assert(!existsSync(join(cwd, ".missedcase/hook.lock")));
  assert.equal(runGit("status", "--porcelain").trimEnd(), " M limit.mjs");
  console.log(
    "Verified Stop delivery, regression evidence and duplicate suppression.",
    evidence.id,
  );
} finally {
  server.close();
  server.closeAllConnections();
  rmSync(base, { recursive: true, force: true, maxRetries: 4 });
}
