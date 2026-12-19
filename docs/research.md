# What counts as evidence that a test works?

Consider a coupon valid **through** 18:00. A test at 17:59 can execute the expiry check and pass even when the code rejects an attempt at 18:00. The useful evidence is a test at exactly 18:00, a requirement that says what should happen, and two executions that disagree for that reason.

This review informs the design and evaluation of MissedCase. It covers selected primary studies, technical reports and one survey checked on 19 December 2026. The studies below measure other systems. MissedCase needs its own measurements. See the [tool comparison](comparison.md) for integration choices.

## What should the reviewer see?

In the JavaScript [TestPilot study](https://arxiv.org/abs/2302.06527), Schäfer et al. supplied signatures, implementation and usage examples, then fed failures back to the model to repair generated tests. This is useful for generating runnable tests. If the failure exposes a defect, however, changing the expectation until the test passes can erase the evidence.

[Huang et al. at ICSE 2026](https://conf.researchr.org/details/icse-2026/icse-2026-research-track/15/Measuring-the-Influence-of-Incorrect-Code-on-Test-Generation) compared prompts containing correct and incorrect code. The latter reduced detection in their experiments, including repository examples. Natural-language descriptions helped. [Konstantinou et al.](https://arxiv.org/abs/2607.05139) studied the order of code and test generation. Tests written after seeing faulty code could repeat the implementation's mistake. Their 2026 preprint deliberately selected difficult behavioral faults in programming tasks, so the measured rates cannot predict the benefit in a particular repository.

**Design consequence.** Give a reviewer the public interface and a dated requirement. Preserve the input, expected result, criterion and plan digest before disclosing the patch or its tests. Record what the reviewer could actually see, including conversation history and available repository access. A digest establishes file identity. It cannot establish when the reviewer first saw the patch. Keep tests derived from survivors or execution feedback in a separate group from cases designed blind.

## Which observation decides correctness?

[Barr et al.'s survey of test oracles](https://discovery.ucl.ac.uk/id/eprint/1471263/1/06963470.pdf) distinguishes the problem of producing inputs from deciding whether each output is acceptable. Executable contracts, models, relations between executions and human judgment provide different sources of expectations. For the coupon, if the specification just says “expires at 18:00”, ask whether that instant is included before labeling a result a defect.

[McKeeman's differential testing](https://www.cs.tufts.edu/comp/150FP/archive/bill-mckeeman/DifferentailTesting.pdf) compares systems on common inputs to find discrepancies. [Evans and Savoia](https://www.albertosavoia.com/uploads/1/4/0/9/14099067/differentialtesting.pdf) generated tests from both revisions and cross-ran the suites to find changes that one suite missed. A changed output can also be an intentional correction. Preserve both observations, document any ignored fields in advance and use a criterion independent of either implementation to adjudicate differences.

The [Defects4J design](https://homes.cs.washington.edu/~rjust/publ/defects4j_issta_2014.pdf) pairs real faults with reproducible buggy and fixed versions. [Rafi et al.](https://petertsehsun.github.io/papers/MSR25_Defects4j.pdf) later found that many fault-triggering tests were added or modified during repair. Treat the pre-fix suite, the developer's regression test and any independently generated test as three distinct sources. A successful replay of an upstream regression test says nothing about whether an agent could have written it from the original issue.

**Design consequence.** Run a known control on both revisions. Run the same test bytes on each and check that the named assertion fails for the expected reason before the fix and passes afterward. A missing import, collection failure, skipped case or dissimilar failure leaves that comparison unresolved. A test that passes on both revisions may still protect other behavior.

## How much can coverage and mutation scores tell us?

| Study | Observation | Implication for measurement |
| --- | --- | --- |
| [Inozemtseva and Holmes, 2014](https://cs.uwaterloo.ca/~rtholmes/papers/icse_2014_inozemtseva.pdf) | In five Java programs, controlling for suite size weakened the association between coverage and mutant detection. | Use coverage to identify executed code. Check which observable change a specific test missed before calling its assertion weak. |
| [Just et al., 2014](https://homes.cs.washington.edu/~rjust/publ/mutants_real_faults_fse_2014.pdf) | Detection of mutants and real faults correlated even after accounting for coverage, with gaps in what mutation operators could represent. | Report real fixes and artificial changes separately. |
| [Papadakis et al., 2018](https://coinse.github.io/publications/pdfs/Papadakis2018hi.pdf) | In the C and Java datasets studied, correlations with real fault detection were weak after controlling for test suite size. | Compare the same cases under matched budgets and report suite sizes. |
| [Zhao et al., 2026](https://arxiv.org/abs/2607.22880) | In generated Java suites, proxy metrics were more informative for protecting a known baseline than for finding existing defects. Requiring a green suite on faulty code would discard the tests that reveal its defects. | Keep the two-revision experiment independent of the passing baseline required for mutation analysis. |

[Fraser and Zeller](https://www.evosuite.org/wp-content/papercite-data/pdf/tse12_mutation.pdf) generated tests and assertions from state differences induced by mutants. [Li et al.](https://arxiv.org/abs/2604.01518) strengthened repair benchmarks by targeting surviving variants and checking the added tests against behavior-preserving changes. To measure the value of a new test, replay the same variants before and after adding it. Identify the previously surviving variants it now detects, verify it still accepts a valid alternative implementation and measure its effect on held-out real fixes separately.

[Pinto's December 2026 preprint](https://arxiv.org/abs/2612.22284) reports fully covered schema files whose tests instantiated models without checking their field values. The corresponding mutants survived. Only five of eight agent-assisted repositories produced mutation scores, and authorship of individual tests was unknown. For a weak-test finding, show an input that changes an observable field while the covering test still passes. Keep any voluntary authorship record separate from that observation.

### Scope, equivalence and cost

[Petrović et al.](https://arxiv.org/abs/2102.11378) describe mutating changed code, selecting operators by context and limiting variants per review at Google. This reduces review load. A changed-line sample can miss interactions elsewhere. Compare candidate counts, elapsed time and missed findings on the same revision against a full scan. A comment-only diff has no mutation score.

[Kintis et al.](https://mpapad.github.io/publications/pdfs/TSE2018.pdf) used compiler output to identify some equivalent and duplicate mutants in C and Java. Those results provide no general equivalence test for JavaScript. A single valid counterexample disproves equivalence. A complete comparison of a finite input domain only establishes agreement within the stated domain, observable outputs and assumptions about state. A bounded search that runs out of inputs leaves a survivor in the denominator.

## Which properties deserve a budget?

[QuickCheck](https://www.cs.tufts.edu/comp/150FP/archive/john-hughes/quick.pdf) makes generator design part of specifying a property. A narrow precondition can reject most generated inputs. Count accepted and discarded examples separately. Zero accepted inputs means the claim went unevaluated. For sorting, check both ordering and preservation of multiplicities. Returning an empty list on every call satisfies idempotence and ordering alone.

[Ravi and Coblenz](https://cseweb.ucsd.edu/~mcoblenz/assets/pdf/OOPSLA_2025_PBT.pdf) measured mutant detection in Python projects using Hypothesis and found that the marginal yield varied with the property and number of inputs. This supports measuring yield under several budgets. Their results do not determine a universal JavaScript iteration count.

[MacIver and Donaldson](https://www.doc.ic.ac.uk/~afd/papers/2020/ECOOP_Hypothesis.pdf) explain how Hypothesis simplifies the choices used to generate a failing example. Reduction depends on the generator and search procedure. Keep the concrete reduced input alongside the generator version, seed and shrink path. Replay the example to confirm the same failure. Describe it as the smallest case observed in that run.

### Stability of a single observation

[Hashemi et al.](https://arxiv.org/abs/2207.01047) found concurrency, platform and network issues in JavaScript flakiness fixes. [A study of Python tests](https://arxiv.org/abs/2101.09077) highlights order dependence, infrastructure failures and the cost of detecting rare instability. A short series of matching runs offers limited evidence. Repeat a fixed case in fresh processes, recording controlled and uncontrolled conditions. If a new seed finds a different failing input, repeat that input before classifying it. Exploring another input does not test repeatability.

## Can prior fixes improve mutation selection?

[Tufano et al.](https://www.microsoft.com/en-us/research/publication/learning-how-to-mutate-source-code-from-bug-fixes/) learned mutations from clustered bug fixes. [Beller et al.'s Mutation Monkey](https://arxiv.org/abs/2010.13464) mined context-specific operators from past repairs. [ASTraMut](https://ohdoyoel.github.io/projects/astramut-report.pdf), a 2026 student project report on Java, also applies learned syntax-tree edits in reverse. These are precedents for historical mutation. The open question for Project DNA is whether **confirmed local antecedents improve detection on later changes at a fixed cost**.

[Herbold et al.](https://link.springer.com/article/10.1007/s10664-021-10092-4) found substantial errors in defect labels inferred from repository history. Use commit messages to find candidates. Require a linked criterion and a reproducible parent-to-fix test result before treating an edit as a confirmed pattern. If several edits changed together, the pair alone cannot establish which edit mattered. Reintroduce the individual change and check the same assertion before claiming that link.

For a paired comparison, freeze the targets before running either strategy. For each target use only ancestors of the buggy revision. Exclude the repair, future tests and tuning examples. Keep generic and history-guided runs on the same runtime, suite, time and variant limits. Alternate run order. Track duplicate, eligible and actually executed variants, including targets with no applicable history. Count additional real cases detected and costs per case. A change in kill rate on different sets of mutants can simply reflect different difficulty.

## How should agent evaluations be read?

[SWE-bench](https://arxiv.org/abs/2310.06770) evaluates patches against repository tests. [SWT-Bench](https://arxiv.org/abs/2406.12952) asks whether tests reproduce an issue before the reference fix and pass afterward. [TestGenEval](https://proceedings.iclr.cc/paper_files/paper/2025/hash/26ded5c8ee8ec1bc4caced4e1c9b1584-Abstract-Conference.html) measures test authoring and completion. Each task needs its own denominator.

In the [TestSuiteBench preprint](https://arxiv.org/abs/2610.13065), agents wrote tests from detailed specifications for 165 applications. Many valid tests missed combinations of inputs that exposed requirement-specific mutants. These were constructed specifications and variants. In a historical evaluation, keep such examples separate from requirements available before the original fix.

[OpenAI's 2026 audit of SWE-bench Verified](https://openai.com/index/why-we-no-longer-evaluate-swe-bench-verified/) identified tests that rejected valid solutions and evidence of prior exposure. The audit focused on a subset of frequently failed tasks. Its rates cannot be extrapolated to all repositories. Use explicit negative controls, keep ambiguous cases visible and disclose what the generator saw. Report deterministic replay separately from generation quality, calls and cost. Without a controlled generation run, the effect of using an independent agent remains unmeasured.
