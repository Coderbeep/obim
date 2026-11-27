import { Empty, EmptyContent, EmptyDescription, EmptyHeader, EmptyTitle } from "@renderer/shared/ui/empty";
import { Spinner } from "@renderer/shared/ui/spinner";
import { Separator } from "@renderer/shared/ui/separator";
import { autoHideScrollbar } from "@renderer/shared/ui/autoHideScrollbar";
import { IconCopy, IconFileExport, IconFolderOpen, IconImage, IconMinus, IconPlus, IconRefresh } from "@pierre/icons";
import { useSetAtom } from "jotai";
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type MouseEvent as ReactMouseEvent,
  type PointerEvent as ReactPointerEvent,
} from "react";

import { addNotificationAtom, NotificationLevel } from "@renderer/store/NotificationsStore";
import { Button } from "@renderer/shared/ui/button";
import { Dialog, DialogContent, DialogTitle } from "@renderer/shared/ui/dialog";
import { MenuOption } from "@renderer/shared/ui/MenuOption";
import { Popover, PopoverAnchor, PopoverContent } from "@renderer/shared/ui/popover";
import type { FileItem } from "@shared/file-item";
import { imageSourceUrl, isRemoteImageSource } from "./imageSource";
import { copyRenderedImage } from "./imageClipboard";
import { clampZoom, computeFitScale, wheelZoomFactor } from "./imageViewerZoom";

import { exportWorkspaceFileCopy, openInDefaultApp, revealInSystemFileManager } from "./workspaceFileService";

type ImageFile = Extract<FileItem, { isDirectory: false }>;
type ViewerMode = "fit" | "scaled";

export const ImageViewer = ({
  file,
  modalOnly = false,
  onClose,
}: {
  file: ImageFile;
  modalOnly?: boolean;
  onClose?: () => void;
}) => {
  const addNotification = useSetAtom(addNotificationAtom);
  const viewportRef = useRef<HTMLDivElement>(null);
  const fullImageRef = useRef<HTMLImageElement>(null);
  const zoomAnchorRef = useRef<{
    clientX: number;
    clientY: number;
    fractionX: number;
    fractionY: number;
  } | null>(null);
  const [viewportNode, setViewportNode] = useState<HTMLDivElement | null>(null);
  const panRef = useRef<{ left: number; top: number; x: number; y: number } | null>(null);
  const [open, setOpen] = useState(modalOnly);
  const [imageMenu, setImageMenu] = useState<{ image: HTMLImageElement; point: DOMRect } | null>(null);
  const [loadState, setLoadState] = useState<"loading" | "loaded" | "error">("loading");
  const [reloadRevision, setReloadRevision] = useState(0);
  const [mode, setMode] = useState<ViewerMode>("fit");
  const [zoom, setZoom] = useState(1);
  const [fitScale, setFitScale] = useState(1);
  const [naturalSize, setNaturalSize] = useState({ width: 0, height: 0 });
  const modeRef = useRef<ViewerMode>("fit");
  const zoomRef = useRef(1);
  const fitScaleRef = useRef(1);
  const remote = isRemoteImageSource(file.relativePath);
  const source = file.relativePath
    ? `${imageSourceUrl(file.relativePath)}${remote ? "" : `?preview=${reloadRevision}`}`
    : "";

  const notifyError = (title: string, message: string) =>
    addNotification({
      id: crypto.randomUUID(),
      level: NotificationLevel.ERROR,
      title,
      message,
      path: file.path,
      timestamp: Date.now(),
    });

  const reveal = async () => {
    const result = await revealInSystemFileManager(file.path);
    if (!result.success) notifyError("Could not show image", result.error);
  };
  const openExternal = async () => {
    if (remote) {
      await window.api.openExternalLink(file.relativePath);
      return;
    }
    const result = await openInDefaultApp(file.path);
    if (!result.success) notifyError("Could not open image", result.error);
  };
  const saveCopy = async () => {
    const result = await exportWorkspaceFileCopy(file.path);
    if (result.status === "error") notifyError("Could not save a copy", result.error);
    if (result.status === "exported") {
      addNotification({
        id: crypto.randomUUID(),
        level: NotificationLevel.INFO,
        title: "Image copy saved",
        message: result.path,
        timestamp: Date.now(),
      });
    }
  };
  const openImageMenu = (event: ReactMouseEvent<HTMLElement>) => {
    const image = event.currentTarget.querySelector("img");
    if (!image) return;
    event.preventDefault();
    event.stopPropagation();
    setImageMenu({ image, point: new DOMRect(event.clientX, event.clientY, 0, 0) });
  };
  const copyImage = async (image: HTMLImageElement) => {
    try {
      const result = await copyRenderedImage(image);
      if (!result.success) notifyError("Could not copy image", result.error);
    } catch (error) {
      notifyError("Could not copy image", error instanceof Error ? error.message : String(error));
    }
  };
  const applyScaledZoom = useCallback((next: number) => {
    const clamped = clampZoom(next, Math.min(fitScaleRef.current, zoomRef.current));
    modeRef.current = "scaled";
    zoomRef.current = clamped;
    setMode("scaled");
    setZoom(clamped);
  }, []);
  const selectFit = useCallback(() => {
    modeRef.current = "fit";
    zoomRef.current = 1;
    setMode("fit");
    setZoom(1);
  }, []);
  const changeZoomByStep = useCallback(
    (delta: number) => {
      const base = modeRef.current === "fit" ? fitScaleRef.current : zoomRef.current;
      applyScaledZoom(base + delta);
    },
    [applyScaledZoom],
  );
  const attachViewport = useCallback((node: HTMLDivElement | null) => {
    viewportRef.current = node;
    setViewportNode(node);
  }, []);

  useLayoutEffect(() => {
    if (!open || !viewportNode || !naturalSize.width || !naturalSize.height) return;
    const viewport = viewportNode;
    const updateFitScale = () => {
      const next = computeFitScale(naturalSize.width, naturalSize.height, viewport.clientWidth, viewport.clientHeight);
      if (next === fitScaleRef.current) return;
      fitScaleRef.current = next;
      setFitScale(next);
    };
    updateFitScale();
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(updateFitScale);
    observer.observe(viewport);
    return () => observer.disconnect();
  }, [naturalSize.height, naturalSize.width, open, viewportNode]);

  useEffect(() => {
    if (!open || !viewportNode) return;
    const viewport = viewportNode;
    const handleWheel = (event: WheelEvent) => {
      if (!event.ctrlKey && !event.metaKey) return;
      event.preventDefault();
      event.stopPropagation();
      const factor = wheelZoomFactor(event.deltaY, event.deltaMode, viewport.clientHeight);
      if (factor === 1) return;
      const base = modeRef.current === "fit" ? fitScaleRef.current : zoomRef.current;
      const next = clampZoom(base * factor, Math.min(fitScaleRef.current, zoomRef.current));
      if (next === base) return;
      const rect = fullImageRef.current?.getBoundingClientRect();
      zoomAnchorRef.current =
        rect && rect.width > 0 && rect.height > 0
          ? {
              clientX: event.clientX,
              clientY: event.clientY,
              fractionX: (event.clientX - rect.left) / rect.width,
              fractionY: (event.clientY - rect.top) / rect.height,
            }
          : null;
      applyScaledZoom(next);
    };
    viewport.addEventListener("wheel", handleWheel, { passive: false });
    return () => viewport.removeEventListener("wheel", handleWheel);
  }, [applyScaledZoom, open, viewportNode]);

  useLayoutEffect(() => {
    const anchor = zoomAnchorRef.current;
    if (!anchor) return;
    zoomAnchorRef.current = null;
    const viewport = viewportRef.current;
    const image = fullImageRef.current;
    if (!viewport || !image) return;
    const rect = image.getBoundingClientRect();
    if (!rect.width || !rect.height) return;
    viewport.scrollLeft += rect.left - (anchor.clientX - anchor.fractionX * rect.width);
    viewport.scrollTop += rect.top - (anchor.clientY - anchor.fractionY * rect.height);
  }, [mode, viewportNode, zoom]);

  const retry = () => {
    setLoadState("loading");
    setReloadRevision((revision) => revision + 1);
  };
  const startPan = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (mode === "fit" || event.button !== 0 || !viewportRef.current) return;
    event.currentTarget.setPointerCapture(event.pointerId);
    panRef.current = {
      left: viewportRef.current.scrollLeft,
      top: viewportRef.current.scrollTop,
      x: event.clientX,
      y: event.clientY,
    };
  };
  const movePan = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (!panRef.current || !viewportRef.current) return;
    viewportRef.current.scrollLeft = panRef.current.left - (event.clientX - panRef.current.x);
    viewportRef.current.scrollTop = panRef.current.top - (event.clientY - panRef.current.y);
  };
  const stopPan = () => {
    panRef.current = null;
  };

  const image = (fullViewer: boolean) => (
    <img
      key={`${source}:${reloadRevision}:${fullViewer ? "full" : "pane"}`}
      ref={fullViewer ? fullImageRef : undefined}
      src={source}
      alt={file.filename}
      draggable={false}
      className={
        fullViewer ? (mode === "fit" ? "image-viewer-image-fit" : "image-viewer-image-scaled") : "image-preview-image"
      }
      style={
        fullViewer && mode === "scaled" && naturalSize.width
          ? { width: naturalSize.width * zoom, height: naturalSize.height * zoom }
          : undefined
      }
      onLoad={(event) => {
        setNaturalSize({ width: event.currentTarget.naturalWidth, height: event.currentTarget.naturalHeight });
        setLoadState("loaded");
      }}
      onError={() => setLoadState("error")}
    />
  );

  return (
    <>
      {!modalOnly && (
        <section className="image-preview" ref={autoHideScrollbar} aria-label={`Image preview for ${file.filename}`}>
          <div className="image-preview-toolbar">
            <span className="image-preview-meta">
              <IconImage size={14} aria-hidden="true" />
              {naturalSize.width ? `${naturalSize.width} × ${naturalSize.height}` : "Image"}
            </span>
            <Button type="button" variant="ghost" size="xs" disabled={remote} onClick={() => void saveCopy()}>
              <IconFileExport size={14} aria-hidden="true" />
              Save a copy
            </Button>
            <Button
              type="button"
              variant="ghost"
              size="icon-sm"
              disabled={remote}
              onClick={() => void reveal()}
              aria-label="Show image in file manager"
              title="Show in file manager"
            >
              <IconFolderOpen size={14} aria-hidden="true" />
            </Button>
          </div>
          {loadState === "error" ? (
            <div className="image-preview-trigger image-preview-trigger-error scrollbar-auto-hide">
              <Empty role="alert" className="max-w-sm">
                <EmptyHeader>
                  <EmptyTitle>Image could not be loaded</EmptyTitle>
                  <EmptyDescription>Check that the file still exists and is a supported image.</EmptyDescription>
                </EmptyHeader>
                <EmptyContent>
                  <Button type="button" size="xs" variant="outline" onClick={retry}>
                    <IconRefresh size={14} aria-hidden="true" />
                    Retry
                  </Button>
                </EmptyContent>
              </Empty>
            </div>
          ) : (
            <button
              type="button"
              className="image-preview-trigger scrollbar-auto-hide"
              onClick={() => setOpen(true)}
              onContextMenu={openImageMenu}
              aria-label={`Open full image viewer for ${file.filename}`}
            >
              {loadState === "loading" ? (
                <span className="image-preview-status" role="status">
                  <Spinner aria-hidden="true" />
                  Loading image…
                </span>
              ) : null}
              {image(false)}
            </button>
          )}
        </section>
      )}

      <Dialog
        open={open}
        onOpenChange={(next) => {
          setOpen(next);
          if (!next) onClose?.();
        }}
      >
        <DialogContent className="image-viewer-dialog" ref={autoHideScrollbar} aria-describedby={undefined}>
          <DialogTitle className="sr-only">Preview {file.filename}</DialogTitle>
          <header className="image-viewer-header">
            <div className="image-viewer-title">
              <strong>{file.filename}</strong>
              <span>{naturalSize.width ? `${naturalSize.width} × ${naturalSize.height}` : file.relativePath}</span>
            </div>
            <div className="image-viewer-controls scrollbar-auto-hide" aria-label="Image controls">
              <Button
                type="button"
                variant={mode === "fit" ? "secondary" : "ghost"}
                size="xs"
                onClick={selectFit}
                aria-pressed={mode === "fit"}
              >
                Fit
              </Button>
              <Button
                type="button"
                variant={mode === "scaled" && zoom === 1 ? "secondary" : "ghost"}
                size="xs"
                aria-pressed={mode === "scaled" && zoom === 1}
                onClick={() => applyScaledZoom(1)}
              >
                Actual size
              </Button>
              <Button
                type="button"
                variant="ghost"
                size="icon-sm"
                onClick={() => changeZoomByStep(-0.1)}
                aria-label="Zoom out"
              >
                <IconMinus size={14} />
              </Button>
              <span className="image-viewer-zoom" aria-live="polite">
                {Math.round((mode === "fit" ? fitScale : zoom) * 100)}%
              </span>
              <Button
                type="button"
                variant="ghost"
                size="icon-sm"
                onClick={() => changeZoomByStep(0.1)}
                aria-label="Zoom in"
              >
                <IconPlus size={14} />
              </Button>
              <Separator orientation="vertical" className="mx-1 h-4" />
              <Button
                type="button"
                variant="ghost"
                size="xs"
                disabled={remote && !/^https?:/i.test(file.relativePath)}
                onClick={() => void openExternal()}
              >
                Open externally
              </Button>
              <Button type="button" variant="ghost" size="xs" disabled={remote} onClick={() => void reveal()}>
                Reveal
              </Button>
              <Button type="button" variant="ghost" size="xs" disabled={remote} onClick={() => void saveCopy()}>
                Save a copy
              </Button>
            </div>
          </header>
          <div
            ref={attachViewport}
            className="image-viewer-viewport scrollbar-auto-hide"
            data-pannable={mode === "scaled" ? "true" : undefined}
            tabIndex={0}
            aria-label="Image canvas. Use arrow keys to pan and plus or minus to zoom."
            onPointerDown={startPan}
            onPointerMove={movePan}
            onPointerUp={stopPan}
            onPointerCancel={stopPan}
            onContextMenu={openImageMenu}
            onKeyDown={(event) => {
              if (event.key === "+" || event.key === "=") {
                event.preventDefault();
                changeZoomByStep(0.1);
              } else if (event.key === "-") {
                event.preventDefault();
                changeZoomByStep(-0.1);
              } else if (event.key === "0") {
                event.preventDefault();
                selectFit();
              } else if (["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown"].includes(event.key)) {
                event.preventDefault();
                viewportRef.current?.scrollBy({
                  left: event.key === "ArrowLeft" ? -60 : event.key === "ArrowRight" ? 60 : 0,
                  top: event.key === "ArrowUp" ? -60 : event.key === "ArrowDown" ? 60 : 0,
                });
              }
            }}
          >
            {loadState === "error" ? (
              <Empty role="alert" className="max-w-sm">
                <EmptyHeader>
                  <EmptyTitle>Image could not be loaded</EmptyTitle>
                  <EmptyDescription>Check that the file still exists and is a supported image.</EmptyDescription>
                </EmptyHeader>
                <EmptyContent>
                  <Button type="button" size="xs" variant="outline" onClick={retry}>
                    <IconRefresh size={14} aria-hidden="true" />
                    Retry
                  </Button>
                </EmptyContent>
              </Empty>
            ) : mode === "scaled" && naturalSize.width ? (
              <div
                className="image-viewer-stage"
                style={{ width: naturalSize.width * zoom, height: naturalSize.height * zoom }}
              >
                {loadState === "loading" ? (
                  <span className="image-preview-status" role="status">
                    <Spinner aria-hidden="true" />
                    Loading image…
                  </span>
                ) : null}
                {image(true)}
              </div>
            ) : (
              <>
                {loadState === "loading" ? (
                  <span className="image-preview-status" role="status">
                    <Spinner aria-hidden="true" />
                    Loading image…
                  </span>
                ) : null}
                {image(true)}
              </>
            )}
          </div>
          <footer className="image-viewer-footer">
            Drag to pan at actual size · Pinch or Ctrl/⌘ + wheel to zoom · Arrow keys to pan
          </footer>
        </DialogContent>
      </Dialog>
      <Popover modal open={imageMenu !== null} onOpenChange={(next) => !next && setImageMenu(null)}>
        {imageMenu ? (
          <>
            <PopoverAnchor virtualRef={{ current: { getBoundingClientRect: () => imageMenu.point } }} />
            <PopoverContent
              aria-label="Image actions"
              align="start"
              sideOffset={0}
              size="auto"
              padding="none"
              className="p-1"
              onCloseAutoFocus={(event) => {
                event.preventDefault();
                (imageMenu.image.closest("button") ?? viewportRef.current)?.focus({ preventScroll: true });
              }}
            >
              <MenuOption
                density="compact"
                disabled={!imageMenu.image.complete || !imageMenu.image.naturalWidth}
                onClick={() => {
                  setImageMenu(null);
                  void copyImage(imageMenu.image);
                }}
              >
                <IconCopy aria-hidden="true" size={14} />
                Copy image
              </MenuOption>
              <MenuOption
                density="compact"
                disabled={remote && !/^https?:/i.test(file.relativePath)}
                onClick={() => {
                  setImageMenu(null);
                  void openExternal();
                }}
              >
                <IconImage aria-hidden="true" size={14} />
                Open externally
              </MenuOption>
              <MenuOption
                density="compact"
                disabled={remote}
                onClick={() => {
                  setImageMenu(null);
                  void reveal();
                }}
              >
                <IconFolderOpen aria-hidden="true" size={14} />
                Reveal
              </MenuOption>
              <MenuOption
                density="compact"
                disabled={remote}
                onClick={() => {
                  setImageMenu(null);
                  void saveCopy();
                }}
              >
                <IconFileExport aria-hidden="true" size={14} />
                Save a copy
              </MenuOption>
            </PopoverContent>
          </>
        ) : null}
      </Popover>
    </>
  );
};
