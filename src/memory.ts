import { existsSync, readdirSync, unlinkSync } from "node:fs";
import { z } from "zod";
import type { Config } from "./config.js";
import { commonBase, type Pair } from "./git.js";
import type { Report } from "./report.js";
import { contractSignature } from "./review.js";
import { assertPublicData, digest, inside, readJson, saveLocal } from "./safety.js";
import { testHash } from "./verify.js";

const pin = z.string().regex(/^[a-f0-9]{64}$/);
const commit = z.string().regex(/^[a-f0-9]{40}(?:[a-f0-9]{24})?$/);
const cardSchema = z.strictObject({
  version: z.literal(1),
  module: z.string(),
  criterion: z.string(),
  description: z.string(),
  contractSha256: pin,
  testSha256: pin,
  specSha256: pin.nullable(),
  evidence: z
    .array(
      z.strictObject({
        run: z.string().regex(/^MC-[A-F0-9]{20}$/),
        base: commit,
        fix: commit,
        assertion: z.string(),
        resultSha256: pin,
      }),
    )
    .min(1),
});
type Card = z.infer<typeof cardSchema>;
function key(card: Card) {
  return `REG-${digest([card.module, card.criterion, card.contractSha256, card.testSha256, card.specSha256]).slice(0, 20).toUpperCase()}`;
}

function load(root: string, id: string) {
  if (!/^REG-[A-F0-9]{20}$/.test(id))
    throw new Error("Choose a full REG- identifier from missedcase memory.");
  const data = cardSchema.safeParse(
    readJson(root, `.missedcase/memory/${id}.json`, 8 * 1024 * 1024),
  );
  if (!data.success || key(data.data) !== id)
    throw new Error(
      "Invalid regression card. Restore its original JSON or remove the affected local record.",
    );
  assertPublicData(data.data);
  return data.data;
}

export function cards(root: string) {
  const path = inside(root, ".missedcase/memory");
  if (!existsSync(path)) return [];
  return readdirSync(path)
    .sort()
    .filter((f) => /^REG-[A-F0-9]{20}\.json$/.test(f))
    .map((f) => {
      const id = f.slice(0, -5);
      return { id, card: load(root, id) };
    });
}

export function forget(root: string, id: string) {
  load(root, id);
  unlinkSync(inside(root, `.missedcase/memory/${id}.json`));
  return id;
}

/** Only primary verification can create cards. Imports and replay reports cannot introduce a test. */
export function remember(root: string, config: Config, report: Report) {
  const { head, base, worktree } = report.environment.git;
  if (worktree || !base) return [];
  const saved: string[] = [];
  for (const outcome of report.cases) {
    if (outcome.mode !== "revisions" || outcome.verdict !== "verified-fix" || !outcome.criterion)
      continue;
    const c = config.cases.find((c) => c.id === outcome.id);
    if (!c) continue;
    const card: Card = {
      version: 1,
      module: c.module,
      criterion: c.id,
      description: outcome.criterion,
      contractSha256: contractSignature(c),
      testSha256: outcome.testSha256,
      specSha256: report.review.sourceSha256,
      evidence: [
        {
          run: report.id,
          base: base.revision,
          fix: head.revision,
          assertion: outcome.assertion,
          resultSha256: digest(outcome),
        },
      ],
    };
    const id = key(card);
    if (existsSync(inside(root, `.missedcase/memory/${id}.json`))) {
      const existing = load(root, id);
      if (
        existing.evidence.some(
          (row) =>
            row.base === base.revision &&
            row.fix === head.revision &&
            row.resultSha256 === digest(outcome),
        )
      )
        continue;
      card.evidence.unshift(...existing.evidence);
    }
    assertPublicData(card);
    saveLocal(root, `memory/${id}.json`, cardSchema.parse(card));
    saved.push(id);
  }
  return saved;
}

export const recallSchema = z.strictObject({
  id: z.string(),
  criterion: z.string(),
  module: z.string(),
  status: z.enum(["prioritized", "review-required"]),
});
export function recall(pair: Pair, config: Config, specSha: string | null) {
  const base = pair.base;
  const records: z.infer<typeof recallSchema>[] = [];
  if (!base) return records;
  for (const { id, card } of cards(pair.root)) {
    const file = card.module;
    const before = base.files.get(file),
      after = pair.head.files.get(file);
    if ((!before && !after) || (before && after && before.equals(after))) continue;
    const eligible = card.evidence.some((row) => {
      try {
        return commonBase(pair.root, base.revision, row.fix) === row.fix;
      } catch {
        return false;
      }
    });
    if (!eligible) continue;
    const contract = config.cases.find((c) => c.module === file && c.id === card.criterion);
    const active =
      contract &&
      contractSignature(contract) === card.contractSha256 &&
      testHash(contract, pair.head) === card.testSha256 &&
      specSha === card.specSha256;
    records.push({
      id,
      module: file,
      criterion: card.criterion,
      status: active ? "prioritized" : "review-required",
    });
  }
  return records;
}
