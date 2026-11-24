import { Alert, AlertDescription } from "@renderer/shared/ui/alert";
import { RadioGroup, RadioGroupItem } from "@renderer/shared/ui/radio-group";
import { Field, FieldLabel, FieldLegend, FieldSet } from "@renderer/shared/ui/field";
import { useAtom, useStore } from "jotai";
import { useRef, useState } from "react";
import { pdfLinkTargetRequestAtom, type PdfLinkTargetRequest } from "@renderer/store/pdfLinkTargetStore";
import { pdfWorkspaceDestination } from "@shared/pdf-reference";
import { Button } from "@renderer/shared/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogTitle, DialogFooter } from "@renderer/shared/ui/dialog";
import { repairPdfReferenceTarget } from "./pdfReferenceActions";

const TargetChoice = ({ request, close }: { request: PdfLinkTargetRequest; close(): void }) => {
  const store = useStore();
  const [chosen, setChosen] = useState(request.candidates[0]);
  const [busy, setBusy] = useState(false);
  const validChoice = request.candidates.includes(chosen);
  const current = () => store.get(pdfLinkTargetRequestAtom) === request;
  const [error, setError] = useState<string | null>(null);
  const run = async (repair: boolean) => {
    if (!validChoice || !current()) return;
    setBusy(true);
    setError(null);
    try {
      if (repair && request.sourcePath) {
        const result = await repairPdfReferenceTarget(store, request.sourcePath, request.destination, chosen);
        if (!result.success) {
          if (current()) setError(result.error);
          return;
        }
      } else if (!(await request.open(pdfWorkspaceDestination(chosen, request.destination)))) {
        if (current()) setError("This PDF could not be opened. Its location may have changed.");
        return;
      }
      if (current()) close();
    } catch (failure) {
      if (current()) setError(failure instanceof Error ? failure.message : String(failure));
    } finally {
      if (current()) setBusy(false);
    }
  };
  return (
    <>
      <DialogTitle>Choose the intended PDF</DialogTitle>
      <DialogDescription>
        Choose the PDF this link should refer to. Opening a choice leaves your note unchanged. Repairing writes an
        explicit path; the note saves when all pending PDF choices are repaired.
      </DialogDescription>
      <FieldSet disabled={busy}>
        <FieldLegend className="sr-only">PDF destination</FieldLegend>
        <RadioGroup aria-label="PDF destination" value={chosen} onValueChange={setChosen} disabled={busy}>
          {request.candidates.map((path, index) => (
            <Field key={path} orientation="horizontal">
              <RadioGroupItem id={`pdf-target-${index}`} value={path} />
              <FieldLabel htmlFor={`pdf-target-${index}`} className="min-w-0 break-all">
                {path}
              </FieldLabel>
            </Field>
          ))}
        </RadioGroup>
      </FieldSet>
      {error ? (
        <Alert variant="destructive">
          <AlertDescription>{error}</AlertDescription>
        </Alert>
      ) : null}
      <DialogFooter>
        <Button variant="outline" disabled={busy} onClick={close}>
          Cancel
        </Button>
        {request.sourcePath ? (
          <Button variant="outline" disabled={busy || !validChoice} onClick={() => void run(true)}>
            Repair this link
          </Button>
        ) : null}
        <Button disabled={busy || !validChoice} onClick={() => void run(false)}>
          Open PDF
        </Button>
      </DialogFooter>
    </>
  );
};
export const PdfLinkTargetDialog = () => {
  const [request, setRequest] = useAtom(pdfLinkTargetRequestAtom);
  const owner = useRef({ request, key: 0 });
  if (owner.current.request !== request) owner.current = { request, key: owner.current.key + 1 };
  return (
    <Dialog
      open={Boolean(request)}
      onOpenChange={(open) => !open && setRequest((current) => (current === request ? null : current))}
    >
      <DialogContent>
        {request ? (
          <TargetChoice
            key={owner.current.key}
            request={request}
            close={() => setRequest((current) => (current === request ? null : current))}
          />
        ) : null}
      </DialogContent>
    </Dialog>
  );
};
