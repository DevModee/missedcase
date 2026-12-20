import { createInterface } from "node:readline";
import { z } from "zod";
import { readReport, runId, version } from "./report.js";
import { publicMessage } from "./safety.js";

const request = z.object({
  jsonrpc: z.literal("2.0"),
  id: z.union([z.string(), z.number()]).optional(),
  method: z.string(),
  params: z.unknown().optional(),
});
const tool = {
  name: "missedcase_report",
  description:
    "Read local MissedCase verdicts and mutation locations. Does not execute tests or return source, arguments or test titles.",
  inputSchema: {
    type: "object",
    properties: { id: { type: "string", pattern: "^MC-[A-F0-9]{20}$" } },
    additionalProperties: false,
  },
  annotations: { readOnlyHint: true, openWorldHint: false },
};
const call = z.object({
  name: z.literal(tool.name),
  arguments: z.strictObject({ id: runId.optional() }).default({}),
});
export function handler(root: string) {
  let state: "new" | "requested" | "ready" = "new";
  return (line: string) => {
    const error = (code: number, message: string, id: string | number | null = null) => ({
      jsonrpc: "2.0",
      id,
      error: { code, message },
    });
    let value: unknown;
    try {
      value = JSON.parse(line);
    } catch {
      return error(-32700, "Parse error");
    }
    const parsed = request.safeParse(value);
    if (!parsed.success) return error(-32600, "Invalid request");
    const { id, method, params } = parsed.data;
    if (id === undefined) {
      if (method === "notifications/initialized" && state === "requested") state = "ready";
      return;
    }
    const respond = (result: unknown) => ({ jsonrpc: "2.0", id, result });
    if (method === "ping") return respond({});
    if (method === "initialize" && state === "new") {
      if (
        !z
          .object({
            protocolVersion: z.string(),
            capabilities: z.object({}),
            clientInfo: z.object({ name: z.string(), version: z.string() }),
          })
          .safeParse(params).success
      )
        return error(-32602, "Invalid initialization parameters", id);
      state = "requested";
      return respond({
        protocolVersion: "2025-06-18",
        capabilities: { tools: {} },
        serverInfo: { name: "missedcase", version },
      });
    }
    if (state !== "ready") return error(-32002, "Initialize the server first", id);
    if (method === "tools/list") return respond({ tools: [tool] });
    if (method !== "tools/call") return error(-32601, "Method not found", id);
    const input = call.safeParse(params);
    if (!input.success) return error(-32602, "Use missedcase_report with an optional run ID", id);
    try {
      const r = readReport(root, input.data.arguments.id);
      const rows = r.mutation?.results.filter((row) => row.status !== "detected") ?? [];
      const data = {
        id: r.id,
        status: r.status,
        baseline: r.baseline?.status,
        partial: r.budget.partial,
        cases: r.cases.map((c) => ({ id: c.id, verdict: c.verdict })),
        properties: r.properties.map((p) => ({ id: p.id, verdict: p.verdict })),
        summary: r.mutation?.summary,
        fileThresholds: r.mutation?.files?.filter((f) => f.status !== "passed").slice(0, 50),
        omitted: Math.max(0, rows.length - 50),
        findings: rows.slice(0, 50).map(({ candidate: c, status }) => ({
          file: c.file,
          line: c.line,
          column: c.column,
          status,
        })),
      };
      return respond({ content: [{ type: "text", text: JSON.stringify(data) }] });
    } catch (e) {
      return respond({ isError: true, content: [{ type: "text", text: publicMessage(e) }] });
    }
  };
}
export async function serve(root: string) {
  const handle = handler(root);
  for await (const line of createInterface({ input: process.stdin, crlfDelay: Infinity })) {
    const reply = handle(line);
    if (reply) process.stdout.write(`${JSON.stringify(reply)}\n`);
  }
}
