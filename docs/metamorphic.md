# Metamorphic testing (experimental)

Check how an export responds to a change in its inputs. You supply the relationship between the two results. This works before the first Git commit and requires no model or test suite.

For a cart of prices in cents, reversing the order should preserve the subtotal. Repeating the whole cart should double it if prices are fixed and there are no discounts or fees.

Save this deliberately faulty implementation in `cart.mjs`.

```js
export const subtotal = prices => prices[0] * prices.length
```

Save `relations.json` alongside it.

```json
{
  "version": 1,
  "module": "cart.mjs",
  "export": "subtotal",
  "criterion": "Order has no effect on the subtotal and repeating a cart doubles it.",
  "cases": [
    {
      "args": [[250, 100]],
      "transform": { "kind": "reverse", "arg": 0 },
      "expect": "same"
    },
    {
      "args": [[250, 100]],
      "transform": { "kind": "duplicate", "arg": 0 },
      "expect": "double"
    }
  ]
}
```

Run `npx missedcase metamorphic --config relations.json` in that directory. The first case reports 500 cents for the original cart and 200 cents for the reversed cart. The second passes because doubling the number of items doubles even this incorrect result. A single relation can miss a bug.

Replace the export with the following and rerun the same plan. Both cases should pass.

```js
export const subtotal = prices => prices.reduce((sum, price) => sum + price, 0)
```

## Cases

Each case supplies the original argument list and one transformation. Indices start at zero. The outer array in `[[250, 100]]` means the export receives a single array argument.

| Transform | Effect |
| --- | --- |
| `{"kind":"reverse","arg":0}` | Reverse an array. |
| `{"kind":"duplicate","arg":0}` | Append a copy of an array to itself. |
| `{"kind":"increase","arg":0,"by":5}` | Add a positive integer. The starting value and sum must be safe integers. |
| `{"kind":"swap","arg":0,"other":1}` | Exchange two arguments. |
| `{"kind":"replace","arg":0,"value":"EUR"}` | Substitute a JSON value, including an object or array. |

Use `same` or `different` for deep JSON equality or inequality. For numbers, `nondecreasing` requires the second result to be at least the first, and `nonincreasing` requires it to be at most the first. For `double`, the two results and twice the original must be safe integers. No rounding or tolerance is applied.

## Evidence and limits

Use synthetic inputs and a trusted, self-contained module. Only the target file is copied. Each input runs twice in fresh worker processes, four calls per completed case. Any disagreement, exception, timeout or incompatible output stops the run with an `incomplete` reason and a `pending` case. Two matching observations cannot rule out every intermittent failure.

Exit 0 means all declared cases passed. Exit 1 means at least one repeated violation was found, even if a later case was inconclusive. Inspect `checked`, `total` and `incomplete` for partial results. Each finding includes both inputs and outputs. Exit 2 indicates invalid input or an inconclusive run without a violation. The report includes hashes of the module and parsed plan. Keep both files to rerun the command.

A plan can contain 1 to 32 cases, 1 to 32 arguments per case and up to 64 KiB of JSON. Invalid indices, incompatible transformations and unchanged inputs are rejected before execution. Optional `timeoutMs` defaults to 60000 and accepts 100 to 120000. Each worker is limited to 20 seconds or the remaining budget, whichever is shorter.

Review each relationship against the business rule. A volume discount could invalidate the doubling rule even for correct code. Passing these pairs says nothing about other inputs or exact expected totals. Add explicit examples with [matrix](matrix.md) when you know those totals.
