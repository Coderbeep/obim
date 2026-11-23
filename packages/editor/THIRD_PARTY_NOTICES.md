# Included table implementation

The table runtime is codemirror-markdown-tables 1.0.1 by Chris Kant, MIT licensed, with Obim's existing source-preservation, selection, lifecycle and table editing fixes applied.

The package owns the patched runtime under src/vendor; its original license is retained there. The corresponding patch is retained beside it as provenance. Both ESM and CJS builds are generated from this single patched implementation. Downstream applications do not need a pnpm patch.

The bundled @pierre/icons modules are Apache-2.0 licensed. Their license is shipped as dist/vendor/LICENSE.pierre-icons.
