import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { z } from "zod";
import { hash } from "../../src/safety.js";
import {
  runVisual,
  type VisualConfig,
  visualResultSchema,
  visualSchema,
} from "../../src/visual.js";

const roots: string[] = [];
function makeProject() {
  const scratch = join(process.cwd(), ".scratch");
  mkdirSync(scratch, { recursive: true });
  const root = mkdtempSync(join(scratch, "visual-"));
  roots.push(root);
  const dir = join(root, ".missedcase", "visual", "run");
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(root, "page.html"), html);
  return { root, dir };
}
const html = readFileSync(join(process.cwd(), "examples", "visual.html"), "utf8");
const config: VisualConfig = {
  synthetic: true,
  source: { file: "page.html" },
  capture: "booking",
  text: "heading",
  separate: ["item", "form"],
  form: { field: "name", submit: "save", count: "count" },
  latencyMs: 25,
  settleMs: 60,
};
afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

it("requires deliberate, project-relative or loopback-only synthetic input", () => {
  expect(visualSchema.parse(config)).toEqual(config);
  for (const source of [
    { file: "../page.html" },
    { file: "private.txt" },
    { file: ".env/page.html" },
    { port: 4173, path: "//host" },
    { port: 4173, path: "/../x" },
    { port: 4173, path: "/ok", host: "host" },
    { port: 80, path: "/ok" },
    { port: 4173, path: "/?query" },
  ]) {
    expect(visualSchema.safeParse({ ...config, source }).success).toBe(false);
  }
  expect(visualSchema.safeParse({ ...config, synthetic: false }).success).toBe(false);
  expect(visualSchema.safeParse({ ...config, capture: "*" }).success).toBe(false);
  expect(z.toJSONSchema(visualSchema)).toHaveProperty("properties");
  expect(z.toJSONSchema(visualResultSchema)).toHaveProperty("properties");
});

it("refuses to write outside the local visual artifact folder", async () => {
  const { root, dir } = makeProject();
  const result = await runVisual(root, config, root);
  expect(result.status).toBe("inconclusive");
  expect(result.browser).toBeNull();
  const note = join(dir, "review.txt");
  writeFileSync(note, "keep");
  expect((await runVisual(root, config, dir)).status).toBe("inconclusive");
  expect(readFileSync(note, "utf8")).toBe("keep");
});

describe.runIf(process.env.MISSEDCASE_VISUAL_TESTS === "1")(
  "isolated Chromium observations",
  () => {
    it("tests an interactive fixture at two widths and saves only verified component crops", async () => {
      const { root, dir } = makeProject();
      const result = await runVisual(root, config, dir);
      expect(visualResultSchema.parse(result)).toEqual(result);
      expect(result.status, JSON.stringify(result)).toBe("passed");
      expect(result.browser).toMatch(/^Chromium/);
      expect(result.fixtureSha256).toBe(hash(html));
      expect(result.views.map((v) => v.width)).toEqual([360, 1280]);
      expect(readdirSync(dir)).toHaveLength(8);
      for (const view of result.views) {
        expect(view.checks).toHaveLength(10);
        expect(view.screenshots.map((s) => s.step)).toEqual(["initial", "long", "empty", "form"]);
        expect(view.shiftsPx.long).toBeGreaterThan(0);
        expect(view.readyMs).toBeGreaterThanOrEqual(20);
        expect(view.checks.at(-1)).toMatchObject({
          observed: 1,
          minimum: 1,
          maximum: 1,
          passed: true,
        });
        for (const item of view.screenshots) {
          const data = readFileSync(join(dir, item.file));
          expect(hash(data)).toBe(item.sha256);
          expect(data.toString("ascii", 1, 4)).toBe("PNG");
          expect(item.width).toBeLessThan(view.width);
        }
      }
      expect(JSON.stringify(result)).not.toContain("birdhouse");
      expect(readFileSync(join(root, "page.html"), "utf8")).toBe(html);
    });

    it("detects overlap, movement, overflow, duplicate operations, missing names and unreachable controls", async () => {
      const { root, dir } = makeProject();
      writeFileSync(
        join(root, "page.html"),
        html
          .replace("overflow-wrap: anywhere", "white-space: nowrap")
          .replace("margin: 22px 0", "margin: -6px 0")
          .replace("First name ", "")
          .replace('name="guest"', 'name="guest" tabindex="-1"')
          .replace("String(guests.size)", "String(Number(count.textContent)+1)"),
      );
      const result = await runVisual(root, { ...config, maxShiftPx: 0, maxReadyMs: 1 }, dir);
      expect(result.status, JSON.stringify(result)).toBe("failed");
      for (const view of result.views)
        expect(view.checks.at(-1)).toMatchObject({ observed: 2, passed: false });
      const failed = result.views
        .flatMap((v) => v.checks)
        .filter((c) => !c.passed)
        .map((c) => c.expectation);
      for (const target of [
        "overflow",
        "Intersection",
        "movement",
        "double click",
        "accessible",
        "Unreachable",
        "Time to visible",
      ]) {
        expect(
          failed.some((message) => message.includes(target)),
          target,
        ).toBe(true);
      }
    });

    it("stops a slow scenario before saving an incomplete visual verdict", async () => {
      const { root, dir } = makeProject();
      const result = await runVisual(root, { ...config, latencyMs: 1200, timeoutMs: 100 }, dir);
      expect(result.status).toBe("inconclusive");
      expect(result.reason).toContain("time budget");
      expect(result.browser).toBeNull();
      expect(result.views).toEqual([]);
      expect(readdirSync(dir)).toEqual([]);
    });

    it("avoids storing likely private text in screenshots or JSON", async () => {
      const { root, dir } = makeProject();
      const marker = "/home/example/fixture";
      writeFileSync(join(root, "page.html"), html.replace("Build a birdhouse", marker));
      const result = await runVisual(root, config, dir);
      expect(result.status).toBe("inconclusive");
      expect(result.reason).toContain("Viewport 360px");
      expect(result.reason).toContain("private data");
      expect(JSON.stringify(result)).not.toContain(marker);
      expect(readdirSync(dir)).toEqual([]);
    });

    it("fetches one HTML document without following redirects or forwarding page requests", async () => {
      const { root, dir } = makeProject();
      const requests: string[] = [];
      const server = createServer((req, res) => {
        requests.push(req.url ?? "");
        if (req.url === "/redirect") {
          res.writeHead(302, { location: "/ignored" }).end();
          return;
        }
        res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
        res.end(
          req.url === "/cross"
            ? `${html}<script>fetch("http://127.0.0.1:${req.socket.localPort}/forbidden").catch(()=>{})</script>`
            : html,
        );
      });
      await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
      try {
        const address = server.address();
        if (!address || typeof address === "string") throw new Error("Missing local port");
        for (const path of ["/redirect", "/fixture", "/cross"]) {
          const destination = join(dir, path.slice(1));
          mkdirSync(destination);
          const result = await runVisual(
            root,
            { ...config, form: undefined, source: { port: address.port, path } },
            destination,
          );
          expect(result.status, result.reason).toBe(
            path === "/fixture" ? "passed" : "inconclusive",
          );
          if (path === "/redirect") expect(readdirSync(destination)).toEqual([]);
          if (path === "/fixture") expect(readdirSync(destination)).toHaveLength(6);
          if (path === "/cross") expect(result.reason).toContain("external requests");
        }
        expect(requests).toEqual(["/redirect", "/fixture", "/cross"]);
      } finally {
        server.close();
      }
    });
  },
);
