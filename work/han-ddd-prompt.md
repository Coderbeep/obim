# Discover obim’s domain boundaries

Run a thorough, repository-wide domain-driven design analysis of obim. Produce a map that lets a future
agent answer “Who owns this decision, which other parts depend on it, and where is the evidence?”
Focus especially on cases where several features present or change the same underlying data.

This is a standalone adaptation of [Test Double’s Han DDD workflow](https://github.com/testdouble/han/blob/main/han-ddd/skills/ddd-analysis/SKILL.md).
It requires no Han installation. Perform the analysis now. Write only to a new directory under
`work/ddd-analysis/<YYYYMMDD-HHMMSS>/`. Leave all existing files intact. Do not refactor, propose a
migration, run the app, or access personal workspaces or live integrations.

## 1. Establish scope

Read applicable instructions, the project and editor READMEs, manifests, build entries, and test setup.
Record the revision and whether local changes are present. Analyze the current working tree. Inventory
first-party code, tests, and native integrations. Exclude generated output, dependencies, and personal data.

Use the directory tree to plan coverage. Discover boundaries from behavior and evidence. Defer reading
prior architecture maps and proposed decompositions until you have a first model, so they cannot dictate it.

## 2. Gather five independent views

Use separate read-only analysts where available and permitted, in batches if necessary. Otherwise make
five distinct passes yourself. Give each the same scope and questions, without suggesting a list of domains.
Keep the evidence from each pass in its own file under `evidence/`. Assign stable finding IDs with the
prefixes below. Cite repository paths and symbols or test cases for each finding. Record contrary evidence.

| Pass | Question to investigate |
| --- | --- |
| Language (L) | Where does one word carry different meanings? Where do different words describe the same thing? Compare UI labels, types, commands, stored data, and tests. |
| Capabilities (C) | What outcomes can users or external clients achieve? Identify the actions, preconditions, rules, and results, including alternate ways to achieve each outcome. |
| Authority (A) | Who decides what is valid, who can write it, and which representation wins on disagreement? Separate decision makers, storage, caches, and views. |
| Structure (S) | What do package exports, imports, callbacks, IPC, subscriptions, native bridges, and file formats reveal about which parts know about one another? |
| Behavior (B) | Trace actual journeys from trigger to visible result. Include a failure, cancellation, retry, or stale response where relevant. Identify who prevents inconsistent outcomes. |

Use these cases to test coverage. Follow the source even when it contradicts the premise of a question.

- What changes when someone browses an empty day versus explicitly creating its note?
- When a task appears on the board, in a calendar, through MCP, or in Reminders, which representations
  refer to the same thing? Who handles simultaneous changes and preserves unrelated note metadata?
- When a file changes on disk during editing, which decisions belong to CodeMirror, the host, and disk I/O?
- How does a cited PDF passage differ from an annotation embedded in the PDF?
- What happens to outstanding requests and subscriptions when someone switches workspaces?

## 3. Build the first model

A bounded context is an area in which a particular model and vocabulary hold consistently. For each
candidate, name the rules that belong together, the data they govern, and the point where a different
meaning or authority takes over. Cite findings from multiple passes when possible. Assign one status.

- **Current** — the vocabulary, rules, and ownership already align.
- **Latent** — a coherent capability is visible, but its decisions are dispersed or contested.
- **Speculative** — the evidence admits competing interpretations. State what would settle them.

Keep technical subsystems, cross-cutting concerns, and external integration boundaries visible separately.
Explain how styling, shared controls, editor infrastructure, and Electron support the product. Give them
domain status only if you find a distinct model and rules. Leave genuinely unclear ownership unresolved.

## 4. Challenge and revise once

Have a fresh reviewer, if available, test the draft against the evidence. Otherwise do a separate critical
pass. For every candidate, ask which evidence would overturn it. Try combining it with its nearest neighbor
and splitting it along an alternative boundary. Look for boundaries that merely echo directories or screens.
Check whether a component that performs a write also owns the policy behind it.

Record each verdict and its strongest evidence in `review.md`. Revise the model once. Then compare it with
any existing `work/architecture/` documents. Explain important disagreements and cite the deciding code.
Keep the earlier documents unchanged.

## 5. Deliver a map agents can use

Write `README.md` as the entry point. Include a short application overview, scope and gaps, a glossary
of ambiguous terms, and a Mermaid diagram. Label arrows with what crosses the boundary and explain
their direction. Distinguish observed interactions from hypotheses.

Provide a linked brief in `contexts/<id>.md` for each surviving candidate. State its status, responsibilities,
exclusions, rules, authoritative data, dependencies, callers, and tests. Give the shortest reading path for
a future agent and link the evidence IDs. For disputed rules, explain who decides today and what is unknown.

Add a lookup table to the index for the five cases above. For each, list the decision, owner or competing
owners, collaborators, first symbol to inspect, and a relevant test or coverage gap. List outstanding
questions in plain language and explain which boundary each answer could change.

Verify every link, referenced symbol, and evidence ID. Check that the diagram and briefs agree with the
index and that every candidate appears under exactly one status. Report the index path, the strongest
ownership findings, the most consequential uncertainty, and any areas you could not verify.
