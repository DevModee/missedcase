import { randomUUID } from "node:crypto";
import { existsSync, unlinkSync } from "node:fs";
import { limitsFor } from "./budget.js";
import { loadConfig } from "./config.js";
import { check } from "./engine.js";
import { snapshots } from "./git.js";
import { persist, type Report } from "./report.js";
import { createFile, digest, inside, readJson, readText, saveLocal } from "./safety.js";

export async function readEvent(stream: NodeJS.ReadableStream): Promise<unknown> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of stream) {
    const buf = Buffer.from(chunk);
    size += buf.length;
    if (size > 1024 * 1024) return null;
    chunks.push(buf);
  }
  try {
    return JSON.parse(Buffer.concat(chunks).toString());
  } catch {
    return null;
  }
}
function eventReady(event: unknown) {
  return (
    !!event &&
    typeof event === "object" &&
    "hook_event_name" in event &&
    event.hook_event_name === "Stop" &&
    (!("stop_hook_active" in event) || event.stop_hook_active === false) &&
    !process.env.MISSEDCASE_ACTIVE
  );
}
function notice(r: Report) {
  const failures = [
    ...r.cases
      .filter((c) => c.verdict === "regression" || c.verdict === "persistent-failure")
      .map((c) => c.id),
    ...r.properties.filter((p) => p.verdict === "violation").map((p) => p.id),
    ...(r.baseline?.status === "failed" ? ["original suite"] : []),
  ];
  if (failures.length)
    return {
      systemMessage: `MissedCase ${r.id} reproduced a failure in ${failures.slice(0, 6).join(", ")}. Inspect the local evidence.${r.budget.partial ? " Some checks remain pending." : ""}`,
    };
  if (r.exitCode !== 0 || r.budget.partial)
    return {
      systemMessage: `MissedCase ${r.id} needs review. Inspect the local report for thresholds and pending work.`,
    };
  return {};
}

/** A passive Stop notification. No session transcripts, tool instructions or model responses are retained. */
export async function onStop(root: string, file: string, event: unknown) {
  if (!eventReady(event)) return {};
  const lock = ".missedcase/hook.lock";
  const nonce = randomUUID();
  try {
    if (existsSync(inside(root, lock))) return {};
    createFile(root, lock, nonce);
  } catch {
    return {};
  }
  try {
    const config = loadConfig(root, file);
    const pair = snapshots(root, { base: config.base, worktree: true });
    const key = digest([pair.base?.revision, pair.head.revision, pair.head.tree, config]);
    const state = ".missedcase/hook.json";
    if (existsSync(inside(root, state))) {
      const value = readJson(root, state, 2048);
      if (value && typeof value === "object" && "key" in value && value.key === key) return {};
    }
    if (pair.base?.tree === pair.head.tree) return {};
    // Freeze once and claim this input before running. There is no automatic retry.
    saveLocal(root, "hook.json", { key });
    const limits = limitsFor("quick", config.limits);
    const r = await check(
      root,
      config,
      {
        profile: config.profile === "local" ? "local" : "quick",
        diff: true,
        worktree: true,
        limits: { ...limits, timeoutMs: Math.min(30000, limits.timeoutMs) },
      },
      undefined,
      pair,
    );
    persist(root, r, config);
    return notice(r);
  } catch {
    return {
      systemMessage: "MissedCase could not finish. Run missedcase doctor and review local setup.",
    };
  } finally {
    if (readText(root, lock, 128) === nonce) unlinkSync(inside(root, lock));
  }
}
