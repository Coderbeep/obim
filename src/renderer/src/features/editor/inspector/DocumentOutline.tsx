import { Empty, EmptyDescription, EmptyHeader, EmptyTitle } from "@renderer/shared/ui/empty";
import { focusEditorLine } from "@obim/editor/editorNavigation";
import { EditorView } from "@obim/editor/codemirror-view";
import { IconChevron, IconChevronsClose, IconExpandAll } from "@pierre/icons";
import { memo, useEffect, useMemo, useState } from "react";

import { cn } from "@renderer/shared/classNames";
import { Button } from "@renderer/shared/ui/button";
import {
  OUTLINE_ACTIVE_LINE_EVENT,
  type OutlineActiveLineDetail,
} from "@obim/editor/extensions/OutlineNavigationExtension";
import type { MarkdownHeading } from "./documentInfo";

interface OutlineNode {
  heading: MarkdownHeading;
  key: string;
  children: OutlineNode[];
}

const headingKey = (heading: MarkdownHeading) => `${heading.line}:${heading.level}:${heading.text}`;

export function buildDocumentOutline(headings: readonly MarkdownHeading[]) {
  const roots: OutlineNode[] = [];
  const stack: OutlineNode[] = [];

  headings.forEach((heading) => {
    const node: OutlineNode = { heading, key: headingKey(heading), children: [] };
    while (stack.length && stack[stack.length - 1].heading.level >= heading.level) stack.pop();
    const parent = stack[stack.length - 1];
    if (parent) parent.children.push(node);
    else roots.push(node);
    stack.push(node);
  });

  return roots;
}

const branchKeys = (nodes: readonly OutlineNode[]): string[] =>
  nodes.flatMap((node) => (node.children.length ? [node.key, ...branchKeys(node.children)] : []));

export function focusActiveEditorLine(lineNumber: number) {
  const editorElement = document.querySelector<HTMLElement>(".pane-card-active .cm-editor");
  const view = editorElement ? EditorView.findFromDOM(editorElement) : null;
  if (view) focusEditorLine(view, lineNumber);
}

const activateOutlineHeading = (heading: MarkdownHeading) => focusActiveEditorLine(heading.line);

const readActiveEditorLine = () => {
  const editorElement = document.querySelector<HTMLElement>(".pane-card-active .cm-editor");
  const view = editorElement ? EditorView.findFromDOM(editorElement) : null;
  return view ? view.state.doc.lineAt(view.state.selection.main.head).number : null;
};

const useActiveEditorLine = () => {
  const [activeLine, setActiveLine] = useState<number | null>(readActiveEditorLine);

  useEffect(() => {
    setActiveLine(readActiveEditorLine());
    const handleActiveLine = (event: Event) => {
      const detail = (event as CustomEvent<OutlineActiveLineDetail>).detail;
      if (!detail?.editor.closest(".pane-card-active")) return;
      setActiveLine(detail.line);
    };
    window.addEventListener(OUTLINE_ACTIVE_LINE_EVENT, handleActiveLine);
    return () => window.removeEventListener(OUTLINE_ACTIVE_LINE_EVENT, handleActiveLine);
  }, []);

  return activeLine;
};

function OutlineList({
  nodes,
  expanded,
  activeKey,
  depth = 0,
  onActivate,
  onToggle,
}: {
  nodes: readonly OutlineNode[];
  expanded: ReadonlySet<string>;
  activeKey?: string;
  depth?: number;
  onActivate(heading: MarkdownHeading): void;
  onToggle(key: string, open: boolean): void;
}) {
  return (
    <ol className={depth > 0 ? "outline-tree-children" : undefined}>
      {nodes.map((node) => {
        const hasChildren = node.children.length > 0;
        const open = expanded.has(node.key);
        const active = node.key === activeKey;
        return (
          <li
            key={node.key}
            className={cn(depth > 0 && "outline-tree-node", depth > 0 && hasChildren && "outline-tree-node-branch")}
          >
            <div
              className="outline-row relative flex min-w-0 items-center gap-0.5 py-0.5"
              data-active={active || undefined}
            >
              {hasChildren ? (
                <Button
                  variant="ghost"
                  size="xs"
                  type="button"
                  className="flex h-6 w-6 flex-none items-center justify-center rounded-none text-muted-foreground hover:text-foreground focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-inset focus-visible:ring-[var(--ring)]"
                  aria-label={`${open ? "Collapse" : "Expand"} ${node.heading.text}`}
                  aria-expanded={open}
                  onClick={() => onToggle(node.key, !open)}
                >
                  <IconChevron size={12} className={open ? "" : "-rotate-90"} />
                </Button>
              ) : (
                <span className="w-6 flex-none" />
              )}
              <Button
                variant="ghost"
                size="xs"
                type="button"
                aria-current={active ? "location" : undefined}
                aria-label={`${node.heading.text} ${node.heading.line}, heading level ${node.heading.level}`}
                className={cn(
                  "flex min-h-6 min-w-0 flex-1 items-center gap-1.5 rounded-none px-1 py-0.5 text-left text-ui-body focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-inset focus-visible:ring-[var(--ring)]",
                  active ? "font-semibold text-foreground" : "text-muted-foreground",
                )}
                title={`${node.heading.text} (line ${node.heading.line})`}
                onClick={() => onActivate(node.heading)}
                onKeyDown={(event) => {
                  if (!hasChildren || !["ArrowLeft", "ArrowRight"].includes(event.key)) return;
                  event.preventDefault();
                  onToggle(node.key, event.key === "ArrowRight");
                }}
              >
                <span
                  aria-hidden="true"
                  className="outline-heading-level inline-flex h-4 min-w-5 flex-none items-center justify-center border px-0.5 text-[9px] font-bold leading-none tabular-nums"
                  data-active={active || undefined}
                  data-level={node.heading.level}
                >
                  H{node.heading.level}
                </span>
                <span className={cn("min-w-0 flex-1 truncate", !active && "text-foreground")}>{node.heading.text}</span>
                <span
                  aria-hidden="true"
                  className="outline-line-number flex-none text-ui-meta tabular-nums text-muted-foreground"
                >
                  L{node.heading.line}
                </span>
              </Button>
            </div>
            {hasChildren && open ? (
              <OutlineList
                nodes={node.children}
                expanded={expanded}
                activeKey={activeKey}
                depth={depth + 1}
                onActivate={onActivate}
                onToggle={onToggle}
              />
            ) : null}
          </li>
        );
      })}
    </ol>
  );
}

const headingsEqual = (left: readonly MarkdownHeading[], right: readonly MarkdownHeading[]) =>
  left.length === right.length &&
  left.every(
    (heading, index) =>
      heading.level === right[index].level && heading.line === right[index].line && heading.text === right[index].text,
  );

export function useDocumentOutline(headings: MarkdownHeading[], sourceKey = "") {
  const nodes = useMemo(() => buildDocumentOutline(headings), [headings]);
  const branches = useMemo(() => branchKeys(nodes), [nodes]);
  const [previous, setPrevious] = useState({ headings, sourceKey });
  const [expanded, setExpanded] = useState<ReadonlySet<string>>(() => new Set(branches));
  if (previous.sourceKey !== sourceKey || !headingsEqual(previous.headings, headings)) {
    setPrevious({ headings, sourceKey });
    setExpanded(new Set(branches));
  }

  const allExpanded = branches.length > 0 && branches.every((key) => expanded.has(key));
  const toggleAll = () => setExpanded(allExpanded ? new Set() : new Set(branches));
  const toggle = (key: string, open: boolean) =>
    setExpanded((current) => {
      const next = new Set(current);
      if (open) next.add(key);
      else next.delete(key);
      return next;
    });
  return { nodes, expanded, allExpanded, toggleAll, toggle, hasBranches: branches.length > 0 };
}

type OutlineState = ReturnType<typeof useDocumentOutline>;

export function DocumentOutlineActions({ outline }: { outline: OutlineState }) {
  if (!outline.hasBranches) return null;
  const label = outline.allExpanded ? "Collapse outline" : "Expand outline";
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

function DocumentOutlineView({ headings, outline }: { headings: MarkdownHeading[]; outline: OutlineState }) {
  const { nodes, expanded, toggle } = outline;
  const activeLine = useActiveEditorLine();
  const activeHeading = useMemo(() => {
    if (activeLine === null) return undefined;
    return headings.findLast((heading) => heading.line <= activeLine);
  }, [activeLine, headings]);
  const activeKey = activeHeading ? headingKey(activeHeading) : undefined;

  return (
    <div className="document-outline flex min-h-0 flex-col">
      {headings.length ? (
        <nav aria-label="Document outline" className="min-w-0 overflow-x-hidden">
          <OutlineList
            nodes={nodes}
            expanded={expanded}
            activeKey={activeKey}
            onActivate={activateOutlineHeading}
            onToggle={toggle}
          />
        </nav>
      ) : (
        <Empty className="px-3 py-4 md:p-4">
          <EmptyHeader>
            <EmptyTitle>No headings</EmptyTitle>
            <EmptyDescription>Add a Markdown heading to build an outline.</EmptyDescription>
          </EmptyHeader>
        </Empty>
      )}
    </div>
  );
}

export const DocumentOutline = memo(DocumentOutlineView);
