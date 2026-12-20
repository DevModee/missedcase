# Check a decision table without Git

Use `missedcase matrix --config matrix.json` from a trusted project directory. Write the rule before inspecting the function. For example, members qualify for free shipping from 50 units unless they select express delivery.

Save this example as `matrix.json`.

```json
{
  "version": 1,
  "module": "shipping.mjs",
  "export": "free",
  "criterion": "Members receive free shipping from 50 units, excluding express.",
  "axes": [[50], [true, false], [false, true]],
  "rules": [{
    "when": [
      {"arg": 0, "atLeast": 50},
      {"arg": 1, "equals": true},
      {"arg": 2, "equals": false}
    ],
    "expected": true
  }],
  "otherwise": false
}
```

Try this implementation in `shipping.mjs`.

```js
export const free = (amount, member, express) => amount >= 50 && member;
```

The numeric condition adds 49 and 51 to the first axis. The Cartesian product covers 12 inputs. The implementation incorrectly accepts express orders at 50 and 51 for members. Add `&& !express` to the expression and repeat the same command.

## Semantics and limits

- Each axis represents one positional argument, starting at zero. Use one to eight axes with up to 16 distinct starting values each. Values and expected outputs are strings, safe integers, booleans or null. The numeric conditions `atLeast` and `atMost` use inclusive 32-bit integer bounds and add the bound and both adjacent integers. Use `equals` for exact matching.
- All conditions in a rule must hold. Unmatched combinations use `otherwise`. Overlapping rules, unreachable rules and products above 64 cases are rejected before the subject loads. The criterion is documentation. The table defines the expected behavior.
- Each combination runs twice in fresh workers. The default overall budget is 60 seconds. Set `timeoutMs` between 100 and 120000. Only the named source file is copied, with no package installation or local imports. Prefer self-contained .mjs exports. Workers use Node permissions and require trusted code.
- JSON output includes source and plan fingerprints, checked and total counts, and mismatches with synthetic inputs and observed results. Exit 1 means a repeated mismatch, even if later work stopped. Inspect `incomplete` and `pending` for exceptions, timeouts or inconsistent observations. Without mismatches, incomplete runs exit 2 and complete runs exit 0.
- Rerun with the same files and runtime. This standalone experimental command does not create a saved check or replay ID. Passing only covers the expanded table. It cannot determine whether your rules reflect the intended business requirement.
