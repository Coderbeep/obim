/**
 * Top-level Note Details editor.
 *
 * This component coordinates child controls, source-edit errors, and focus.
 * Parsing and source mutation stay at the NoteHeaderExtension boundary.
 */
import { IconChevron, IconCode, IconPlus } from "@pierre/icons";
import { useId, useLayoutEffect, useRef, useState } from "react";

import { Button } from "@renderer/shared/ui/button";
import {
  AlertDialog,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@renderer/shared/ui/alert-dialog";
import { type FrontmatterEdit, type FrontmatterProperty } from "@shared/frontmatter";
import { frontmatterFieldType, type SupportedFrontmatterFieldType } from "@shared/frontmatter-fields";

import { NewPropertyForm } from "./NewPropertyForm";
import { NoteDetailsSummary } from "./NoteDetailsSummary";
import { PropertyRow } from "./PropertyRow";
import type { PropertyFocusTarget } from "./PropertyRow";
import { focusPropertyRow, handlePropertyRowKeyDown } from "./keyboardNavigation";
import type { ApplyEdit } from "./types";
import { predefinedField } from "./fields/predefinedFields";
import { convertFieldValue } from "./fields/fieldTypeConversions";
import { fieldTypeLabel, initialFieldValue } from "./fields/fieldTypes";
import { normalizeFieldName } from "./fields/fieldOptions";

type NoteDetailsEditorProps = {
  editingYaml?: boolean;
  hasFrontmatter?: boolean;
  isEditorFocused?: () => boolean;
  onEdit: (edit: FrontmatterEdit) => string | null;
  onEditYaml?: () => void;
  onReturnToEditor?: () => void;
  onToggleWithEditorFocus?: () => void;
  onUndo?: () => void;
  properties: readonly FrontmatterProperty[];
};

type PendingTypeChange = {
  from: SupportedFrontmatterFieldType;
  key: string;
  to: SupportedFrontmatterFieldType;
};

const ConfirmTypeChangeDialog = ({
  applyEdit,
  error,
  onClose,
  pendingTypeChange,
}: {
  applyEdit: ApplyEdit;
  error: string | null;
  onClose: () => void;
  pendingTypeChange: PendingTypeChange | null;
}) =>
  pendingTypeChange ? (
    <AlertDialog open onOpenChange={(open) => !open && onClose()}>
      <AlertDialogContent className="wrap-anywhere">
        <AlertDialogHeader>
          <AlertDialogTitle>
            Change {pendingTypeChange.key} to {fieldTypeLabel(pendingTypeChange.to)}?
          </AlertDialogTitle>
          <AlertDialogDescription>
            Changing “{pendingTypeChange.key}” from {fieldTypeLabel(pendingTypeChange.from)} to{" "}
            {fieldTypeLabel(pendingTypeChange.to)} will discard its current value in this note. The field will be reset
            to the default {fieldTypeLabel(pendingTypeChange.to)} value.
          </AlertDialogDescription>
        </AlertDialogHeader>
        {error ? (
          <p role="alert" className="text-sm text-destructive">
            {error}
          </p>
        ) : null}
        <AlertDialogFooter>
          <AlertDialogCancel type="button">Cancel</AlertDialogCancel>
          <Button
            type="button"
            variant="destructive"
            onClick={() => {
              if (
                applyEdit({
                  type: "upsert",
                  key: pendingTypeChange.key,
                  value: initialFieldValue(pendingTypeChange.to),
                })
              ) {
                onClose();
              }
            }}
          >
            Change type
          </Button>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  ) : null;

/**
 * Renders the collapsed summary and expanded frontmatter editor.
 *
 * Child controls emit one `FrontmatterEdit`; `onEdit` returns an error message
 * or `null`, and updated parsed properties arrive through the next render.
 */
export const NoteDetailsEditor = ({
  editingYaml = false,
  hasFrontmatter = false,
  isEditorFocused,
  properties,
  onEdit,
  onEditYaml,
  onReturnToEditor,
  onToggleWithEditorFocus,
  onUndo,
}: NoteDetailsEditorProps) => {
  const [expanded, setExpanded] = useState(false);
  const [adding, setAdding] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [pendingTypeChange, setPendingTypeChange] = useState<PendingTypeChange | null>(null);
  const detailsId = useId();
  const summaryId = useId();
  const errorId = useId();
  const detailsRef = useRef<HTMLDivElement>(null);
  const addButtonRef = useRef<HTMLButtonElement>(null);
  const disclosureRef = useRef<HTMLButtonElement>(null);
  const rowKeys = useRef(new Map<string, string>());
  const renameSequence = useRef(0);
  const visibleProperties = properties.filter((property) => !predefinedField(property.key)?.hiddenFromDetails);
  const pendingFocus = useRef<
    | { focus: PropertyFocusTarget | "row" | "newValue"; key: string; type: "property" }
    | { type: "add" | "disclosure" }
    | null
  >(null);
  const empty = visibleProperties.length === 0;
  const shouldKeepEditorFocus = () => !empty && isEditorFocused?.();
  const detailsExpanded = expanded && !editingYaml;
  const wasEmpty = useRef(empty);

  const applyEdit: ApplyEdit = (edit) => {
    const nextError = onEdit(edit);
    setError(nextError);
    return nextError === null;
  };

  const fieldWarnings = visibleProperties.flatMap((property) => {
    const observedType = frontmatterFieldType(property.value);
    if (observedType === "unsupported") return [`${property.key}: unsupported value`];
    const requiredType = predefinedField(property.key)?.requiredType;
    if (requiredType && observedType !== requiredType) {
      return [`${property.key}: ${fieldTypeLabel(observedType)} does not match ${fieldTypeLabel(requiredType)}`];
    }
    return [];
  });

  useLayoutEffect(() => {
    if (!editingYaml) return;
    pendingFocus.current = null;
    setError(null);
    setAdding(false);
  }, [editingYaml]);

  useLayoutEffect(() => {
    if (editingYaml) return;
    const becameEmpty = !wasEmpty.current && empty;
    wasEmpty.current = empty;
    if (!becameEmpty) return;
    if (pendingFocus.current?.type !== "disclosure") pendingFocus.current = null;
    setAdding(false);
    setError(null);
    setExpanded(false);
  }, [editingYaml, empty]);

  useLayoutEffect(() => {
    const destination = pendingFocus.current;
    if (!destination) return;
    let focusTarget: HTMLElement | null;
    if (destination.type === "property") {
      const row = Array.from(detailsRef.current?.querySelectorAll<HTMLElement>("[data-property-key]") ?? []).find(
        (candidate) => candidate.dataset.propertyKey === destination.key,
      );
      if (!row) return;
      focusTarget =
        destination.focus === "row"
          ? row
          : row.querySelector<HTMLElement>(
              destination.focus === "type" ? "[data-note-details-type]" : "[data-note-details-primary]",
            );
    } else {
      focusTarget = destination.type === "add" ? addButtonRef.current : disclosureRef.current;
    }
    pendingFocus.current = null;
    focusTarget?.focus();
    if (
      destination.type === "property" &&
      destination.focus === "newValue" &&
      focusTarget instanceof HTMLInputElement &&
      !focusTarget.readOnly
    ) {
      focusTarget.select();
    }
  }, [adding, properties, pendingTypeChange]);

  const deleteProperty = (property: FrontmatterProperty) => {
    if (!applyEdit({ type: "remove", key: property.key })) return false;
    const index = visibleProperties.indexOf(property);
    const neighbor = visibleProperties[index + 1] ?? visibleProperties[index - 1];
    pendingFocus.current = neighbor ? { type: "property", key: neighbor.key, focus: "row" } : { type: "disclosure" };
    return true;
  };

  const cancelAdding = () => {
    pendingFocus.current = { type: empty ? "disclosure" : "add" };
    setError(null);
    setAdding(false);
    if (empty) setExpanded(false);
  };

  const abandonEmptyField = (nextTarget: EventTarget | null) => {
    if (empty && nextTarget instanceof HTMLElement && nextTarget.closest(".note-details-toolbar")) return;
    pendingFocus.current = null;
    setError(null);
    setAdding(false);
    if (empty) setExpanded(false);
  };

  const finishAdding = (key: string) => {
    pendingFocus.current = { type: "property", key, focus: "newValue" };
    setAdding(false);
  };

  const startAdding = () => {
    setError(null);
    setAdding(true);
  };

  const returnToEditor = () => {
    pendingFocus.current = null;
    setError(null);
    setAdding(false);
    setExpanded(false);
    if (onReturnToEditor) onReturnToEditor();
    else disclosureRef.current?.focus();
  };

  const changePropertyType = (property: FrontmatterProperty, type: SupportedFrontmatterFieldType) => {
    const observedType = frontmatterFieldType(property.value);
    if (observedType === "unsupported") return false;
    if (observedType === type) return true;
    const convertedCurrentValue = convertFieldValue(property.value, type);
    if (convertedCurrentValue !== undefined) {
      return applyEdit({ type: "upsert", key: property.key, value: convertedCurrentValue });
    }
    setError(null);
    setPendingTypeChange({ from: observedType, key: property.key, to: type });
    return true;
  };

  const renameProperty = (property: FrontmatterProperty, newKey: string, focus: PropertyFocusTarget | null) => {
    const normalizedKey = newKey.trim();
    if (normalizedKey === property.key) {
      setError(null);
      return true;
    }
    if (
      properties.some(
        (candidate) =>
          candidate.key !== property.key && normalizeFieldName(candidate.key) === normalizeFieldName(normalizedKey),
      )
    ) {
      setError(`Field “${normalizedKey}” already exists.`);
      return false;
    }
    if (focus) pendingFocus.current = { type: "property", key: normalizedKey, focus };
    if (applyEdit({ type: "rename", key: property.key, newKey: normalizedKey })) {
      // Keep the row mounted through the rename so its controls can finish the active interaction.
      rowKeys.current.set(normalizedKey, rowKeys.current.get(property.key) ?? `field:${property.key}`);
      rowKeys.current.set(property.key, `renamed:${++renameSequence.current}`);
      return true;
    }
    if (focus) pendingFocus.current = null;
    return false;
  };

  return (
    <div
      role="group"
      aria-label="Note details"
      aria-describedby={error && !pendingTypeChange ? errorId : undefined}
      className={`note-details${detailsExpanded ? " note-details-expanded" : ""}${empty ? " note-details-empty" : ""}`}
      onKeyDownCapture={(event) => {
        const target = event.target;
        if (event.nativeEvent.isComposing || !(target instanceof HTMLElement) || !event.currentTarget.contains(target))
          return;
        const editableTarget = target.closest("[contenteditable]");
        const textInputOwnsHistory =
          target.matches("input:not([type='checkbox']):not([type='radio']):not([type='button']), textarea") ||
          (editableTarget?.getAttribute("contenteditable") === "true" && event.currentTarget.contains(editableTarget));
        if (textInputOwnsHistory && (event.metaKey || event.ctrlKey) && ["z", "y"].includes(event.key.toLowerCase())) {
          // Keep native field history even when there is no field-local undo entry.
          // Stop ancestor editor shortcuts without preventing the input's default action.
          event.stopPropagation();
          return;
        }
        if (
          event.key === "Escape" &&
          target.getAttribute("aria-expanded") !== "true" &&
          target.closest(".note-details-add-row")
        ) {
          event.preventDefault();
          event.stopPropagation();
          if (target instanceof HTMLInputElement && !target.value) returnToEditor();
          else cancelAdding();
          return;
        }
        if (
          event.key === "Escape" &&
          !editingYaml &&
          (target === addButtonRef.current || target.closest(".note-details-toolbar"))
        ) {
          event.preventDefault();
          event.stopPropagation();
          returnToEditor();
          return;
        }
        if (event.key.toLowerCase() === "z" && !event.shiftKey && (event.ctrlKey || event.metaKey) && onUndo) {
          event.preventDefault();
          event.stopPropagation();
          onUndo();
          return;
        }
        if (detailsExpanded && !adding && event.key === "Enter" && (event.metaKey || event.ctrlKey)) {
          event.preventDefault();
          event.stopPropagation();
          startAdding();
          return;
        }
        if (!detailsRef.current) return;
        handlePropertyRowKeyDown({
          addButton: addButtonRef.current,
          disclosure: disclosureRef.current,
          event,
          onReturnToEditor: returnToEditor,
          root: detailsRef.current,
        });
      }}
    >
      <div className="note-details-toolbar">
        {!editingYaml ? (
          <Button
            ref={disclosureRef}
            variant="ghost"
            size="xs"
            type="button"
            className="note-details-disclosure"
            aria-controls={detailsId}
            aria-describedby={expanded ? undefined : summaryId}
            aria-expanded={expanded}
            aria-label={expanded ? "Hide note details" : "Show note details"}
            onMouseDown={(event) => {
              if (event.button === 0 && shouldKeepEditorFocus()) event.preventDefault();
            }}
            onClick={(event) => {
              if (event.detail > 0 && shouldKeepEditorFocus()) onToggleWithEditorFocus?.();
              if (expanded) {
                pendingFocus.current = null;
                setAdding(false);
                setError(null);
                setExpanded(false);
              } else if (empty) {
                setExpanded(true);
                startAdding();
              } else {
                setExpanded(true);
              }
            }}
            onKeyDown={(event) => {
              if (event.key === "ArrowDown") {
                event.preventDefault();
                if (expanded) {
                  if (detailsRef.current?.querySelector("[data-property-key]"))
                    focusPropertyRow(detailsRef.current, "first");
                  else if (adding)
                    detailsRef.current?.querySelector<HTMLInputElement>(".note-details-add-row input")?.focus();
                  else addButtonRef.current?.focus();
                } else {
                  returnToEditor();
                }
              }
            }}
          >
            {!empty ? <IconChevron className="note-details-chevron" aria-hidden="true" /> : null}
            <NoteDetailsSummary
              expanded={expanded}
              id={summaryId}
              properties={visibleProperties}
              warnings={fieldWarnings}
            />
          </Button>
        ) : null}
        {(editingYaml || (expanded && hasFrontmatter)) && onEditYaml ? (
          <Button
            type="button"
            variant="ghost"
            size="xs"
            className="note-details-yaml-trigger h-7 gap-1.5 px-2 text-muted-foreground"
            onClick={onEditYaml}
          >
            <IconCode aria-hidden="true" className="size-3.5!" />
            {editingYaml ? "Done" : "Edit YAML"}
          </Button>
        ) : null}
      </div>

      <div
        ref={detailsRef}
        id={detailsId}
        className="note-details-table-shell"
        hidden={editingYaml}
        inert={!detailsExpanded}
        aria-hidden={!detailsExpanded}
        onTransitionEnd={(event) => {
          if (event.propertyName !== "grid-template-rows" || !detailsExpanded) return;
          const focused = document.activeElement;
          if (focused && event.currentTarget.contains(focused)) focused.scrollIntoView?.({ block: "nearest" });
        }}
      >
        <div className="note-details-table-clip">
          <dl className="note-details-table">
            {visibleProperties.map((property) => (
              <PropertyRow
                key={rowKeys.current.get(property.key) ?? `field:${property.key}`}
                property={property}
                onDelete={deleteProperty}
                onEdit={applyEdit}
                onRename={renameProperty}
                onTypeChange={changePropertyType}
                onValidationError={setError}
                properties={properties}
              />
            ))}
          </dl>

          {adding ? (
            <NewPropertyForm
              errorId={errorId}
              onAbandonEmpty={abandonEmptyField}
              onCancel={cancelAdding}
              onEdit={applyEdit}
              onAdded={finishAdding}
              onValidationError={setError}
              properties={properties}
            />
          ) : null}

          {!adding ? (
            <div className="note-details-actions">
              <Button
                ref={addButtonRef}
                type="button"
                variant="ghost"
                size="xs"
                className="note-details-add-trigger"
                aria-label="Add field"
                title="Add field (Ctrl/⌘ Enter)"
                onClick={startAdding}
                onKeyDown={(event) => {
                  if (event.key === "ArrowDown") {
                    event.preventDefault();
                    returnToEditor();
                    return;
                  }
                  if (event.key !== "ArrowUp") return;
                  event.preventDefault();
                  if (detailsRef.current) focusPropertyRow(detailsRef.current, "last");
                }}
              >
                <IconPlus aria-hidden="true" />
                Add field
              </Button>
            </div>
          ) : null}

          {error && !pendingTypeChange ? (
            <p id={errorId} role="alert" className="note-details-error">
              {error}
            </p>
          ) : null}
        </div>
      </div>

      <ConfirmTypeChangeDialog
        applyEdit={applyEdit}
        error={error}
        onClose={() => {
          if (pendingTypeChange) pendingFocus.current = { type: "property", key: pendingTypeChange.key, focus: "type" };
          setError(null);
          setPendingTypeChange(null);
        }}
        pendingTypeChange={pendingTypeChange}
      />
    </div>
  );
};
