import { Separator } from "@renderer/shared/ui/separator";
import { IconBraces, IconCheck, IconChevronsClose, IconExpandAll, IconWarningOctogonFill } from "@pierre/icons";

import { Button } from "@renderer/shared/ui/button";

export type JsonEditorStatus =
  | { state: "checking"; count: 0 }
  | { state: "valid"; count: 0 }
  | { state: "invalid"; count: number; message: string; line: number | null };

const statusLabel = (status: JsonEditorStatus) => {
  if (status.state === "valid") return "Valid JSON";
  if (status.state === "invalid") return status.line ? `Invalid JSON · line ${status.line}` : "Invalid JSON";
  return "Checking JSON…";
};

const StatusIcon = ({ state }: { state: JsonEditorStatus["state"] }) => {
  if (state === "valid") return <IconCheck size={13} aria-hidden="true" />;
  if (state === "invalid") return <IconWarningOctogonFill size={13} aria-hidden="true" />;
  return <IconBraces size={13} aria-hidden="true" />;
};

export function JsonEditorToolbar({
  status,
  onFormat,
  onMinify,
  onFoldAll,
  onUnfoldAll,
  onGoToError,
}: {
  status: JsonEditorStatus;
  onFormat(): void;
  onMinify(): void;
  onFoldAll(): void;
  onUnfoldAll(): void;
  onGoToError(line: number): void;
}) {
  const canEdit = status.state === "valid";
  const errorLine = status.state === "invalid" ? status.line : null;
  const label = statusLabel(status);
  return (
    <div className="json-editor-toolbar" role="group" aria-label="JSON tools">
      <div className="json-editor-status" data-state={status.state} role="status" aria-atomic="true">
        <StatusIcon state={status.state} />
        {errorLine ? (
          <Button
            variant="ghost"
            size="xs"
            type="button"
            className="json-editor-status-label"
            title={`Go to error on line ${errorLine}`}
            onClick={() => onGoToError(errorLine)}
          >
            {label}
          </Button>
        ) : (
          <span className="json-editor-status-label">{label}</span>
        )}
        {status.state === "invalid" ? (
          <span className="json-editor-status-detail" title={status.message}>
            {status.message}
          </span>
        ) : null}
      </div>
      <div className="json-editor-actions">
        <Button
          type="button"
          variant="ghost"
          size="xs"
          className="json-editor-action"
          disabled={!canEdit}
          title="Format JSON (Shift+Alt+F)"
          onClick={onFormat}
        >
          Format
        </Button>
        <Button
          type="button"
          variant="ghost"
          size="xs"
          className="json-editor-action"
          disabled={!canEdit}
          title="Minify JSON (Shift+Alt+M)"
          onClick={onMinify}
        >
          Minify
        </Button>
        <Separator orientation="vertical" className="h-4" />
        <Button
          type="button"
          variant="ghost"
          size="icon-sm"
          className="json-editor-action json-editor-icon-action"
          aria-label="Fold all"
          title="Fold all"
          onClick={onFoldAll}
        >
          <IconChevronsClose size={14} />
        </Button>
        <Button
          type="button"
          variant="ghost"
          size="icon-sm"
          className="json-editor-action json-editor-icon-action"
          aria-label="Unfold all"
          title="Unfold all"
          onClick={onUnfoldAll}
        >
          <IconExpandAll size={14} />
        </Button>
      </div>
    </div>
  );
}
