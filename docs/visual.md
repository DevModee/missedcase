# Check a local UI with Playwright

The [booking fixture](../examples/visual.html) accepts one reservation for a double click. MissedCase checks the visible counter, stresses the layout at two widths and saves cropped images for inspection. The visual command is opt-in. An ordinary `check` never opens a browser.

## Try the example

Use a trusted local project. The source checkout already lists Playwright as a development dependency. In a different project, install `playwright@1.66.1` as a development dependency and copy the HTML example into `examples/visual.html`. [Install the matching Chromium headless shell](https://playwright.dev/docs/browsers#chromium-headless-shell) once.

```sh
npm exec --offline -- playwright install chromium --only-shell
```

The browser installer downloads binaries. The `--offline` flag above restricts npm to the installed CLI. It does not turn off the browser download.

Save this as `visual.json` in the project root, or add its `visual` block to an existing version 1 configuration.

```json
{
  "version": 1,
  "visual": {
    "synthetic": true,
    "source": { "file": "examples/visual.html" },
    "capture": "booking",
    "text": "heading",
    "separate": ["item", "form"],
    "form": { "field": "name", "submit": "save", "count": "count" }
  }
}
```

Run `missedcase visual --config visual.json` with the installed CLI. From a built source checkout use `node dist/cli.js visual --config visual.json`. Inspect `.missedcase/visual/<run>/visual-report.json` and the PNGs beside it.

For a negative control, **in a scratch copy** of the HTML, replace `String(guests.size)` with `String(Number(count.textContent) + 1)` and point the configuration at that copy. The same double click now registers two operations. In the report the check for this step should have `observed: 2`, `minimum: 1`, `maximum: 1` and `passed: false`. Restore the original source reference and run again.

## The fixture contract

Give MissedCase **one self-contained UTF-8 HTML document with synthetic data**. A file must be inside the project. An alternative source such as `{"port":4173,"path":"/fixture"}` makes one unauthenticated HTTP GET to that path on IPv4 loopback. Use a dedicated read-only endpoint. It must return HTTP 200 with `text/html`, within five seconds and 1 MiB. Redirects, query strings, host overrides and requests through a browser session are unsupported.

Values such as `booking` are `data-testid` values. Mark exactly one safe crop with both `data-testid="booking"` and `data-missedcase-safe`. Put every other target inside it. Use a leaf node for `text`. The two `separate` components must stay visible, even when that text is empty. Pick two boxes whose intersection would be a defect.

Each run creates fresh offline Chromium contexts for **360 × 800** and **1280 × 800** CSS pixels. Both receive the same HTML, locale `en-US`, UTC, a fixed Arial/sans-serif font stack, reduced motion and disabled CSS transitions and animations.

| Step | Observation | Failure condition |
| --- | --- | --- |
| Initial | Delay delivery of the HTML, then time how long it takes the crop to appear | Exceeds `maxReadyMs` when configured |
| Initial, long and empty | Measure horizontal overflow of the crop and document, then the intersection area of the two components | Overflow above one CSS pixel or any positive intersection |
| Long and empty | Replace the chosen text with 128 consecutive `W` characters and then an empty string. Measure how far the second component moves from its initial position | Exceeds `maxShiftPx` when configured |
| Form, if present | Restore the original text. Look for a named textbox and button. Use up to 20 forward Tab presses to reach them in order | Missing accessible role or name, or unreachable controls |
| Form, if present | Submit an empty field with Enter, or click if the keyboard path failed. Fill `Ada` and double click the submit button | Counter changes on the empty submission or increases by anything other than one on the double click |

For the optional `form` step use a visible counter containing one to six decimal digits, an editable field and a button. Keep the fixture in memory and prevent native form navigation. Omit `form` to run only the layout checks.

`latencyMs` defaults to 120 and accepts 10–2,000. `settleMs` defaults to 200 and accepts 20–2,000. It sets the pause before each counter reading. `timeoutMs` limits the two scenarios together after browser launch and fixture acquisition, defaulting to 30,000 and accepting 100–120,000. If the two mandatory delays alone consume the whole budget, the result is inconclusive before launch. Browser launch has a separate 15-second limit. `maxReadyMs` accepts 1–10,000 and `maxShiftPx` accepts 0–2,000. Without explicit bounds, readiness and movement are observations only. Keep timing thresholds above expected host noise.

## Reviewing and repeating a result

Navigation can take up to 10 seconds. Individual locator operations have a 3.5-second default. Both share the overall scenario budget. If a viewport stops early, the report identifies the current step without copying browser errors or page text.

The report records the plan and HTML digests, Playwright and Chromium versions, viewports, steps, numeric observations, screenshot dimensions and SHA-256 digests. Rerun the same command with the same configuration and HTML. Compare the two input digests, browser version and failing observations. Different operating systems and fonts can change pixels. A pixel change alone never fails this check.

Missing browsers, unsupported sandbox settings, unreadable fixtures, missing targets, blocked dependencies, script errors, nonnumeric counters and exhausted budgets leave the run inconclusive. Inspect the reason and the last completed step. Use a non-root account with Chromium sandbox support. To repeat the browser integration tests from source, install the shell, set `MISSEDCASE_VISUAL_TESTS=1` and run `npm test -- tests/integration/visual.test.ts`.

### Boundaries

- This checks one page with inline scripts and styles. The browser receives the HTML from an intercepted request. It blocks service workers, WebSockets, further resource loads and form navigation. Use a dedicated fixture for a rendered component if the live app needs a server round trip. Only the initial HTML delivery is delayed.
- An empty text node tests layout under missing content. The counter tests local submission behavior. Neither observes a production API. The named controls and Tab order provide a partial functional accessibility check. A full accessibility audit requires more evidence.
- Use trusted code and only synthetic data. Chromium uses temporary storage and a restricted child environment. The launcher loads the project's installed Playwright package with local process permissions. Browser isolation is insufficient for running hostile fixtures.
- MissedCase [masks](https://playwright.dev/docs/api/class-locator#locator-screenshot) inputs, text areas, selects, editable regions and elements marked `data-private`. It rejects some sensitive-looking visible text before capturing. Styling, images, canvas content and unmarked text can still reveal data. Inspect all crops before sharing. Keep `.missedcase/` out of version control.
