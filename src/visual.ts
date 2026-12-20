import { mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { get } from "node:http";
import { createRequire } from "node:module";
import { join, relative, sep } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import type { Browser, Locator, Page } from "playwright";
import { z } from "zod";
import { assertPublicData, digest, hash, inside, projectFile, readText } from "./safety.js";

const testId = z.string().regex(/^[a-zA-Z][a-zA-Z0-9_-]{0,63}$/);
const source = z.union([
  z.strictObject({
    file: z
      .string()
      .regex(/\.html?$/i)
      .refine(projectFile),
  }),
  z.strictObject({
    port: z.int().min(1024).max(65535),
    path: z
      .string()
      .max(256)
      .regex(/^\/(?:[a-zA-Z0-9_-]+\/)*[a-zA-Z0-9_-]*(?:\.[a-zA-Z0-9_-]+)?$/),
  }),
]);

export const visualSchema = z.strictObject({
  synthetic: z.literal(true),
  source,
  capture: testId,
  text: testId,
  separate: z.tuple([testId, testId]),
  form: z.strictObject({ field: testId, submit: testId, count: testId }).optional(),
  latencyMs: z.int().min(10).max(2000).optional(),
  settleMs: z.int().min(20).max(2000).optional(),
  maxReadyMs: z.int().min(1).max(10000).optional(),
  timeoutMs: z.int().min(100).max(120000).optional(),
  maxShiftPx: z.int().min(0).max(2000).optional(),
});
export type VisualConfig = z.infer<typeof visualSchema>;

const step = z.enum(["initial", "long", "empty", "form"]);
const observation = z.strictObject({
  step,
  expectation: z.string(),
  observed: z.number(),
  minimum: z.number(),
  maximum: z.number(),
  passed: z.boolean(),
});
const screenshot = z.strictObject({
  step,
  file: z.string(),
  sha256: z.string(),
  width: z.number(),
  height: z.number(),
});
const viewSchema = z.strictObject({
  width: z.number(),
  height: z.number(),
  latencyMs: z.number(),
  settleMs: z.number(),
  readyMs: z.number().nullable(),
  checks: z.array(observation),
  screenshots: z.array(screenshot),
  shiftsPx: z.strictObject({ long: z.number(), empty: z.number() }),
});
type View = z.infer<typeof viewSchema>;
type Step = z.infer<typeof step>;

export const visualResultSchema = z.strictObject({
  schemaVersion: z.literal(1),
  steps: z.array(z.string()),
  status: z.enum(["passed", "failed", "inconclusive"]),
  reason: z.string(),
  browser: z.string().nullable(),
  playwright: z.string().nullable(),
  planSha256: z.string(),
  fixtureSha256: z.string().nullable(),
  views: z.array(viewSchema),
});
export type VisualResult = z.infer<typeof visualResultSchema>;

// Obtain one public fixture. No browser cookies, proxy, redirects or page-provided URLs.
async function fixture(root: string, target: VisualConfig["source"]): Promise<string> {
  if ("file" in target) return readText(root, target.file);
  return new Promise((resolve, reject) => {
    const request = get(
      {
        hostname: "127.0.0.1",
        port: target.port,
        path: target.path,
        agent: false,
        signal: AbortSignal.timeout(5000),
      },
      (response) => {
        if (
          response.statusCode !== 200 ||
          !/^text\/html(?:\s*;|$)/i.test(response.headers["content-type"] ?? "")
        ) {
          response.destroy();
          reject(new Error("Expected HTML."));
          return;
        }
        const chunks: Buffer[] = [];
        let size = 0;
        response.on("error", reject);
        response.on("data", (chunk: Buffer) => {
          size += chunk.length;
          if (size > 1024 * 1024) response.destroy(new Error("Fixture too large."));
          else chunks.push(chunk);
        });
        response.on("end", () => resolve(Buffer.concat(chunks).toString("utf8")));
      },
    );
    request.on("error", reject);
  });
}

function record(
  view: View,
  stage: Step,
  expectation: string,
  observed: number,
  maximum = 0,
  minimum = 0,
) {
  view.checks.push({
    step: stage,
    expectation,
    observed,
    minimum,
    maximum,
    passed: observed >= minimum && observed <= maximum,
  });
}

async function bounds(element: Locator) {
  // Screenshotting a tall crop can scroll the page. Measure in document coordinates.
  const box = await element.evaluate((node) => {
    const { x, y, width, height } = node.getBoundingClientRect();
    return { x: x + window.scrollX, y: y + window.scrollY, width, height };
  });
  if (!(await element.isVisible()) || box.width <= 0 || box.height <= 0)
    throw new Error("Expected a visible element.");
  return box;
}

async function capture(
  view: View,
  stage: Step,
  crop: Locator,
  config: VisualConfig,
  artifactDir: string,
) {
  const box = await bounds(crop);
  if (box.width > 4096 || box.height > 4096) throw new Error("Capture is too large.");
  // Exclude the surrounding page and mask even synthetic form controls.
  assertPublicData(await crop.innerText());
  const target = `[data-testid="${config.capture}"][data-missedcase-safe]`;
  const png = await crop.screenshot({
    animations: "disabled",
    caret: "hide",
    scale: "css",
    mask: [crop.page().locator("input,textarea,select,[contenteditable],[data-private]")],
    maskColor: "#50555b",
    style: `body *:not(${target}):not(${target} *):not(:has(${target})) { visibility:hidden !important; }`,
  });
  const file = `${view.width}-${stage}.png`;
  writeFileSync(inside(artifactDir, file), png, { flag: "wx", mode: 0o600 });
  view.screenshots.push({
    step: stage,
    file,
    sha256: hash(png),
    width: png.readUInt32BE(16),
    height: png.readUInt32BE(20),
  });
}

async function geometry(view: View, stage: Step, crop: Locator, config: VisualConfig) {
  const [first, second] = config.separate;
  const a = await bounds(crop.getByTestId(first));
  const b = await bounds(crop.getByTestId(second));
  const dx = Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x);
  const dy = Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y);
  const overflow = await crop.evaluate((node) =>
    Math.max(
      node.scrollWidth - node.clientWidth,
      document.documentElement.scrollWidth - document.documentElement.clientWidth,
    ),
  );
  record(view, stage, "Horizontal overflow in CSS pixels", overflow, 1);
  record(
    view,
    stage,
    "Intersection of designated components in square CSS pixels",
    Math.max(0, dx) * Math.max(0, dy),
  );
  return b;
}

async function readCount(counter: Locator) {
  if (!(await counter.isVisible())) throw new Error("Expected a visible counter.");
  const value = (await counter.innerText()).trim();
  if (!/^\d{1,6}$/.test(value)) throw new Error("Expected a numeric counter.");
  return Number(value);
}

async function formChecks(
  view: View,
  page: Page,
  crop: Locator,
  form: NonNullable<VisualConfig["form"]>,
) {
  const field = crop.getByTestId(form.field);
  const submit = crop.getByTestId(form.submit);
  const counter = crop.getByTestId(form.count);
  const initial = await readCount(counter);
  const namedField = await field.and(crop.getByRole("textbox", { name: /\S/ })).count();
  const namedButton = await submit.and(crop.getByRole("button", { name: /\S/ })).count();
  record(
    view,
    "form",
    "Controls missing an accessible name or expected role",
    2 - namedField - namedButton,
  );
  await field.fill("");
  // Start at the boundary of the opted-in component, not the previously filled field.
  await crop.evaluate((node) => {
    const prior = node.getAttribute("tabindex");
    node.setAttribute("tabindex", "-1");
    (node as HTMLElement).focus({ preventScroll: true });
    if (prior === null) node.removeAttribute("tabindex");
    else node.setAttribute("tabindex", prior);
  });
  let reachedField = false;
  let reachedSubmit = false;
  for (let i = 0; i < 20 && !reachedSubmit; i++) {
    await page.keyboard.press("Tab");
    reachedField ||= await field.evaluate((node) => node === document.activeElement);
    if (await submit.evaluate((node) => node === document.activeElement)) {
      reachedSubmit = reachedField;
      break;
    }
  }
  record(
    view,
    "form",
    "Unreachable field or submit button in forward Tab order",
    Number(!reachedSubmit),
  );
  if (reachedSubmit) await page.keyboard.press("Enter");
  else await submit.click();
  await delay(view.settleMs);
  const before = await readCount(counter);
  record(view, "form", "Operations after an empty submission", before - initial);
  await field.fill("Ada");
  await submit.dblclick();
  await delay(view.settleMs);
  const after = await readCount(counter);
  record(view, "form", "Operations after a double click", after - before, 1, 1);
}

const policy = [
  "default-src 'none'",
  "script-src 'unsafe-inline'",
  "style-src 'unsafe-inline'",
  "img-src data:",
  "base-uri 'none'",
  "form-action 'none'",
  "frame-src 'none'",
].join("; ");

async function checkView(
  browser: Browser,
  html: string,
  config: VisualConfig,
  view: View,
  dir: string,
  progress: (hint: string) => void,
) {
  progress(
    "Chromium could not prepare the viewport. Check the installed browser and available resources.",
  );
  const context = await browser.newContext({
    viewport: { width: view.width, height: view.height },
    serviceWorkers: "block",
    offline: true,
    acceptDownloads: false,
    reducedMotion: "reduce",
    timezoneId: "UTC",
    locale: "en-US",
  });
  try {
    context.setDefaultTimeout(3500);
    context.setDefaultNavigationTimeout(10000);
    let interrupted = false;
    let loaded = false;
    const documentURL = "http://127.0.0.1/fixture";
    await context.routeWebSocket("**/*", (socket) => {
      interrupted = true;
      return socket.close();
    });
    await context.route("**/*", async (route) => {
      const request = route.request();
      if (loaded || request.url() !== documentURL || request.resourceType() !== "document") {
        interrupted = true;
        return route.abort();
      }
      loaded = true;
      await delay(view.latencyMs);
      if (context.isClosed()) return;
      return route.fulfill({
        contentType: "text/html; charset=utf-8",
        body: html,
        headers: { "Content-Security-Policy": policy, "X-DNS-Prefetch-Control": "off" },
      });
    });
    const page = await context.newPage();
    page.on("pageerror", () => {
      interrupted = true;
    });
    page.on("popup", () => {
      interrupted = true;
    });
    await page.addInitScript(() => {
      document.addEventListener("securitypolicyviolation", () => {
        document.documentElement.dataset.blocked = "true";
      });
    });
    progress(
      "The synthetic document could not load. Check inline scripts and browser startup time.",
    );
    const started = performance.now();
    await page.goto(documentURL, { waitUntil: "load" });
    await page.addStyleTag({
      content:
        "*, *::before, *::after {font-family:Arial,sans-serif !important; animation:none !important; transition:none !important;}",
    });
    await page.evaluate(() => document.fonts.ready.then(() => undefined));
    progress("Check that the capture test ID names a visible element marked data-missedcase-safe.");
    const crop = page.getByTestId(config.capture).and(page.locator("[data-missedcase-safe]"));
    await crop.waitFor({ state: "visible" });
    view.readyMs = Math.round(performance.now() - started);
    if (config.maxReadyMs !== undefined)
      record(
        view,
        "initial",
        "Time to visible crop in milliseconds",
        view.readyMs,
        config.maxReadyMs,
      );
    progress(
      "Check the text and component test IDs and remove private data from the synthetic crop.",
    );
    const text = crop.getByTestId(config.text);
    if (!(await text.evaluate((node) => node.childElementCount === 0)))
      throw new Error("Use a text-only element.");
    const original = await text.textContent();
    const start = await geometry(view, "initial", crop, config);
    await capture(view, "initial", crop, config, dir);
    for (const stage of ["long", "empty"] as const) {
      await text.evaluate(
        (node, value) => {
          node.textContent = value;
        },
        stage === "long" ? "W".repeat(128) : "",
      );
      const current = await geometry(view, stage, crop, config);
      const shift = Math.round(Math.hypot(current.x - start.x, current.y - start.y));
      view.shiftsPx[stage] = shift;
      if (config.maxShiftPx !== undefined)
        record(view, stage, "Anchor movement in CSS pixels", shift, config.maxShiftPx);
      await capture(view, stage, crop, config, dir);
    }
    await text.evaluate((node, value) => {
      node.textContent = value;
    }, original);
    if (config.form) {
      progress("Check the form controls, numeric counter and crop after submitting the form.");
      await formChecks(view, page, crop, config.form);
      await capture(view, "form", crop, config, dir);
    }
    progress(
      "Use a self-contained fixture without external requests, navigation, popups or script errors.",
    );
    if (
      interrupted ||
      page.url() !== documentURL ||
      (await page.locator("html[data-blocked]").count())
    ) {
      throw new Error("Page was not self-contained.");
    }
  } finally {
    await context.close();
  }
}

export async function runVisual(
  root: string,
  config: VisualConfig,
  artifactDir: string,
): Promise<VisualResult> {
  const result: VisualResult = {
    schemaVersion: 1,
    steps: [
      "Load the delayed synthetic document in a clean context. Measure the crop and the two components.",
      "Replace the designated text with 128 W characters, then with an empty string. Measure each state and restore the original.",
      ...(config.form
        ? [
            "Clear the field and use Tab to reach the submit button. Submit an empty form. Fill Ada and double click the button. Check the counter after each submission.",
          ]
        : []),
    ],
    status: "inconclusive",
    reason: "Choose an approved synthetic HTML fixture and a fresh local artifact directory.",
    planSha256: digest(config),
    fixtureSha256: null,
    browser: null,
    playwright: null,
    views: [],
  };
  let browser: Browser | undefined;
  let home: string | undefined;
  let deadline: NodeJS.Timeout | undefined;
  let expired = false;
  try {
    visualSchema.parse(config);
    assertPublicData(config);
    const path = relative(root, artifactDir).split(sep).join("/");
    if (!path.startsWith(".missedcase/visual/")) return result;
    const dir = inside(root, path);
    if (readdirSync(dir).length > 0) return result;
    // Both viewport navigations pay the configured delay sequentially. Avoid
    // closing Chromium mid-navigation when the plan cannot possibly finish.
    if (2 * (config.latencyMs ?? 120) >= (config.timeoutMs ?? 30000)) {
      result.reason =
        "The visual time budget cannot cover both simulated delays. Reduce latencyMs or increase timeoutMs.";
      return result;
    }
    result.reason =
      "Install Playwright and its Chromium headless shell in this project. See docs/visual.md.";
    const load = createRequire(join(root, "package.json"));
    const { chromium } = load("playwright") as typeof import("playwright");
    result.playwright = String(load("playwright/package.json").version);
    result.reason =
      "Chromium could not start. Install the matching headless shell and check that the OS permits sandboxed browser processes.";
    home = mkdtempSync(join(dir, "browser-"));
    const env: Record<string, string> = {};
    for (const [key, value] of Object.entries(process.env)) {
      if (value && /^(?:SystemRoot|WINDIR|PATH|LANG)$/i.test(key)) env[key] = value;
    }
    for (const key of [
      "HOME",
      "USERPROFILE",
      "APPDATA",
      "LOCALAPPDATA",
      "XDG_CONFIG_HOME",
      "XDG_CACHE_HOME",
      "TEMP",
      "TMP",
      "TMPDIR",
    ])
      env[key] = home;
    browser = await chromium.launch({
      headless: true,
      chromiumSandbox: true,
      timeout: 15000,
      args: [
        "--no-proxy-server",
        "--host-resolver-rules=MAP * ~NOTFOUND",
        "--force-webrtc-ip-handling-policy=disable_non_proxied_udp",
      ],
      env,
    });
    result.browser = `Chromium ${browser.version()}`;
    result.reason =
      "Use a readable synthetic HTML file or a loopback endpoint returning HTML without redirects (1 MiB maximum).";
    const html = await fixture(root, config.source);
    result.fixtureSha256 = hash(html);
    deadline = setTimeout(() => {
      expired = true;
      result.reason =
        "The visual time budget expired. Check the fixture for blocked interactions or increase visual.timeoutMs.";
      void browser?.close().catch(() => undefined);
    }, config.timeoutMs ?? 30000).unref();
    for (const width of [360, 1280]) {
      const view: View = {
        width,
        height: 800,
        latencyMs: config.latencyMs ?? 120,
        settleMs: config.settleMs ?? 200,
        readyMs: null,
        checks: [],
        screenshots: [],
        shiftsPx: { long: 0, empty: 0 },
      };
      result.views.push(view);
      await checkView(browser, html, config, view, dir, (hint) => {
        if (!expired) result.reason = `Viewport ${width}px. ${hint}`;
      });
      if (expired) return result;
    }
    const failed = result.views.some((v) => v.checks.some((check) => !check.passed));
    result.status = failed ? "failed" : "passed";
    result.reason = failed
      ? "An explicit visual or interaction expectation failed. Inspect the affected step and crop."
      : "All configured observations passed at both viewport widths.";
    return result;
  } catch {
    return result;
  } finally {
    clearTimeout(deadline);
    await browser?.close().catch(() => undefined);
    if (home) {
      try {
        rmSync(home, { recursive: true, force: true, maxRetries: 3 });
      } catch {
        result.status = "inconclusive";
        result.reason =
          "Chromium left temporary files. Close the browser and review the local artifact directory before sharing anything.";
      }
    }
  }
}
