import { Input } from "@renderer/shared/ui/input";
import { IconChevron, IconX } from "@pierre/icons";
import { useEffect, useRef, useState } from "react";

import { Button } from "@renderer/shared/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger,
} from "@renderer/shared/ui/dropdown-menu";
import { IconButton } from "@renderer/shared/ui/IconButton";
import { Popover, PopoverAnchor } from "@renderer/shared/ui/popover";
import type { FrontmatterProperty } from "@shared/frontmatter";
import type { SupportedFrontmatterFieldType } from "@shared/frontmatter-fields";
import { NOTE_TYPE_FIELD_KEY } from "@shared/note-type-templates";

import { fieldTypeOrder, fieldTypes, initialFieldValue } from "./fields/fieldTypes";
import { getFieldOptions, normalizeFieldName, type FieldOption } from "./fields/fieldOptions";
import { predefinedField } from "./fields/predefinedFields";
import { SuggestionList, useSuggestions, type SuggestionOption } from "./Suggestions";
import { useWorkspaceFieldsLoader } from "./workspaceSuggestions";
import type { ApplyEdit } from "./types";

const fieldSuggestion = (field: FieldOption): SuggestionOption<FieldOption> => ({
  id: field.key,
  icon: fieldTypes[field.type].icon,
  label: field.key,
  value: field,
});

export const NewPropertyForm = ({
  onAbandonEmpty,
  onCancel,
  onEdit,
  onAdded,
  onValidationError,
  errorId,
  properties,
}: {
  onAbandonEmpty: (nextTarget: EventTarget | null) => void;
  onCancel: () => void;
  onEdit: ApplyEdit;
  onAdded: (key: string) => void;
  onValidationError: (message: string | null) => void;
  errorId: string;
  properties: readonly FrontmatterProperty[];
}) => {
  const loadWorkspaceFields = useWorkspaceFieldsLoader();
  const keyRef = useRef<HTMLInputElement>(null);
  const [key, setKey] = useState("");
  const [selectedType, setSelectedType] = useState<SupportedFrontmatterFieldType | null>(null);
  const [suggestedType, setSuggestedType] = useState<SupportedFrontmatterFieldType | null>(null);
  const [typeMenuOpen, setTypeMenuOpen] = useState(false);
  const [invalid, setInvalid] = useState(false);
  const focusNameAfterType = useRef(false);
  const requiredType = predefinedField(key.trim())?.requiredType;
  const type = requiredType ?? selectedType ?? suggestedType ?? "text";
  const { icon: TypeIcon, label: typeLabel } = fieldTypes[type];

  useEffect(() => {
    const previousFocus = document.activeElement;
    keyRef.current?.focus();
    if (document.activeElement === keyRef.current) return undefined;
    const frame = window.requestAnimationFrame(() => {
      if (document.activeElement === previousFocus) keyRef.current?.focus();
    });
    return () => window.cancelAnimationFrame(frame);
  }, []);

  const rejectName = (message: string) => {
    onValidationError(message);
    setInvalid(true);
    keyRef.current?.focus();
    suggestions.closeSuggestions();
  };

  const submitCandidate = () => {
    const normalizedKey = key.trim();
    if (!normalizedKey) {
      rejectName("Enter a field name.");
      return;
    }
    if (normalizedKey === NOTE_TYPE_FIELD_KEY) {
      rejectName("Use the note type selector to change the type field.");
      return;
    }
    if (
      properties.some(({ key: currentKey }) => normalizeFieldName(currentKey) === normalizeFieldName(normalizedKey))
    ) {
      rejectName(`Field “${normalizedKey}” already exists.`);
      return;
    }
    if (onEdit({ type: "insert", key: normalizedKey, value: initialFieldValue(type) })) onAdded(normalizedKey);
  };

  const suggestions = useSuggestions<FieldOption>({
    query: key,
    autoHighlight: false,
    loadOptions: async () => {
      const workspaceFields = await loadWorkspaceFields().catch(() => []);
      return getFieldOptions({ properties, workspaceFields }).map(fieldSuggestion);
    },
    onSelect: ({ value }) => {
      setKey(value.key);
      setSuggestedType(value.type);
      setInvalid(false);
      onValidationError(null);
      keyRef.current?.focus();
    },
    onCommitQuery: submitCandidate,
  });

  return (
    <form
      className="note-details-row note-details-add-row"
      aria-label="Add note field"
      onBlur={(event) => {
        if (!key.trim() && !selectedType && !typeMenuOpen && !event.currentTarget.contains(event.relatedTarget)) {
          onAbandonEmpty(event.relatedTarget);
        }
      }}
      onSubmit={(event) => {
        event.preventDefault();
        submitCandidate();
      }}
    >
      <DropdownMenu modal={false} open={typeMenuOpen} onOpenChange={setTypeMenuOpen}>
        <DropdownMenuTrigger asChild>
          <Button
            type="button"
            variant="ghost"
            size="xs"
            aria-label={`Field type: ${typeLabel}`}
            title={requiredType ? `${key.trim()} requires ${typeLabel}` : "Choose field type"}
          >
            <TypeIcon className="size-4" />
            {typeLabel}
            <IconChevron aria-hidden="true" />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent
          align="start"
          onCloseAutoFocus={(event) => {
            if (!focusNameAfterType.current) return;
            focusNameAfterType.current = false;
            event.preventDefault();
            keyRef.current?.focus();
            suggestions.closeSuggestions();
          }}
        >
          <DropdownMenuRadioGroup value={type}>
            {fieldTypeOrder.map((candidate) => {
              const { icon: Icon, label } = fieldTypes[candidate];
              return (
                <DropdownMenuRadioItem
                  key={candidate}
                  value={candidate}
                  disabled={Boolean(requiredType) && candidate !== requiredType}
                  onSelect={() => {
                    if (!requiredType) setSelectedType(candidate);
                    focusNameAfterType.current = true;
                  }}
                >
                  <Icon />
                  {label}
                </DropdownMenuRadioItem>
              );
            })}
          </DropdownMenuRadioGroup>
        </DropdownMenuContent>
      </DropdownMenu>
      <Popover open={!typeMenuOpen && suggestions.expanded} onOpenChange={suggestions.onOpenChange}>
        <PopoverAnchor asChild>
          <Input
            density="compact"
            appearance="embedded"
            {...suggestions.inputProps}
            ref={keyRef}
            type="text"
            className="note-details-key-input note-details-property-key-input"
            aria-label="New field name"
            aria-invalid={invalid || undefined}
            aria-describedby={invalid ? errorId : undefined}
            autoCapitalize="none"
            autoCorrect="off"
            spellCheck={false}
            placeholder="Field name"
            value={key}
            onFocus={suggestions.openSuggestions}
            onClick={suggestions.openSuggestions}
            onBlur={suggestions.closeSuggestions}
            onChange={(event) => {
              const value = event.currentTarget.value;
              setKey(value);
              setSuggestedType(null);
              if (invalid) {
                onValidationError(null);
                setInvalid(false);
              }
              suggestions.refreshSuggestions(value);
            }}
            onKeyDown={(event) => {
              if (event.key === "Enter" && event.nativeEvent.isComposing) {
                event.preventDefault();
                return;
              }
              suggestions.onInputKeyDown(event);
            }}
          />
        </PopoverAnchor>
        <SuggestionList {...suggestions.listProps} />
      </Popover>
      <Button type="submit" variant="secondary" size="xs">
        Add
      </Button>
      <IconButton icon={IconX} label="Cancel adding field" variant="ghost" size="icon-xs" onClick={onCancel} />
    </form>
  );
};
