# Check sequences of calls

A client retries a request after losing the response. Both submissions carry the same ID. The queue should still contain one item. Calling `submit` once per test would miss a duplicate.

Write the rule in `state.json` before inspecting the implementation. The model starts in `open`. Reading the count leaves it there. Submitting a request moves it to `sent`, where retrying that request must return the original count.

```json
{
  "version": 1,
  "module": "queue.mjs",
  "criterion": "Retrying the same request must leave one queued item.",
  "initial": "open",
  "depth": 3,
  "transitions": [
    {"from":"open", "export":"count", "expected":0, "to":"open"},
    {"from":"open", "export":"submit", "args":["A"], "expected":1, "to":"sent"},
    {"from":"sent", "export":"submit", "args":["A"], "expected":1, "to":"sent"}
  ]
}
```

Save this example as `queue.mjs` in the same directory.

```js
const queue = [];
export const count = () => queue.length;
export async function submit(id) {
  return queue.push(id);
}
```

Run `missedcase stateful --config state.json`. The first failing path reads the count, submits A and retries A. MissedCase removes the read and verifies that two submissions alone reproduce the failure. The last step in `finding.sequence` expects 1. The observed `finding.actual` is 2.

Replace the body of `submit` with `return queue.includes(id) ? count() : queue.push(id);` and repeat the command. All four modeled paths now pass. This example only exercises retries for A. To test distinct IDs, add transitions with other arguments and specify the expected count for each state.

## What the command checks

MissedCase expands paths from the initial state in declaration order, depth first. A path ends at the configured depth or a state with no outgoing transition. Every call in a path shares one module instance. A second fresh process repeats the complete path. The worker awaits each export, copies its JSON result immediately and passes only the supplied arguments to the next call. The model defines the expected state independently of the implementation. Hidden state matters only when an export makes it observable.

Exit 0 means every path passed twice. Exit 1 means the same discrepancy repeated. The search stops at the first confirmed failure and discards steps after it. It tries deleting contiguous loops, longest first, retaining a reduction only if the same transition fails with the same actual result twice. A shorter unrelated failure cannot replace that evidence. `originalLength` counts calls through the first mismatch. A `shrinkError` preserves the last confirmed sequence. The reducer does not guarantee a globally shortest sequence.

Exit 2 means the run was inconclusive or the input was invalid. A throw, timeout, unsupported result or disagreement between repeated runs prevents confirmation of that path. Inspect `incomplete` and `pending`. Reproduce with the same runtime and files using the original command. Compare `moduleSha256` and `planSha256` in the JSON output. This experimental command runs without Git and does not save a replay ID.

## Limits

Use trusted, self-contained modules and small synthetic JSON values. Only the named file is copied. Node permissions reduce accidental access but cannot isolate hostile code. Inputs and observed failures can appear in the output.

The model accepts 1 to 32 transitions, up to 8 arguments per call, depth 1 to 8 and at most 64 expanded paths. Each state and call must identify one transition, and every transition must be reachable within the depth. Omitted arguments default to an empty list. Use a model file up to 64 KiB. The default time limit is 60 seconds. Set `timeoutMs` from 100 to 120000. The run allows up to 192 processes and 20 seconds per process. The check covers only the declared sequential calls and return values. It cannot establish correctness under concurrent retries or validate the requirement itself.
