# MissedCase historical case selection

The [frozen manifest](selection.json) was selected on 2026-12-19 from upstream Git histories, before running any target. It contains **10 candidate fixes from five repositories** and **five negative controls**. All fixes are first-parent comparisons with a changed production module and a changed upstream test. Selection relied on reading the patches. This is a retrospective verification study. It cannot measure how often an independent reviewer would invent these tests.

The selected projects have permissive licenses, compact synchronous JavaScript entry points, input and output values representable in JSON and observable behavioral changes. Each selected entry point can be imported from source without installing runtime dependencies. Selection is purposive. Three repositories share a maintainer and several cases involve numeric precision, so the sample is clustered. Two cases per repository do not establish a population estimate.

## Cases

The first column links to the exact patch. Project names link to licenses at those revisions. Test links identify the upstream assertion used as the oracle.

| Case | Project | Context | Test | Selection reason |
| --- | --- | --- | --- | --- |
| [`versions-wildcard`](https://github.com/omichelsen/compare-versions/commit/d8ecb89937e4cc8d2705107d2288e82844d464bb) | [omichelsen/compare-versions](https://github.com/omichelsen/compare-versions/blob/d8ecb89937e4cc8d2705107d2288e82844d464bb/LICENSE) | [PR 49](https://github.com/omichelsen/compare-versions/pull/49) | [compare-versions](https://github.com/omichelsen/compare-versions/blob/d8ecb89937e4cc8d2705107d2288e82844d464bb/test/compare.mjs#L131) | Wildcards within the same major version |
| [`versions-validator`](https://github.com/omichelsen/compare-versions/commit/bac8066d877e3d85a11dc9fc5de0432c8faeebab) | [omichelsen/compare-versions](https://github.com/omichelsen/compare-versions/blob/bac8066d877e3d85a11dc9fc5de0432c8faeebab/LICENSE) | [Parent README](https://github.com/omichelsen/compare-versions/blob/0fc547725632c4e387dc80aff49a6e2704bd4dc3/README.md#L86-L95) | [validate](https://github.com/omichelsen/compare-versions/blob/bac8066d877e3d85a11dc9fc5de0432c8faeebab/test/validate.mjs#L26) | Distinguish a comparator from a version |
| [`array-index`](https://github.com/d3/d3-array/commit/f005cf8581fd23b1e98be69a84f6535873df10c4) | [d3/d3-array](https://github.com/d3/d3-array/blob/f005cf8581fd23b1e98be69a84f6535873df10c4/LICENSE) | [Issue 275](https://github.com/d3/d3-array/issues/275) | [quantileIndex](https://github.com/d3/d3-array/blob/f005cf8581fd23b1e98be69a84f6535873df10c4/test/quantile-test.js#L121) | Missing value before a median |
| [`array-step`](https://github.com/d3/d3-array/commit/24c015e4d894ee44af6cf6a2cc9e300b1885b0d9) | [d3/d3-array](https://github.com/d3/d3-array/blob/24c015e4d894ee44af6cf6a2cc9e300b1885b0d9/LICENSE) | [Issue 282](https://github.com/d3/d3-array/issues/282) | [nice](https://github.com/d3/d3-array/blob/24c015e4d894ee44af6cf6a2cc9e300b1885b0d9/test/nice-test.js#L50) | Outward interval rounding at a small step |
| [`url-directory`](https://github.com/sindresorhus/normalize-url/commit/320d9b3134ab2b3ef75cb8da49ec1b48c602b5d0) | [sindresorhus/normalize-url](https://github.com/sindresorhus/normalize-url/blob/320d9b3134ab2b3ef75cb8da49ec1b48c602b5d0/license) | [Issue 190](https://github.com/sindresorhus/normalize-url/issues/190) | [normalize-url](https://github.com/sindresorhus/normalize-url/blob/320d9b3134ab2b3ef75cb8da49ec1b48c602b5d0/test.js#L269) | Directory suffix with a trailing slash |
| [`url-port`](https://github.com/sindresorhus/normalize-url/commit/ef8df19efb52c353f539ec899e2a5f989d3c6726) | [sindresorhus/normalize-url](https://github.com/sindresorhus/normalize-url/blob/ef8df19efb52c353f539ec899e2a5f989d3c6726/license) | [Issue 195](https://github.com/sindresorhus/normalize-url/issues/195) | [normalize-url](https://github.com/sindresorhus/normalize-url/blob/ef8df19efb52c353f539ec899e2a5f989d3c6726/test.js#L251) | Bare local host and explicit port |
| [`bytes-subunit`](https://github.com/sindresorhus/pretty-bytes/commit/af55eb9728246bd279719f4c103c4fe320b0430f) | [sindresorhus/pretty-bytes](https://github.com/sindresorhus/pretty-bytes/blob/af55eb9728246bd279719f4c103c4fe320b0430f/license) | [Issue 89](https://github.com/sindresorhus/pretty-bytes/issues/89) | [pretty-bytes](https://github.com/sindresorhus/pretty-bytes/blob/af55eb9728246bd279719f4c103c4fe320b0430f/test.js#L51) | Precision below one byte |
| [`bytes-carry`](https://github.com/sindresorhus/pretty-bytes/commit/059c979e92cd24fa5836ef8eb8a07006700ab53a) | [sindresorhus/pretty-bytes](https://github.com/sindresorhus/pretty-bytes/blob/059c979e92cd24fa5836ef8eb8a07006700ab53a/license) | [PR 91](https://github.com/sindresorhus/pretty-bytes/pull/91) | [pretty-bytes](https://github.com/sindresorhus/pretty-bytes/blob/059c979e92cd24fa5836ef8eb8a07006700ab53a/test.js#L73) | Decimal rollover at exactly 999.5 |
| [`round-floor`](https://github.com/sindresorhus/round-to/commit/1fee72851238fd9cda1bb95a73100bae4f48bb93) | [sindresorhus/round-to](https://github.com/sindresorhus/round-to/blob/1fee72851238fd9cda1bb95a73100bae4f48bb93/license) | [Issue 31](https://github.com/sindresorhus/round-to/issues/31) | [roundToDown](https://github.com/sindresorhus/round-to/blob/1fee72851238fd9cda1bb95a73100bae4f48bb93/test.js#L149) | Flooring a large fractional number |
| [`round-large`](https://github.com/sindresorhus/round-to/commit/8b119524fb2dd70fd547a6be3bab4a58b731b467) | [sindresorhus/round-to](https://github.com/sindresorhus/round-to/blob/8b119524fb2dd70fd547a6be3bab4a58b731b467/license) | [Issue 32](https://github.com/sindresorhus/round-to/issues/32) | [roundTo](https://github.com/sindresorhus/round-to/blob/8b119524fb2dd70fd547a6be3bab4a58b731b467/test.js#L188) | Range error on a large integer |

Two contextual links are pull requests that expose code. A blind-generation arm would need separate, sanitized briefs that predate each patch. Even the issues may have been edited since publication. The [wildcard documentation](https://github.com/omichelsen/compare-versions/blob/2b5c00ad2067d2d3902ec0f88a8370974fedb99c/README.md#L11) predates that fix. For `versions-validator` no matching report was established. Its parent README distinguishes versions and ranges but the explicit comparator rule comes from the patch. Treat that criterion as retrospective.

For `array-index`, use only the missing-value scenario as the target. The patch also changes how empty arrays are represented. Earlier tests for that case may fail against the fix for a separate reason. For `array-step`, the issue concerns a downstream binning operation. The upstream test isolates the rounding helper. For `bytes-carry` the manifest selects the first iteration with exponent zero. Both rounding examples similarly select one row of a parameterized test. A thrown exception for `round-large` needs explicit attribution. A failing process alone is inconclusive.

## What counts as evidence

- **Revision pair.** `repo` is an owner/name on GitHub. `base` and `head` are full Git object IDs. Verify that the parent of `head` equals `base` before using a pair. Pin all inputs regardless of later releases.
- **Smoke check.** Run the distinct `control` example on both revisions before interpreting their behavior. A missing export, failed import or failed smoke check makes that pair inconclusive.
- **Parent baseline.** `baseline` holds three frozen input/output examples from the parent tests for the same function. Append `#L` and `line` to `baselineUrl` to see each source assertion. These 30 assertions across the ten cases form a small, manually selected subset. They cannot support claims about the entire original suite. Report any full upstream run separately and include failures caused by setup or API changes.
- **Regression probe.** `args` is a positional array. Apply the `export` binding in `module` to those arguments and compare the return value with `expected` using strict structural equality. Reuse the exact probe and baseline on both revisions. Record the assertion identity, actual result, control result and repetitions. Report whether the probe adds detection beyond that baseline. A pass on both sides remains in the denominator.
- **Negative controls.** [`versions-docs`](https://github.com/omichelsen/compare-versions/commit/0fc547725632c4e387dc80aff49a6e2704bd4dc3), [`array-docs`](https://github.com/d3/d3-array/commit/be0ae0d2b36ab91b833294ad2cfc5d5905acbd0f), [`url-version`](https://github.com/sindresorhus/normalize-url/commit/9fdbec885350f815008a2e050dc86f5c7b5d60c9), [`bytes-version`](https://github.com/sindresorhus/pretty-bytes/commit/deb9a2c6d2aaa2789e51411ebfcc7dd52446a2e9), [`round-version`](https://github.com/sindresorhus/round-to/commit/be72d413ba5057552f9ac052e97c2739331638da). Each pair changes only README content or the package version. The source and test files match byte for byte. Repeat a previously added regression assertion on both sides and expect two passes. Count a claimed regression as a false alarm, keep failed controls separate and report zero mutation candidates as no score.
- **Temporal split.** Use only proven patterns whose source fixes are ancestors of the target parent. Keep the target patch, its new assertion and later history out of training. Match generic and history-assisted limits, candidate deduplication and test selection. Record targets with no eligible evidence and report the paired subset size. Do not infer an improvement from fallback to identical candidates.

The [manifest](selection.json) contains data only. To verify its fingerprint from the repository root, run the following command with Node.js. It removes whitespace differences while preserving field and array order.

```sh
node --input-type=module -e "import {readFileSync} from 'node:fs';import {createHash} from 'node:crypto';const m=JSON.parse(readFileSync('benchmarks/selection.json','utf8'));console.log(createHash('sha256').update(JSON.stringify(m)).digest('hex'))"
```

Expected SHA-256 is `97633063ffe1b03fd72ffa92da01502c7b7cf02f3c71e0374064050cde344f12`. If a case needs correction, retain this selection in Git, document the change and report both denominators. Never replace a case because a tool failed to detect it.

## Setup and scope

Use an isolated checkout without credentials. Keep Git metadata and unrelated files outside the execution directory. The URL examples are text inputs and require no network requests. Import the selected ESM modules directly. Preserve `package.json` and the `src` tree for d3-array. Its barrel imports `internmap`, while the selected internal paths depend only on local modules. Use `index.mjs` explicitly for compare-versions because the checked-in CommonJS bundle can differ from the changed ESM source.

`node` and `runnerRange` are upstream declarations. A null value means no declared constraint, or a built-in runner. The full upstream entry point is `npm test` for every pair. Inspect those scripts first in a disposable environment. Some also invoke lint, coverage or type checks. For a comparison limited to the selected test file, use the corresponding upstream runner on `test`. In particular, the Vitest revision of d3-array uses a repository-specific alias. Running the historical parent tests against a fixed tree requires copying the original test files unchanged. Running only the tests shipped on each side cannot establish fail-before evidence.

`lockfile` and `lockBlob` identify the same lockfile on both sides by path and Git blob ID. compare-versions uses npm. d3-array uses Yarn for the median case and pnpm for the rounding case. The three remaining repositories did not track a lockfile in these pairs. Their development graphs are not exactly reconstructable from the package manifests alone. A full-suite experiment must capture independently resolved versions. Keep results of the dependency-free probes separate.

## Screening decisions

The search covered compact utility libraries. The table records examples reviewed and excluded before execution. No runtime result was used to choose among them.

| Candidate | Reason |
| --- | --- |
| [compare-versions module specifiers](https://github.com/omichelsen/compare-versions/commit/e10de90f990f0f5af75033bcd7a3e9d9a3c07d07) | Packaging and resolution change outside the functional oracle. |
| [d3-array invalid arguments](https://github.com/d3/d3-array/commit/2e7ffcc092a5148f038bddad67bc47263ebae67d) | Nontermination risk and an `undefined` oracle outside the JSON protocol. |
| [normalize-url combined changes](https://github.com/sindresorhus/normalize-url/commit/65f62ef482a617b601ec8fffbe77f310b3af454b) | Multiple normalization policies changed together. |
| [pretty-bytes unit spelling](https://github.com/sindresorhus/pretty-bytes/commit/246a046dc1ca287a8a0772189062567540e2836c) | No changed test in the same commit. |
| [round-to signed zero](https://github.com/sindresorhus/round-to/commit/2d22dfc78b72a0d31a02bd8d98bd4c02cdac2443) | JSON serialization would lose the sign under test. |
| [ms](https://github.com/vercel/ms), [clsx](https://github.com/lukeed/clsx), [ansi-regex](https://github.com/chalk/ansi-regex), [d3-format](https://github.com/d3/d3-format) | Candidate pairs involved a legacy CommonJS runner, function inputs, regular expression objects or a returned formatter. |
| [leven](https://github.com/sindresorhus/leven), [decamelize](https://github.com/sindresorhus/decamelize), [validator.js](https://github.com/validatorjs/validator.js) | Screening did not identify two narrowly documented fixes for leven. The other two remained alternatives after filling the five project slots. |

## Test data notices

The manifest adapts input and expected output values from the upstream tests linked above. No implementation files are distributed here.

### pretty-bytes, normalize-url and round-to

```text
MIT License

Copyright (c) Sindre Sorhus <sindresorhus@gmail.com> (https://sindresorhus.com)

Permission is hereby granted, free of charge, to any person obtaining a copy of this software and associated documentation files (the "Software"), to deal in the Software without restriction, including without limitation the rights to use, copy, modify, merge, publish, distribute, sublicense, and/or sell copies of the Software, and to permit persons to whom the Software is furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY, FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM, OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE SOFTWARE.
```

### compare-versions

```text
The MIT License (MIT)

Copyright (c) 2015-2021 Ole Michelsen

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```

### d3-array

```text
Copyright 2010-2023 Mike Bostock
Copyright 2010-2026 Mike Bostock

Permission to use, copy, modify, and/or distribute this software for any purpose
with or without fee is hereby granted, provided that the above copyright notice
and this permission notice appear in all copies.

THE SOFTWARE IS PROVIDED "AS IS" AND THE AUTHOR DISCLAIMS ALL WARRANTIES WITH
REGARD TO THIS SOFTWARE INCLUDING ALL IMPLIED WARRANTIES OF MERCHANTABILITY AND
FITNESS. IN NO EVENT SHALL THE AUTHOR BE LIABLE FOR ANY SPECIAL, DIRECT,
INDIRECT, OR CONSEQUENTIAL DAMAGES OR ANY DAMAGES WHATSOEVER RESULTING FROM LOSS
OF USE, DATA OR PROFITS, WHETHER IN AN ACTION OF CONTRACT, NEGLIGENCE OR OTHER
TORTIOUS ACTION, ARISING OUT OF OR IN CONNECTION WITH THE USE OR PERFORMANCE OF
THIS SOFTWARE.
```
