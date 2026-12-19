import { isDeepStrictEqual } from "node:util";
import { z } from "zod";
import type { Overlay } from "../isolation.js";
import { digest } from "../safety.js";
import type { Session } from "../session.js";
import type { Candidate } from "./operators.js";

export const searchSchema = z.strictObject({
  status: z.enum(["review", "different", "equivalent-in-domain"]),
  case: z.string(),
  scope: z.enum(["sample", "complete"]),
  justification: z.string(),
  checked: z.int().nonnegative(),
  domainSha256: z.string(),
  outputsSha256: z.string().nullable(),
  witness: z
    .strictObject({ args: z.array(z.json()), original: z.json(), mutated: z.json() })
    .nullable(),
});
export type Search = z.infer<typeof searchSchema>;

export async function search(
  s: Session,
  mutant: Candidate,
  overlay: Overlay,
): Promise<Search | null> {
  const domain = s.config.domains.find((d) =>
    s.config.cases.some(
      (c) =>
        c.id === d.case &&
        c.module === mutant.file &&
        "export" in c &&
        c.export === mutant.callable,
    ),
  );
  if (!domain) return null;
  const c = s.config.cases.find((item) => item.id === domain.case);
  if (!c || !("args" in c)) return null;
  const evidence: Search = {
    case: c.id,
    status: "review",
    scope: domain.scope,
    justification: domain.justification,
    checked: 0,
    domainSha256: digest(domain.inputs),
    outputsSha256: null,
    witness: null,
  };
  const count = domain.inputs.length;
  const repeats = s.budget.limits.repetitions;
  const required = 2 * count * repeats;
  if (s.budget.remainingIterations < required || !s.budget.canRun("domain search", 2 * repeats)) {
    s.budget.defer(`finite domain ${c.id}`);
    return evidence;
  }
  const calls = domain.inputs.map((args) => ({ module: c.module, export: c.export, args }));
  let fingerprint: string | null = null;
  for (let i = 0; i < repeats; i++) {
    const a = await s.observe(s.pair.head, calls, `${mutant.id}/original-domain`);
    const b = await s.observe(s.pair.head, calls, `${mutant.id}/changed-domain`, overlay);
    s.budget.iterations += count * 2;
    if (a.kind !== "observe" || b.kind !== "observe") return evidence;
    const check = digest([a.values, b.values]);
    if (fingerprint !== null && check !== fingerprint) return { ...evidence, witness: null };
    fingerprint = check;
    evidence.checked = count;
    const index = a.values.findIndex((v, i) => !isDeepStrictEqual(v, b.values[i]));
    const original = a.values[index],
      mutated = b.values[index],
      args = domain.inputs[index];
    if (index !== -1 && original !== undefined && mutated !== undefined && args)
      evidence.witness = { args, original, mutated };
  }
  evidence.outputsSha256 = fingerprint;
  if (evidence.witness) evidence.status = "different";
  else if (domain.scope === "complete") evidence.status = "equivalent-in-domain";
  return evidence;
}
