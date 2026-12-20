import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { Ajv2020 } from "ajv/dist/2020.js";
import { expect, it } from "vitest";
import { z } from "zod";
import { configSchema } from "../../src/config.js";
import { reportSchema } from "../../src/report.js";
import { visualResultSchema } from "../../src/visual.js";

// Independent pins from the distributed beta archive. Review changes against the v1 contract.
it.each([
  ["config", "372fcd290e9c827d0ca81f7705dfd0031e57da71a1b5578b71049955ef26f320"],
  ["report", "8c32955ea0776232890c7ee9f89d0829dc90dbddf97f3960601baa42cb8421a5"],
])("preserves the published v1 %s schema", (name, hash) => {
  const schema = JSON.parse(readFileSync(`schemas/missedcase-${name}.v1.schema.json`, "utf8"));
  expect(createHash("sha256").update(JSON.stringify(schema)).digest("hex")).toBe(hash);
});

it.each([
  ["config", configSchema],
  ["report", reportSchema],
  ["visual", visualResultSchema],
] as const)("publishes a valid, current JSON Schema for %s", (name, schema) => {
  const revision = name === "visual" ? "v1" : "v1.1";
  const file = JSON.parse(
    readFileSync(`schemas/missedcase-${name}.${revision}.schema.json`, "utf8"),
  );
  const generated = z.toJSONSchema(schema, {
    target: "draft-2020-12",
    io: name === "config" ? "input" : "output",
    reused: "ref",
  });
  expect(file).toEqual({
    ...generated,
    $id: expect.stringContaining("DevModee/missedcase"),
    title: `MissedCase ${name} v1`,
  });
  const ajv = new Ajv2020({ strict: false, validateFormats: false });
  const validate = ajv.compile(file);
  expect(validate({ version: 1, suite: { runner: "node" } })).toBe(name === "config");
  expect(validate({ command: ["anything"] })).toBe(false);
});
