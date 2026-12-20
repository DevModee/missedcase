import { readFileSync } from "node:fs";
import { Ajv2020 } from "ajv/dist/2020.js";
import { expect, it } from "vitest";
import { z } from "zod";
import { configSchema } from "../../src/config.js";
import { reportSchema } from "../../src/report.js";
import { visualResultSchema } from "../../src/visual.js";

it.each([
  ["config", configSchema],
  ["report", reportSchema],
  ["visual", visualResultSchema],
] as const)("publishes a valid, current JSON Schema for %s", (name, schema) => {
  const file = JSON.parse(readFileSync(`schemas/missedcase-${name}.v1.schema.json`, "utf8"));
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
