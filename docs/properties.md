# Properties and executable contracts

Use a property when the requirement describes a relation across many inputs. For example, a discount must leave a whole number of cents between zero and the original price. That rule leaves the rounding policy open. It also lets an implementation that always returns zero pass. Pair it with concrete examples for the exact price.

Add entries like these to the `properties` array in the project configuration. Use exports from the revision being checked. Each export must accept positional arguments and return a value or a promise.

```json
{
  "properties": [
    {
      "id": "P1",
      "criterion": "A discount leaves a whole number of cents between zero and the price.",
      "module": "src/price.ts",
      "export": "discount",
      "generators": [
        { "kind": "integer", "min": -1, "max": 200 },
        { "kind": "integer", "min": 0, "max": 100 }
      ],
      "preconditions": [{ "arg": 0, "min": 0 }],
      "checks": [
        { "kind": "integer" },
        { "kind": "range", "min": 0, "max": { "arg": 0 } }
      ]
    },
    {
      "id": "P2",
      "criterion": "Sorting keeps every occurrence and leaves an ordered list unchanged.",
      "module": "src/order.mjs",
      "export": "default",
      "generators": [{ "kind": "integers", "min": -20, "max": 20 }],
      "checks": [
        { "kind": "ascending" },
        { "kind": "permutation", "arg": 0 },
        { "kind": "idempotent" }
      ]
    }
  ]
}
```

The discount contract discards `[-1, 0]` before calling the function. For `[10, 20]`, an output of `8` satisfies the two checks, and `11` violates the range. For sorting, a function that always returns `[]` passes both ordering and idempotence. The permutation check catches the loss of `[0]` as well as dropped duplicates.

## Inputs and checks

Choose one to eight generators. An `integer` uses inclusive signed 32-bit `min` and `max`. An `integers` generator produces arrays of such values. The other choices are `boolean` and `string`. Arrays and strings accept `maxLength` from 0 through 64, defaulting to 16. The first three vectors try edges such as the lower and upper bounds, empty collections and repeated elements, subject to the configured length and budget. [fast-check](https://fast-check.dev/docs/reference/runners/) then explores combinations with a fixed seed.

Use zero-based argument positions. Each precondition selects an integer argument and sets an inclusive `min`, `max` or both. All preconditions must hold. A run with zero accepted inputs is `unevaluated`. The result includes the discard count and the first three discarded vectors so you can adjust the domain.

Every accepted vector must satisfy each check, in order. Bounds may be numbers or references such as `{"arg": 0}`. The checker compares against the original arguments even when an export mutates its inputs.

| Check | Required output |
| --- | --- |
| `{"kind":"integer"}` | An integer |
| `{"kind":"range","min":0,"max":{"arg":0}}` | A number within both inclusive bounds |
| `{"kind":"comparison","arg":0,"op":"<=","bound":{"arg":1}}` | The boolean result of comparing the arguments. Operators are `<`, `<=`, `>` and `>=`. |
| `{"kind":"equals","arg":0}` | A value deeply equal to that input |
| `{"kind":"ascending"}` | A nondecreasing array of finite numbers |
| `{"kind":"permutation","arg":0}` | Every integer in that array input, with the same multiplicities |
| `{"kind":"idempotent"}` | For a unary function, the same result on reapplication, `f(f(x)) = f(x)` |

## What a run establishes

An iteration is one input vector, including rejected vectors and shrink attempts. Idempotence makes a second call within the same iteration. An exception, inverted dynamic range or idempotence result outside the declared input domain prevents evaluation and yields `error`. Raw exceptions and target outputs are omitted.

For a violation, the result records the library version, seed, zero-based `failedCheck`, shrink path and concrete argument vector. Shrinking preserves the first violated check. If the budget expires while shrinking, `shrinkInterrupted` is true and the latest matching counterexample remains available. This is the smallest case observed along that search path. A fresh process can rerun the vector directly, even if the generator sequence changes.

Use pure functions and small synthetic inputs. Generated inputs can share module state within a run. A pass covers only accepted examples. Deliberately narrow generators may miss important behavior, and a new input found by a different seed needs its own repeatability check.
