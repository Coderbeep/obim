# Rules for changing a responsibility

[Map](README.md) · [Dependencies](dependencies.md) · [Cross-part behavior](flows.md)

1. **Identify the decision before choosing a file.** The calendar can display an empty day, a due task and a native event. Each has a different identity and writer. Start with the one that changes.
2. **Preserve user intent.** Distinguish an explicit edit from background synchronization. Carry the expected version or original field to the point of mutation. Recheck mutable assumptions after waiting. Reject conflicting writes and preserve unrelated Markdown, formatting and metadata.
3. **Account for each durable effect.** Note contents, board layout and provider checkpoints can succeed separately. A retry should finish outstanding work without repeating accepted user actions. Exercise partial failure and recovery.
4. **Keep lifetime checks with the resource.** Workspace changes, tab replacement and editor destruction are different events. A caller ignoring a late result cannot undo a write already dispatched. Document what may finish and where.
5. **Expose the smallest useful operation.** Prefer an existing owner over a forwarding wrapper. Consolidate only decisions that should evolve together. Keep caller-specific policy visible at the boundary. An implementation part can serve several domains.
6. **Verify observable behavior.** Start with the brief’s focused tests. Cover the ordinary path and a relevant stale, cancelled or failed operation. Use temporary files and fake providers. Follow repository UI guidance for focus, accessibility and geometry. Run `pnpm run verify` for the integrated change.

For review, name the concrete request, the decision owner, what callers no longer need to know, and what remains independently editable. Reject changes that only relocate branches or force unrelated feature changes.
