import { IconCalendar } from "../icons/IconCalendar";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { assistDateInput, dateInputToStorage, formatDueDate, parseDueDate, toDateInputValue } from "../date";
import { Calendar } from "./calendar";
import { InputGroup, InputGroupAddon, InputGroupButton, InputGroupInput } from "./input-group";
import { Popover, PopoverContent, PopoverTrigger } from "./popover";

export interface DateInputProps {
  value: string;
  onChange: (value: string) => void;
  label: string;
  disabled?: boolean;
  required?: boolean;
  onOpenChange?: (open: boolean) => void;
  pickerLabel?: string;
  showPicker?: boolean;
  "aria-describedby"?: string;
}

export function DateInput({
  value,
  onChange,
  label,
  disabled = false,
  required = false,
  onOpenChange,
  pickerLabel = `Choose ${label.toLowerCase()}`,
  showPicker = true,
  "aria-describedby": describedBy,
}: DateInputProps) {
  const [open, setOpen] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);
  const caret = useRef<number | null>(null);
  const openChange = useRef(onOpenChange);
  openChange.current = onOpenChange;
  const parsedDate = parseDueDate(value);
  const pickerOpen = open && !disabled && showPicker;

  useLayoutEffect(() => {
    if (caret.current === null) return;
    inputRef.current?.setSelectionRange(caret.current, caret.current);
    caret.current = null;
  });
  useEffect(() => {
    openChange.current?.(pickerOpen);
    return () => openChange.current?.(false);
  }, [pickerOpen]);
  useEffect(() => {
    if (disabled || !showPicker) setOpen(false);
  }, [disabled, showPicker]);

  return (
    <InputGroup className="ui-field date-time-field" data-disabled={disabled || undefined}>
      <InputGroupInput
        type="text"
        inputMode="numeric"
        ref={inputRef}
        aria-label={label}
        autoComplete="off"
        placeholder="DD-MM-YYYY"
        spellCheck={false}
        value={formatDueDate(value)}
        disabled={disabled}
        required={required}
        aria-invalid={(required || value !== "") && !parsedDate}
        aria-describedby={describedBy}
        onChange={(event) => {
          const input = event.currentTarget;
          const native = event.nativeEvent as InputEvent;
          if (native.isComposing) return;
          const next = assistDateInput(
            input.value,
            input.selectionStart ?? input.value.length,
            native.inputType?.startsWith("delete"),
          );
          caret.current = next.caret;
          input.value = next.value;
          input.setSelectionRange(next.caret, next.caret);
          onChange(dateInputToStorage(next.value));
        }}
      />
      {showPicker && (
        <InputGroupAddon align="inline-end">
          <Popover open={pickerOpen} onOpenChange={(next) => setOpen(next && !disabled)}>
            <PopoverTrigger asChild>
              <InputGroupButton size="icon-xs" aria-label={pickerLabel} disabled={disabled}>
                <IconCalendar day={parsedDate?.getDate() ?? null} className="size-4" />
              </InputGroupButton>
            </PopoverTrigger>
            <PopoverContent
              size="sm"
              padding="none"
              align="start"
              collisionPadding={8}
              aria-label={pickerLabel}
              onEscapeKeyDown={(event) => event.stopPropagation()}
              onKeyDown={(event) => event.stopPropagation()}
              onClick={(event) => event.stopPropagation()}
            >
              <Calendar
                autoFocus
                classNames={{ root: "w-full" }}
                mode="single"
                required={required}
                disabled={disabled}
                selected={parsedDate}
                defaultMonth={parsedDate}
                onSelect={(date) => {
                  onChange(date ? toDateInputValue(date) : "");
                  setOpen(false);
                }}
              />
            </PopoverContent>
          </Popover>
        </InputGroupAddon>
      )}
    </InputGroup>
  );
}
