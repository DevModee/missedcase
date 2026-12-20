import { expect, it } from "vitest";
import { configSchema } from "../../src/config.js";
import { snapshots } from "../../src/git.js";
import { candidatesFor, mutate, scan } from "../../src/mutation/operators.js";
import { repo } from "../repository.js";

const config = configSchema.parse({ version: 1 });
it("selects only changed executable tokens and records deleted ranges", () => {
  const r = repo();
  r.commit({
    "src/a b.ts": "export const zero = 1 + 1;\nexport const valid = (hour:number) => hour < 18;\n",
    "gone.js": "if (2 < 3) a();\n",
    "src/test.ts": "export const test = false",
  });
  r.commit({
    "src/a b.ts": "export const zero = 1 + 1;\nexport const valid = (hour:number) => hour <= 18;\n",
    "src/test.ts": "export const test = true",
    "types.d.ts": "type OK=true",
    "build/index.ts": "if (x>4) foo()",
    "abc.spec.ts": "test(true)",
    "src/generated.ts": "// @generated\nconst x=3+4",
  });
  r.git("rm", "-q", "gone.js");
  const pair = snapshots(r.root, { base: "HEAD^", worktree: true });
  const result = scan(pair, config, true);
  expect(result.changes.find((c) => c.file === "gone.js")?.removed).toEqual([{ start: 1, end: 1 }]);
  expect(result.list).toMatchObject([
    {
      file: "src/a b.ts",
      operator: "boundary",
      from: "<=",
      to: "<",
      line: 2,
      callable: "valid",
      operandType: "number",
    },
  ]);
  const candidate = result.list[0];
  if (!candidate) throw new Error("Missing candidate");
  const changed = mutate(pair.head, candidate);
  expect(changed.get(candidate.file)).toBe(pair.base?.files.get(candidate.file)?.toString());
  expect(scan(pair, config, false).list).toHaveLength(2);
  expect(() => mutate(pair.head, { ...candidate, to: "?" })).toThrow(/no longer matches/);
});

it("does not mutate a comment-only line, even next to an operator", () => {
  const r = repo();
  r.commit({ "index.js": "const n = 2 > 3; // old\n" });
  r.commit({ "index.js": "const n = 2 > 3; // new <= &&\n" });
  const pair = snapshots(r.root, { worktree: false });
  expect(scan(pair, config, true).list).toEqual([]);
  expect(scan(pair, config, false).list).toHaveLength(1);
});
it("ignores types and tokens embedded in literals while retaining executable booleans", () => {
  const list = candidatesFor(
    "a.ts",
    `
    type X = true | false;
    declare function skip(p: true): false;
    export const str = "=== / &&";
    export const f = (x: string) => x === "a" && true;
  `,
  );
  expect(list.map((x) => x.from)).toEqual(["===", "&&", "true"]);
  expect(list[0]?.operandType).toBe("string");
  expect(candidatesFor("a.ts", "const x = n+-y")).toEqual([]);
});

it("only recognizes generated markers in a source header", () => {
  expect(
    candidatesFor("source.js", "export const msg = 'Do not edit the profile'; const flag=true;"),
  ).toHaveLength(1);
  expect(candidatesFor("source.js", "/* do not edit */\nconst flag=true;")).toHaveLength(0);
});

it("resolves numeric loop bounds and rejects shadowed or unresolved operands", () => {
  const types = (body: string) =>
    candidatesFor("src/limits.ts", body)
      .filter((c) => c.operator === "boundary")
      .map((c) => c.operandType);
  expect(
    types(`export function f(n:number) {
    const size: number = n;
    for(let i = 1; i <= size; i++) {}
    for(let j:number = 1; j <= Math.sqrt(n); j++) {}
    return Math.abs(n - 2) <= 1;
  }`),
  ).toEqual(["number", "number", "number"]);
  expect(
    types(`export const f = (Math: {sqrt(n:number):number}, n:number) => Math.sqrt(n) <= 1;`),
  ).toEqual(["unknown"]);
  expect(types(`import { n } from "./outside"; export const f = () => n < 10;`)).toEqual([
    "unknown",
  ]);
  expect(types(`export function f(n:number) { { const n = "2"; return n < 10; } }`)).toEqual([
    "unknown",
  ]);
});
