import { Empty, EmptyDescription, EmptyHeader, EmptyTitle } from "@renderer/shared/ui/empty";
import { IconChevron, IconChevronsClose, IconExpandAll } from "@pierre/icons";
import { useMemo, useState } from "react";

import { Button } from "@renderer/shared/ui/button";

import { focusActiveEditorLine } from "../inspector/DocumentOutline";
import {
  collectJsonBranchKeys,
  defaultJsonExpandedKeys,
  type JsonStructure,
  type JsonStructureNode,
} from "@obim/editor/json/jsonDocument";

interface JsonStructureState {
  sourceKey: string;
  expanded: ReadonlySet<string>;
  hadRoot: boolean;
}

export function useJsonStructure(structure: JsonStructure, sourceKey: string) {
  const branchKeys = useMemo(() => collectJsonBranchKeys(structure.root), [structure.root]);
  const [state, setState] = useState<JsonStructureState>(() => ({
    sourceKey,
    expanded: new Set(defaultJsonExpandedKeys(structure.root, structure.nodeCount)),
    hadRoot: structure.root !== null,
  }));

  if (state.sourceKey !== sourceKey) {
    setState({
      sourceKey,
      expanded: new Set(defaultJsonExpandedKeys(structure.root, structure.nodeCount)),
      hadRoot: structure.root !== null,
    });
  } else if (!state.hadRoot && structure.root) {
    setState({
      ...state,
      expanded: new Set(defaultJsonExpandedKeys(structure.root, structure.nodeCount)),
      hadRoot: true,
    });
  }

  const allExpanded = branchKeys.length > 0 && branchKeys.every((key) => state.expanded.has(key));
  const toggleAll = () =>
    setState((current) => ({
      ...current,
      expanded: allExpanded ? new Set() : new Set(branchKeys),
    }));
  const toggle = (key: string, open: boolean) =>
    setState((current) => {
      const next = new Set(current.expanded);
      if (open) next.add(key);
      else next.delete(key);
      return { ...current, expanded: next };
    });

  return {
    expanded: state.expanded,
    allExpanded,
    toggleAll,
    toggle,
    hasBranches: branchKeys.length > 0,
  };
}

type JsonStructureStateResult = ReturnType<typeof useJsonStructure>;

export function JsonStructureActions({ outline }: { outline: JsonStructureStateResult }) {
  if (!outline.hasBranches) return null;
  const label = outline.allExpanded ? "Collapse structure" : "Expand structure";
  return (
    <Button
      type="button"
      variant="ghost"
      size="icon-sm"
      className="h-6 w-6"
      aria-label={label}
      title={label}
      onClick={outline.toggleAll}
    >
      {outline.allExpanded ? <IconChevronsClose size={14} /> : <IconExpandAll size={14} />}
    </Button>
  );
}

const nodeLabel = (node: JsonStructureNode) => node.key ?? (node.index === null ? "root" : `[${node.index}]`);

const JsonStructureList = ({
  nodes,
  depth,
  expanded,
  onActivate,
  onToggle,
}: {
  nodes: readonly JsonStructureNode[];
  depth: number;
  expanded: ReadonlySet<string>;
  onActivate(node: JsonStructureNode): void;
  onToggle(key: string, open: boolean): void;
}) => (
  <ol className="json-structure-list">
    {nodes.map((node) => {
      const label = nodeLabel(node);
      const hasChildren = node.children.length > 0;
      const open = expanded.has(node.id);
      return (
        <li key={node.id} className="json-structure-node">
          <div className="json-structure-row" style={{ paddingLeft: `${depth * 0.75}rem` }}>
            {hasChildren ? (
              <Button
                variant="ghost"
                size="xs"
                type="button"
                className="json-structure-toggle"
                aria-label={`${open ? "Collapse" : "Expand"} ${label}`}
                aria-expanded={open}
                onClick={() => onToggle(node.id, !open)}
              >
                <IconChevron size={12} className={open ? "" : "-rotate-90"} />
              </Button>
            ) : (
              <span className="json-structure-toggle-spacer" aria-hidden="true" />
            )}
            <Button
              variant="ghost"
              size="xs"
              type="button"
              className="json-structure-entry"
              title={`${label} (line ${node.line})`}
              aria-label={`${label} line ${node.line}, ${node.kind}`}
              onClick={() => onActivate(node)}
            >
              <span className="json-structure-key">{label}</span>
              <span className="json-structure-preview">{node.preview}</span>
              <span className="json-structure-line">L{node.line}</span>
            </Button>
          </div>
          {hasChildren && open ? (
            <JsonStructureList
              nodes={node.children}
              depth={depth + 1}
              expanded={expanded}
              onActivate={onActivate}
              onToggle={onToggle}
            />
          ) : null}
        </li>
      );
    })}
  </ol>
);

export function JsonStructure({ structure, outline }: { structure: JsonStructure; outline: JsonStructureStateResult }) {
  if (!structure.root) {
    return (
      <Empty className="px-3 py-4 md:p-4">
        <EmptyHeader>
          <EmptyTitle>No JSON structure</EmptyTitle>
          <EmptyDescription>
            {structure.error ?? "Fix the JSON syntax error to inspect its structure."}
          </EmptyDescription>
        </EmptyHeader>
      </Empty>
    );
  }

  return (
    <div className="json-structure">
      <nav aria-label="JSON structure">
        <JsonStructureList
          nodes={[structure.root]}
          depth={0}
          expanded={outline.expanded}
          onActivate={(node) => focusActiveEditorLine(node.line)}
          onToggle={outline.toggle}
        />
      </nav>
      {structure.truncated ? (
        <div className="json-structure-truncated">Showing the first {structure.nodeCount.toLocaleString()} nodes.</div>
      ) : null}
    </div>
  );
}
