import { IconChevron } from "@pierre/icons";
import { useEffect, useId, useRef, useState } from "react";

import { parseDueDate, toDateInputValue } from "@renderer/shared/date";
import { IconCalendar } from "@renderer/shared/icons/IconCalendar";
import { Button } from "@renderer/shared/ui/button";
import { Calendar } from "@renderer/shared/ui/calendar";
import { Checkbox } from "@renderer/shared/ui/checkbox";
import { Input } from "@renderer/shared/ui/input";
import { InputGroup, InputGroupAddon, InputGroupButton, InputGroupInput } from "@renderer/shared/ui/input-group";
import { Popover, PopoverAnchor, PopoverContent, PopoverTrigger } from "@renderer/shared/ui/popover";
import { frontmatterValueToText, type FrontmatterProperty } from "@shared/frontmatter";

import { initialFieldValue } from "../fields/fieldTypes";
import { predefinedField } from "../fields/predefinedFields";
import { hasModifier } from "../keyboardNavigation";
import { SuggestionList, useSuggestions, type SuggestionOption } from "../Suggestions";
import { filterValueSuggestions } from "../valueSuggestions";
import { ListValueEditor } from "./ListValueEditor";
import type { ApplyEdit } from "../types";

const suggestionPolicy = (
  options: readonly SuggestionOption<string>[],
  query: string,
  normalize: (value: string) => string,
) => {
  const normalizedSuggestions = options.map(({ value }) => normalize(value));
  const { visibleSuggestions } = filterValueSuggestions({
    suggestions: normalizedSuggestions,
    query: normalize(query),
  });
  const visible = new Set(visibleSuggestions);
  return options.filter(({ value }) => visible.has(normalize(value)));
};

const DATETIME_INPUT_PATTERN = /^(\d{4}-\d{2}-\d{2})T(\d{2}:\d{2}:\d{2})$/u;
const TIME_INPUT_PATTERN = /^\d{2}:\d{2}:\d{2}$/u;

const parseDatetimeInput = (text: string) => {
  if (!DATETIME_INPUT_PATTERN.test(text)) return null;
  const value = new Date(`${text}Z`);
  return !Number.isNaN(value.getTime()) && value.toISOString().slice(0, 19) === text ? value : null;
};

const useValueAcceptance = (commit: (value: string) => boolean, onAccepted: () => void) => {
  const skipBlur = useRef(false);
  return {
    cancel(input: HTMLInputElement, value: string, restoreDraft: (value: string) => void) {
      skipBlur.current = true;
      input.value = value;
      restoreDraft(value);
      input.closest<HTMLElement>("[data-property-key]")?.focus();
    },
    accept(input: HTMLInputElement, value = input.value) {
      if (!commit(value)) return;
      skipBlur.current = true;
      onAccepted();
    },
    commit(value: string) {
      if (!skipBlur.current) commit(value);
      skipBlur.current = false;
    },
  };
};

const DateValueEditor = ({
  onAccepted,
  onEdit,
  property,
}: {
  onAccepted: () => void;
  onEdit: ApplyEdit;
  property: FrontmatterProperty;
}) => {
  const [open, setOpen] = useState(false);
  const initialValue = property.value.kind === "date" ? property.value.source : "";
  const [draft, setDraft] = useState(initialValue);
  const [invalid, setInvalid] = useState(false);
  const errorId = useId();
  const inputRef = useRef<HTMLInputElement>(null);
  const calendarTriggerRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    setDraft(initialValue);
    setInvalid(false);
  }, [initialValue]);

  const selected = property.value.kind === "date" ? parseDueDate(property.value.source) : undefined;

  const commit = (value = draft) => {
    if (value === initialValue) return true;
    const date = parseDueDate(value);
    if (!date) {
      setInvalid(true);
      return false;
    }
    return onEdit({
      type: "upsert",
      key: property.key,
      value: initialFieldValue("date", date),
    });
  };
  const acceptance = useValueAcceptance(commit, onAccepted);

  const control = (
    <InputGroup className="ui-field date-time-field max-w-32">
      <InputGroupInput
        ref={inputRef}
        data-note-details-primary
        type="text"
        inputMode="numeric"
        aria-label={`Edit ${property.key} value`}
        aria-invalid={invalid || undefined}
        aria-describedby={invalid ? errorId : undefined}
        autoComplete="off"
        placeholder="YYYY-MM-DD"
        spellCheck={false}
        value={draft}
        onBlur={(event) => acceptance.commit(event.currentTarget.value)}
        onChange={(event) => {
          setDraft(event.currentTarget.value);
          setInvalid(false);
        }}
        onKeyDown={(event) => {
          if (event.nativeEvent.isComposing) return;
          if (event.key === "Enter") {
            event.preventDefault();
            acceptance.accept(event.currentTarget);
          } else if (event.key === "Escape") {
            event.preventDefault();
            event.stopPropagation();
            setInvalid(false);
            acceptance.cancel(event.currentTarget, initialValue, setDraft);
          } else if (
            event.key === "ArrowRight" &&
            !hasModifier(event) &&
            event.currentTarget.selectionStart === event.currentTarget.value.length &&
            event.currentTarget.selectionEnd === event.currentTarget.value.length
          ) {
            event.preventDefault();
            calendarTriggerRef.current?.focus();
          }
        }}
      />
      <InputGroupAddon align="inline-end">
        <Popover open={open} onOpenChange={setOpen}>
          <PopoverTrigger asChild>
            <InputGroupButton
              ref={calendarTriggerRef}
              size="icon-xs"
              aria-label={`Open ${property.key} calendar`}
              onKeyDown={(event) => {
                if (event.key !== "ArrowLeft" || hasModifier(event)) return;
                event.preventDefault();
                const input = inputRef.current;
                input?.focus();
                input?.setSelectionRange(input.value.length, input.value.length);
              }}
            >
              <IconCalendar day={selected?.getDate() ?? null} className="size-4" />
            </InputGroupButton>
          </PopoverTrigger>
          <PopoverContent size="sm" padding="none" align="start">
            <Calendar
              autoFocus
              classNames={{ root: "w-full" }}
              required
              mode="single"
              selected={selected}
              defaultMonth={selected}
              onSelect={(date) => {
                if (!date) return;
                const changed = onEdit({
                  type: "upsert",
                  key: property.key,
                  value: initialFieldValue("date", date),
                });
                if (changed) {
                  setDraft(toDateInputValue(date));
                  setInvalid(false);
                  setOpen(false);
                }
              }}
            />
          </PopoverContent>
        </Popover>
      </InputGroupAddon>
    </InputGroup>
  );

  return (
    <>
      {control}
      {invalid ? (
        <p className="note-details-error" id={errorId} role="alert">
          Enter a valid date (YYYY-MM-DD).
        </p>
      ) : null}
    </>
  );
};

const NumberValueEditor = ({
  onAccepted,
  onEdit,
  property,
}: {
  onAccepted: () => void;
  onEdit: ApplyEdit;
  property: FrontmatterProperty;
}) => {
  const initialValue = property.value.kind === "number" ? property.value.source : "";
  const [draft, setDraft] = useState(initialValue);
  const [invalid, setInvalid] = useState(false);
  const errorId = useId();

  useEffect(() => {
    setDraft(initialValue);
    setInvalid(false);
  }, [initialValue]);

  const commit = (text = draft) => {
    if (text === initialValue) return true;
    const value = Number(text);
    if (!text.trim() || !Number.isFinite(value)) {
      setInvalid(true);
      return false;
    }
    return onEdit({ type: "upsert", key: property.key, value });
  };
  const acceptance = useValueAcceptance(commit, onAccepted);

  return (
    <>
      <Input
        density="compact"
        appearance="embedded"
        data-note-details-primary
        type="number"
        step="any"
        className="note-details-input"
        aria-label={`Edit ${property.key} value`}
        aria-invalid={invalid || undefined}
        aria-describedby={invalid ? errorId : undefined}
        value={draft}
        onBlur={(event) => acceptance.commit(event.currentTarget.value)}
        onChange={(event) => {
          setDraft(event.currentTarget.value);
          setInvalid(false);
        }}
        onKeyDown={(event) => {
          if (event.nativeEvent.isComposing) return;
          if (event.key === "Enter") {
            event.preventDefault();
            acceptance.accept(event.currentTarget);
          } else if (event.key === "Escape") {
            event.preventDefault();
            event.stopPropagation();
            setInvalid(false);
            acceptance.cancel(event.currentTarget, initialValue, setDraft);
          }
        }}
      />
      {invalid ? (
        <p className="note-details-error" id={errorId} role="alert">
          Enter a number or press Escape to restore the previous value.
        </p>
      ) : null}
    </>
  );
};

const BooleanValueEditor = ({
  onAccepted,
  onEdit,
  property,
}: {
  onAccepted: () => void;
  onEdit: ApplyEdit;
  property: FrontmatterProperty;
}) => (
  <Checkbox
    data-note-details-primary
    aria-label={`Edit ${property.key} value`}
    checked={property.value.kind === "boolean" && property.value.value}
    onCheckedChange={(checked) => onEdit({ type: "upsert", key: property.key, value: checked === true })}
    onKeyDown={(event) => {
      if (event.key !== "Enter") return;
      event.preventDefault();
      onAccepted();
    }}
  />
);

const DatetimeValueEditor = ({
  onAccepted,
  onEdit,
  property,
}: {
  onAccepted: () => void;
  onEdit: ApplyEdit;
  property: FrontmatterProperty;
}) => {
  const [open, setOpen] = useState(false);
  const initialValue =
    property.value.kind === "date" && !property.value.dateOnly ? property.value.value.slice(0, 19) : "";
  const [draft, setDraft] = useState(initialValue);
  const [invalid, setInvalid] = useState(false);
  const errorId = useId();
  const inputRef = useRef<HTMLInputElement>(null);
  const calendarTriggerRef = useRef<HTMLButtonElement>(null);
  const selected = parseDueDate(initialValue.slice(0, 10));
  const [pickerDate, setPickerDate] = useState(selected);
  const [pickerTime, setPickerTime] = useState(() => DATETIME_INPUT_PATTERN.exec(initialValue)?.[2] ?? "00:00:00");

  useEffect(() => {
    setDraft(initialValue);
    setInvalid(false);
  }, [initialValue]);

  const commit = (text = draft) => {
    if (text === initialValue) {
      setInvalid(false);
      return true;
    }
    const value = parseDatetimeInput(text);
    if (!value) {
      setInvalid(true);
      return false;
    }
    setInvalid(false);
    return onEdit({ type: "upsert", key: property.key, value: initialFieldValue("datetime", value) });
  };
  const acceptance = useValueAcceptance(commit, onAccepted);
  const pickerValue = pickerDate ? `${toDateInputValue(pickerDate)}T${pickerTime}` : "";
  const pickerValueIsValid = TIME_INPUT_PATTERN.test(pickerTime) && Boolean(parseDatetimeInput(pickerValue));

  const setPickerOpen = (nextOpen: boolean) => {
    if (nextOpen) {
      const parts = DATETIME_INPUT_PATTERN.exec(draft) ?? DATETIME_INPUT_PATTERN.exec(initialValue);
      setPickerDate(parseDueDate(parts?.[1]));
      setPickerTime(parts?.[2] ?? "00:00:00");
    }
    setOpen(nextOpen);
  };

  const control = (
    <InputGroup className="ui-field date-time-field max-w-52">
      <InputGroupInput
        ref={inputRef}
        data-note-details-primary
        type="text"
        inputMode="numeric"
        aria-label={`Edit ${property.key} value`}
        aria-invalid={invalid || undefined}
        aria-describedby={invalid ? errorId : undefined}
        autoComplete="off"
        placeholder="YYYY-MM-DDTHH:mm:ss"
        spellCheck={false}
        value={draft}
        onBlur={(event) => acceptance.commit(event.currentTarget.value)}
        onChange={(event) => {
          setDraft(event.currentTarget.value);
          setInvalid(false);
        }}
        onKeyDown={(event) => {
          if (event.nativeEvent.isComposing) return;
          if (event.key === "Enter") {
            event.preventDefault();
            acceptance.accept(event.currentTarget);
          } else if (event.key === "Escape") {
            event.preventDefault();
            event.stopPropagation();
            setInvalid(false);
            acceptance.cancel(event.currentTarget, initialValue, setDraft);
          } else if (
            event.key === "ArrowRight" &&
            !hasModifier(event) &&
            event.currentTarget.selectionStart === event.currentTarget.value.length &&
            event.currentTarget.selectionEnd === event.currentTarget.value.length
          ) {
            event.preventDefault();
            calendarTriggerRef.current?.focus();
          }
        }}
      />
      <InputGroupAddon align="inline-end">
        <Popover open={open} onOpenChange={setPickerOpen}>
          <PopoverTrigger asChild>
            <InputGroupButton
              ref={calendarTriggerRef}
              size="icon-xs"
              aria-label={`Open ${property.key} calendar`}
              onKeyDown={(event) => {
                if (event.key !== "ArrowLeft" || hasModifier(event)) return;
                event.preventDefault();
                const input = inputRef.current;
                input?.focus();
                input?.setSelectionRange(input.value.length, input.value.length);
              }}
            >
              <IconCalendar day={selected?.getDate() ?? null} className="size-4" />
            </InputGroupButton>
          </PopoverTrigger>
          <PopoverContent size="sm" padding="none" align="start">
            <Calendar
              autoFocus
              classNames={{ root: "w-full" }}
              required
              mode="single"
              selected={pickerDate}
              defaultMonth={pickerDate}
              onSelect={setPickerDate}
            />
            <div className="note-details-time-controls">
              <label className="note-details-time-label">
                <span>Time</span>
                <Input
                  density="compact"
                  type="text"
                  inputMode="numeric"
                  aria-label={`Edit ${property.key} time`}
                  autoComplete="off"
                  maxLength={8}
                  placeholder="HH:mm:ss"
                  spellCheck={false}
                  value={pickerTime}
                  onChange={(event) => setPickerTime(event.currentTarget.value)}
                  onKeyDown={(event) => {
                    if (event.nativeEvent.isComposing || event.key !== "Enter" || !pickerValueIsValid) return;
                    event.preventDefault();
                    setDraft(pickerValue);
                    if (commit(pickerValue)) setOpen(false);
                  }}
                  className="w-[5.75rem] tabular-nums"
                />
              </label>
              <Button
                type="button"
                size="xs"
                disabled={!pickerValueIsValid}
                aria-label="Apply date and time"
                onClick={() => {
                  setDraft(pickerValue);
                  if (commit(pickerValue)) setOpen(false);
                }}
              >
                Apply
              </Button>
            </div>
          </PopoverContent>
        </Popover>
      </InputGroupAddon>
    </InputGroup>
  );

  return (
    <>
      {control}
      {invalid ? (
        <p className="note-details-error" id={errorId} role="alert">
          Enter a valid date and time (YYYY-MM-DDTHH:mm:ss).
        </p>
      ) : null}
    </>
  );
};

const TextValueEditor = ({
  loadSuggestions,
  onAccepted,
  onEdit,
  property,
}: {
  loadSuggestions: (key: string) => Promise<string[]>;
  onAccepted: () => void;
  onEdit: ApplyEdit;
  property: FrontmatterProperty;
}) => {
  const initialValue = property.value.kind === "string" ? property.value.value : "";
  const [draft, setDraft] = useState(initialValue);
  const inputRef = useRef<HTMLInputElement>(null);
  const predefined = predefinedField(property.key);
  const allowedValues = predefined?.allowedTextValues;
  const normalizeSuggestion = predefined?.normalizeTextValue ?? ((value: string) => value);

  const commitValue = (value: string) => {
    if (property.value.kind !== "string") return false;
    const normalized = normalizeSuggestion(value);
    if (allowedValues && !allowedValues.includes(normalized)) return false;
    return predefined?.removeWhenTextValue?.(normalized)
      ? onEdit({ type: "remove", key: property.key })
      : onEdit({ type: "upsert", key: property.key, value: normalized });
  };

  const commit = (value = draft) => {
    if (value === initialValue) return true;
    if (property.value.kind === "string") return commitValue(value);
    setDraft(initialValue);
    return false;
  };
  const acceptance = useValueAcceptance(commit, onAccepted);

  const finish = (value: string) => {
    setDraft(value);
    if (inputRef.current) acceptance.accept(inputRef.current, value);
  };

  const suggestions = useSuggestions<string>({
    query: draft,
    autoHighlight: Boolean(allowedValues),
    loadOptions: async () =>
      (allowedValues ?? (await loadSuggestions(property.key))).map((value) => ({ id: value, label: value, value })),
    filterOptions: allowedValues
      ? (options) => options
      : (options, query) => suggestionPolicy(options, query, normalizeSuggestion),
    onSelect: ({ value }) => finish(value),
    onCommitQuery: finish,
  });

  useEffect(() => setDraft(initialValue), [initialValue]);

  const input = (
    <Input
      density="compact"
      appearance="embedded"
      ref={inputRef}
      {...suggestions.inputProps}
      data-note-details-primary
      type="text"
      className="note-details-input"
      aria-label={`Edit ${property.key} value`}
      readOnly={Boolean(allowedValues)}
      placeholder={allowedValues ? "Choose…" : "Empty"}
      value={draft}
      onBlur={(event) => {
        suggestions.closeSuggestions();
        acceptance.commit(event.currentTarget.value);
      }}
      onChange={(event) => {
        const value = event.currentTarget.value;
        setDraft(value);
        if (value.trim()) suggestions.refreshSuggestions(value);
        else suggestions.closeSuggestions();
      }}
      onFocus={!allowedValues ? suggestions.openSuggestions : undefined}
      onClick={
        allowedValues ? (suggestions.expanded ? suggestions.closeSuggestions : suggestions.openSuggestions) : undefined
      }
      onKeyDown={(event) => {
        if (event.nativeEvent.isComposing) return;
        if (event.key === "Escape" && !suggestions.expanded) {
          event.preventDefault();
          event.stopPropagation();
          acceptance.cancel(event.currentTarget, initialValue, setDraft);
          return;
        }
        if (allowedValues && (event.key === " " || (event.key === "Enter" && !suggestions.expanded))) {
          event.preventDefault();
          suggestions.openSuggestions();
          return;
        }
        suggestions.onInputKeyDown(event);
      }}
    />
  );

  return (
    <Popover open={suggestions.expanded} onOpenChange={suggestions.onOpenChange}>
      <PopoverAnchor asChild>
        <span className={allowedValues ? "note-details-choice" : "note-details-text"}>
          {input}
          {allowedValues ? <IconChevron aria-hidden="true" /> : null}
        </span>
      </PopoverAnchor>
      <SuggestionList {...suggestions.listProps} />
    </Popover>
  );
};

// Public editor selection -----------------------------------------------------

/**
 * Selects an editor directly from the property's parsed value type.
 */
export const ValueEditor = ({
  loadSuggestions,
  onAccepted,
  onEdit,
  property,
}: {
  loadSuggestions: (key: string) => Promise<string[]>;
  onAccepted: () => void;
  onEdit: ApplyEdit;
  property: FrontmatterProperty;
}) => {
  if (property.value.kind === "list") {
    const items = property.value.value.map(frontmatterValueToText);
    return <ListValueEditor property={property} items={items} loadSuggestions={loadSuggestions} onEdit={onEdit} />;
  }

  if (property.value.kind === "string") {
    return (
      <TextValueEditor property={property} loadSuggestions={loadSuggestions} onAccepted={onAccepted} onEdit={onEdit} />
    );
  }
  if (property.value.kind === "date") {
    return property.value.dateOnly ? (
      <DateValueEditor property={property} onAccepted={onAccepted} onEdit={onEdit} />
    ) : (
      <DatetimeValueEditor property={property} onAccepted={onAccepted} onEdit={onEdit} />
    );
  }
  if (property.value.kind === "number") {
    return <NumberValueEditor property={property} onAccepted={onAccepted} onEdit={onEdit} />;
  }
  if (property.value.kind === "boolean") {
    return <BooleanValueEditor property={property} onAccepted={onAccepted} onEdit={onEdit} />;
  }
  return null;
};
