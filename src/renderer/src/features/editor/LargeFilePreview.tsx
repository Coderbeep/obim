import { Empty, EmptyContent, EmptyDescription, EmptyHeader, EmptyTitle } from "@renderer/shared/ui/empty";
import { Spinner } from "@renderer/shared/ui/spinner";
import { Textarea } from "@renderer/shared/ui/textarea";
import { autoHideScrollbar } from "@renderer/shared/ui/autoHideScrollbar";
import { useEffect, useState } from "react";

import {
  openInDefaultApp,
  readLargeTextPreview,
  revealInSystemFileManager,
} from "@renderer/features/files/workspaceFileService";
import { Button } from "@renderer/shared/ui/button";
import type { LargeTextPreview as LargeTextPreviewResult } from "@shared/large-files";
import type { FileItem } from "@shared/file-item";

type PreviewState =
  { status: "loading" } | { status: "error"; message: string } | { status: "ready"; preview: LargeTextPreviewResult };

const numberFormatter = new Intl.NumberFormat(undefined, { maximumFractionDigits: 1 });
const formatBytes = (bytes: number) => {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${numberFormatter.format(bytes / 1024)} KiB`;
  return `${numberFormatter.format(bytes / (1024 * 1024))} MiB`;
};

export const LargeFilePreview = ({ file }: { file: FileItem }) => {
  const [retry, setRetry] = useState(0);
  const [state, setState] = useState<PreviewState>({ status: "loading" });

  useEffect(() => {
    let current = true;
    setState({ status: "loading" });
    void readLargeTextPreview(file.path).then((result) => {
      if (!current) return;
      setState(
        result.success ? { status: "ready", preview: result.preview } : { status: "error", message: result.error },
      );
    });
    return () => {
      current = false;
    };
  }, [file.path, retry]);

  if (state.status === "loading") {
    return (
      <div className="flex h-full items-center justify-center gap-2 text-ui-body text-muted-foreground" role="status">
        <Spinner aria-hidden="true" />
        Loading preview…
      </div>
    );
  }

  if (state.status === "error") {
    return (
      <Empty className="h-full">
        <EmptyHeader>
          <EmptyTitle>Preview unavailable</EmptyTitle>
          <EmptyDescription>{state.message}</EmptyDescription>
        </EmptyHeader>
        <EmptyContent>
          <div className="flex gap-2">
            <Button type="button" variant="outline" onClick={() => setRetry((value) => value + 1)}>
              Retry
            </Button>
            <Button type="button" onClick={() => void openInDefaultApp(file.path)}>
              Open in default app
            </Button>
          </div>
        </EmptyContent>
      </Empty>
    );
  }

  const { preview } = state;
  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border bg-muted px-4 py-2.5">
        <div>
          <div className="text-ui-body font-bold text-foreground">Large-file preview</div>
          <div className="text-ui-meta text-muted-foreground">
            {preview.truncated
              ? `Showing the beginning of the file (${formatBytes(preview.previewBytes)} of ${formatBytes(
                  preview.sizeBytes,
                )}).`
              : `Showing the complete file (${formatBytes(preview.sizeBytes)}).`}
            {preview.truncated ? " Content is truncated and read-only." : " Preview is read-only."}
          </div>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button type="button" variant="outline" onClick={() => void revealInSystemFileManager(file.path)}>
            Show in file manager
          </Button>
          <Button type="button" onClick={() => void openInDefaultApp(file.path)}>
            Open in default app
          </Button>
        </div>
      </div>
      <Textarea
        ref={autoHideScrollbar}
        aria-label={`Read-only preview of ${file.filename}`}
        className="scrollbar-auto-hide min-h-0 flex-1 resize-none overflow-auto whitespace-pre bg-background p-4 font-mono text-sm text-foreground outline-none"
        readOnly
        spellCheck={false}
        value={preview.content}
        wrap="off"
      />
    </div>
  );
};
