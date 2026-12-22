import { isDeepStrictEqual } from "node:util";
import { z } from "zod";
import type { Config } from "./config.js";
import { check, type Options } from "./engine.js";
import { revision, snapshots } from "./git.js";
import { persist, type Report, readReport } from "./report.js";
import { assertPublicData, digest, projectFile, readJson, saveLocal } from "./safety.js";

function draft(r: Report) {
  const m = r.mutation;
  const git = r.environment.git;
  if (
    !git.base ||
    git.worktree ||
    !r.settings.diff ||
    m?.scope !== "diff" ||
    r.baseline?.status !== "passed"
  )
    throw new Error(
      "Review needs a passing suite and committed diff. Check the base and mutation budget.",
    );
  const eligible = [];
  for (const result of m.results) {
    const { candidate: c, witness } = result;
    if (
      result.status !== "survived" ||
      result.review ||
      !witness ||
      isDeepStrictEqual(witness.original, witness.mutated) ||
      result.outcomes.length !== r.settings.limits.repetitions ||
      result.outcomes.some((o) => o.status !== "passed")
    )
      continue;
    if (
      !projectFile(c.file) ||
      !/^M-[a-f0-9]{16}$/.test(c.id) ||
      ![c.from, c.to].every((t) => /^[a-z+*/<>=!?&|-]{1,8}$/.test(t))
    )
      continue;
    if (
      !m.changes.some(
        (change) =>
          change.file === c.file &&
          change.added.some((range) => range.start <= c.line && c.line <= range.end),
      )
    )
      continue;
    eligible.push(c);
  }
  eligible.sort((a, b) => {
    const aBoundary = a.operator === "boundary" ? 0 : 1;
    const bBoundary = b.operator === "boundary" ? 0 : 1;
    if (aBoundary !== bBoundary) return aBoundary - bBoundary;
    if (a.file !== b.file) return a.file < b.file ? -1 : 1;
    if (a.line !== b.line) return a.line - b.line;
    if (a.column !== b.column) return a.column - b.column;
    return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
  });
  const comments = [];
  const seen = new Set<string>();
  let totalDistinct = 0;
  for (const c of eligible) {
    const key = JSON.stringify([c.file, c.line]);
    if (seen.has(key)) continue;
    seen.add(key);
    totalDistinct++;
    if (comments.length >= 10) continue;
    const prefix = c.operator === "boundary" ? "Boundary check: changing" : "Changing";
    comments.push({
      path: c.file,
      line: c.line,
      side: "RIGHT" as const,
      body: `${prefix} \`${c.from}\` to \`${c.to}\` at column ${c.column} changed a sampled output. The original suite still passed on repeat. Check the intended result before adding an assertion. Synthetic variant \`${c.id}\`.`,
    });
  }
  const omitted = totalDistinct - comments.length;
  const omittedNote = omitted > 0 ? ` ${omitted} additional changed line(s) omitted.` : "";
  return {
    commit_id: git.head.revision,
    event: "COMMENT" as const,
    body: `MissedCase reproduced these test gaps on the proposed revision. Local evidence \`${r.id}\`. ${r.budget.partial ? "The run was partial. " : ""}Only distinct changed lines with witnessed output differences are shown (up to 10, boundary checks prioritized).${omittedNote}`,
    comments,
  };
}

export async function prReview(root: string, config: Config, options: Options) {
  if (!options.base || options.worktree || options.incremental)
    throw new Error("Use pr-review --base REF with committed revisions.");
  const base = revision(root, options.base);
  const pair = snapshots(root, { base, head: options.head, worktree: false });
  const settings = { ...options, diff: true };
  const first = await check(root, config, settings, undefined, pair);
  const review = draft(first);
  const repeated = await check(root, config, settings, first, pair);
  if (first.id !== repeated.id || first.exitCode !== repeated.exitCode)
    throw new Error("Review replay diverged. Inspect test stability and budgets before retrying.");
  persist(root, first, config);
  const evidence = { base, id: first.id, review, exitCode: first.exitCode };
  assertPublicData(evidence);
  saveLocal(root, `runs/${first.id}/pr-review.json`, evidence);
  return evidence;
}

// Only use trusted local artifacts. This step never imports project code or executes tests.
export async function postReview(
  root: string,
  id: string,
  repo: string,
  pr: string,
  request: typeof fetch = fetch,
) {
  if (
    !/^[a-z0-9-]+\/[a-z0-9_.-]+$/i.test(repo) ||
    repo.endsWith("/.") ||
    repo.endsWith("/..") ||
    !/^\d{1,10}$/.test(pr) ||
    pr.startsWith("0")
  )
    throw new Error("Specify --repo OWNER/REPO and --pr NUMBER.");
  const report = readReport(root, id);
  const review = draft(report);
  const stored = readJson(root, `.missedcase/runs/${id}/pr-review.json`);
  const base = z.object({ base: z.string().regex(/^[a-f0-9]{40}$/) }).safeParse(stored);
  if (
    !base.success ||
    digest(stored) !== digest({ base: base.data.base, id, review, exitCode: report.exitCode })
  )
    throw new Error("The review draft changed. Run pr-review again and inspect its output.");
  if (!review.comments.length) throw new Error("No eligible findings. There is nothing to post.");
  const token = process.env.GITHUB_TOKEN;
  if (!token)
    throw new Error("Set GITHUB_TOKEN only for post-review with pull request write permission.");
  const url = `https://api.github.com/repos/${repo}/pulls/${pr}`;
  async function api(suffix: string, payload?: typeof review) {
    const res = await request(url + suffix, {
      method: payload ? "POST" : "GET",
      redirect: "error",
      signal: AbortSignal.timeout(15000),
      headers: {
        Authorization: `Bearer ${token}`,
        Accept: "application/vnd.github+json",
        "Content-Type": "application/json",
        "User-Agent": "missedcase",
      },
      ...(payload ? { body: JSON.stringify(payload) } : {}),
    });
    if (!res.ok)
      throw new Error(
        `GitHub returned ${res.status}. Check access, PR state and diff positions before retrying.`,
      );
    return res.json();
  }
  const current = z.object({
    state: z.literal("open"),
    head: z.object({ sha: z.literal(review.commit_id) }),
    base: z.object({ sha: z.literal(base.data.base) }),
  });
  if (!current.safeParse(await api("")).success)
    throw new Error(
      "PR closed or commits differ. Fetch the current base and head and repeat pr-review.",
    );
  await api("/reviews", review);
  return { id, repo, pr, posted: review.comments.length };
}
