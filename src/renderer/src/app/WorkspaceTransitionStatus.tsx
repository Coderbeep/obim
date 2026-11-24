import { useAtomValue } from "jotai";
import { pdfLinkEditGateAtom, workspaceTransitionAtom } from "@renderer/store/workspaceTransitionStore";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@renderer/shared/ui/dialog";
import { Button } from "@renderer/shared/ui/button";
import { Spinner } from "@renderer/shared/ui/spinner";

export const WorkspaceTransitionStatus = () => {
  const transition = useAtomValue(workspaceTransitionAtom);
  const pdfEditGate = useAtomValue(pdfLinkEditGateAtom);
  return (
    <Dialog open={Boolean(transition && (!transition.background || pdfEditGate))}>
      <DialogContent
        className="max-w-sm"
        showCloseButton={false}
        onEscapeKeyDown={(event) => {
          event.preventDefault();
          transition?.cancel();
        }}
        onPointerDownOutside={(event) => event.preventDefault()}
      >
        <DialogTitle className="flex items-center gap-2">
          <Spinner />
          {transition?.label}
        </DialogTitle>
        <DialogDescription role="status">
          {transition?.phase === "preparing"
            ? "Finishing pending operations and saving your edits. Editing will resume when this operation finishes."
            : "Finishing the workspace operation. If a folder chooser is open, you can cancel there."}
        </DialogDescription>
        {/* Preserve the existing hidden Cancel; exposing it is a separate behavior change. */}
        {transition?.phase === "preparing" ? (
          <Button className="hidden" onClick={transition.cancel}>
            Cancel
          </Button>
        ) : null}
      </DialogContent>
    </Dialog>
  );
};
