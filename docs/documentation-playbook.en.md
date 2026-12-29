# Documentation improvement playbook

English | [Chinese](documentation-playbook.md)

Maintain the English and Chinese editions together. Both express the same rules and facts.

This playbook is for maintainers of open-source documentation. Start with the problem a reader encounters while completing a task, then choose which pages to change. Verify project-specific commands, versions, and rendering behavior against evidence for the current work. Keep reusable methods here, not progress reports for individual rounds.

## From problem to delivery

Reader's obstacle → evidence → first screen and quick start → layered writing → verification → independent read-through → closeout.

| Step | Action | Output or decision |
| --- | --- | --- |
| Reader | Choose the reader, task, and obstacle; distinguish new users, maintainers, and people troubleshooting | State the task and success signal in one sentence. |
| Evidence | Check implementation, configuration, tests, output, versions, and release assets | List sources, versions, dates, and unconfirmed items; separate candidates, published versions, and history. |
| First screen | State the purpose, main entry points, and cost, privacy, and security limits that affect the reader's choice | Keep the main path outside collapsed sections; put history, matrices, and explanations later. |
| Quick start | Check prerequisites, actions, visible results, and where to go on failure | Match commands to the system and version; identify network access, writes, and irreversible effects. |
| Layers and format | Put configuration and troubleshooting in the usage guide, and principles in the architecture page; preserve entry points and anchors | Use tables for conditions and results, diagrams for branches and loops, and small examples for input and output. A sentence can replace a diagram when it is enough. |
| Templates and languages | Check generators and data; synchronize facts, defaults, examples, and links across languages | Change the source of the facts, not only generated output. Let each language read naturally without matching word for word. |
| Verification | After the last relevant change, check commands, links, contracts, language, and actual rendering | Check side effects first. Earlier tests do not prove later changes; rerun checks affected by the changes. |
| Read-through and closeout | Ask someone who did not write the documentation to complete the task from its entry point without prompting; review the diff | Record obstacles, checks performed, and unverified items. Describe implementation, review, acceptance, and release separately. |

### README structure template

```text
First screen: one-sentence purpose + intended audience + main entry points + limits affecting the choice
Quick start: prerequisites → action → expected result → where to go on failure
Continue reading: common tasks / configuration / troubleshooting → usage guide
Go deeper: principles and boundaries → architecture; historical versions → corresponding historical material
```

Keep the information readers need to decide and take the first step on the first screen; put detailed matrices, complex diagrams, and history later. Even when a diagram is collapsed, leave a readable text description of the main path outside it. Split complex diagrams or provide a way to enlarge them.

### Choose links for the reader

1. First establish the reader's version: link release packages to the corresponding tag, candidates to the corresponding current code, and continuously maintained material to `main`. Do not use a historical tag for a new version.
2. Check that packaged files and anchors exist, then open them in the target host. If the host does not support a link, provide a usable browser entry point. A link that works in the repository may not work in the package or plugin detail view.

## Evidence and claims

| What to confirm | Preferred evidence | How to describe it |
| --- | --- | --- |
| Features and defaults | Current implementation, configuration, and corresponding tests | State scope and conditions; do not call an unexecuted capability a verified pass. |
| Versions and installation | Release notes, assets, and manifest for the relevant version | Distinguish local candidates from published versions. Check which version a tag belongs to; do not reuse a historical tag for a new version. |
| Test results | The corresponding code state, command, environment, and output | State coverage and timing; historical tests do not prove the last change. |
| Generated reports | Generator, input data, and the current output | Generate data-dependent facts from data; do not permanently hard-code a historical snapshot into a template. |
| Usability and readability | Actual pages on the target platform and an independent read-through | A local approximation only demonstrates that approximate environment, not the real site. |

When sources conflict, check their versions and context first. Do not treat documentation claims as implementation facts without checking. Mark unsupported claims as unverified or remove them; do not invent figures, user feedback, or promotional outcomes.

### Before-and-after examples

- **User value** (an instructional example, not a historical quotation): Replace “FortisLoop empowers efficient acceptance” with “Did the main Agent change code after testing? FortisLoop can independently check for missing fresh test evidence before the turn ends.” The latter states the scenario and function without promising to find every problem.
- **Test timing:** Replace “the tests passed, so the last change is verified” with “relevant content changed after the tests passed; rerun affected checks on the final state.” A pass covers only what was run at the time.
- **Version entry point:** Replace “download the current version” with “this document describes a local candidate; the installation steps point to a published version,” linking each to verified version information. Historical tags are for historical versions; do not reuse or move them.
- **Diagram entry point:** Instead of hiding the only description of a critical flow in a large diagram, describe the main path briefly first, then provide an expandable, enlargable diagram. No horizontal overflow after scaling does not prove the text is readable.

## Project-specific notes: DSH-FortisLoop

- **Check coverage and packaged navigation.** `pnpm test:docs` runs the documentation tests. Check which pages the [documentation validator](../scripts/validate-docs.mjs) and tests enumerate, the scope of their link scans, and the [package manifest](../package.json) against the actual package contents. When a new page is not covered, manually check navigation in both directions, links, anchors, and bilingual content, and record the coverage gap. See [tests and checks in the contributing guide](../CONTRIBUTING.en.md#tests-and-checks) for commands and scope.
- **Diagrams and actual hosts.** The [rendering script](../scripts/render-diagrams.mjs) and tests define the diagram count in the bilingual READMEs. At 390- and 900-pixel viewport widths, check whole-page horizontal overflow, diagram text, and readability when enlarged separately. No overflow does not mean the text is readable. A local approximation is not the actual GitHub, npm, or DSH page. Relative links in DSH details may appear as plain text; provide a usable full entry point and verify it in the target host.
- **Rendering safety.** The [rendering script](../scripts/render-diagrams.mjs) prefers a local Mermaid CLI and otherwise fetches a pinned version on demand through pnpm. It requires Chrome or Edge, cleans up temporary files by default, and copies previews to a specified output directory, potentially overwriting files with the same names. It currently passes `--no-sandbox` and `--disable-setuid-sandbox`, which poses a security risk. Do not disable sandboxing to make a check pass, or run the script without authorization or on untrusted input. If constraints prohibit it, use an approved isolated, safe rendering method or report rendering as unverified.
- **Generated reports.** `pnpm eval:offline:report` builds and overwrites three offline result files. Use it only when explicitly authorized to refresh data. Check the [offline evaluation guide](../eval/offline/README.en.md), [generator](../eval/offline-evaluate.mjs), and output paths first; overwriting historical data is not a read-only check.

## Copyable checklist

```text
[ ] Reader, task, success signal, and most important limits are clear
[ ] Implementation, version, release status, sources, and evidence scope checked
[ ] First screen has a main path; quick start gives prerequisites, results, and failure destinations
[ ] Main path is available outside diagrams; small-screen text, tables, and collapsed sections are readable
[ ] Source templates and output, bilingual facts, links, and existing anchors agree
[ ] Test page lists, link-scan scope, and package manifest checked; manually check both navigation directions and anchors on uncovered new pages and record gaps
[ ] Version links match the reader's version; navigation works in the package and target host
[ ] Command permissions, network access, and write effects checked; no historical data or releases touched
[ ] Applicable checks run after the last change; commands, environment, results, and unverified items recorded
[ ] Independent reader tries the task from the entry point; explicitly note if no read-through occurred
[ ] Diff reviewed; implementation, self-check, independent review, acceptance, and release distinguished
```

## Maintaining this playbook

After a read-through, failure, or review reveals a problem, first fix the affected documentation. Then ask whether the problem could recur on other pages or in other projects, and whether the existing method is insufficient to prevent it. If so, add the verifiable trigger, decision method, and necessary examples to the most relevant section. Correct old advice contradicted by new evidence at the same time, rather than appending conflicting rules.

One-off typos, personal preferences, task status, unconfirmed guesses, and cases already covered by existing rules do not need entries here. Task records hold that round's objective, changes, verification, and remaining risks; implementation and tests hold behavior evidence; release records hold version facts; generators and data maintain generated content. Link to or summarize the applicable method here rather than copying snapshots that will go stale. External sources, host behavior, and scripts can change: record the applicable version when citing them and check again before reuse. Keep each update concise and actionable instead of appending a round-by-round log.
