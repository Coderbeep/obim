import { IconMinus, IconPlus } from "@pierre/icons";
import {
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
  type RefObject,
} from "react";
import { IconClock } from "../icons/IconClock";
import { assistTimeInput, isTimeValue } from "../time";
import { Button } from "./button";
import { Input } from "./input";
import { InputGroup, InputGroupAddon, InputGroupButton, InputGroupInput } from "./input-group";
import { Popover, PopoverAnchor, PopoverContent, PopoverTrigger } from "./popover";

export interface TimeInputProps {
  value: string;
  onChange: (value: string) => void;
  label: string;
  disabled?: boolean;
  required?: boolean;
  onOpenChange?: (open: boolean) => void;
  pickerContainerRef?: RefObject<HTMLElement | null>;
  "aria-describedby"?: string;
}

const pickerWidth = 240;
const pickerGap = 8;
const collisionPadding = 8;
const limits = { hours: 23, minutes: 59 };
const validPart = (value: string, max: number) => /^\d{1,2}$/u.test(value) && Number(value) <= max;
type TimeParts = { hours: string; minutes: string };
const partsFor = (value: string): TimeParts =>
  isTimeValue(value) ? { hours: value.slice(0, 2), minutes: value.slice(3) } : { hours: "", minutes: "" };

export function TimeInput({
  value,
  onChange,
  label,
  disabled = false,
  required = false,
  onOpenChange,
  pickerContainerRef,
  "aria-describedby": describedBy,
}: TimeInputProps) {
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState(() => partsFor(value));
  const [pickerSide, setPickerSide] = useState<"bottom" | "left" | "right">("bottom");
  const fieldRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const hourInput = useRef<HTMLInputElement>(null);
  const segmentId = useId();
  const caret = useRef<number | null>(null);
  const openChange = useRef(onOpenChange);
  openChange.current = onOpenChange;
  const pickerOpen = open && !disabled;
  const pickerAnchor = useMemo(
    () => ({
      current: {
        get contextElement() {
          return fieldRef.current ?? undefined;
        },
        getBoundingClientRect() {
          const field = fieldRef.current?.getBoundingClientRect() ?? new DOMRect();
          const container = pickerContainerRef?.current?.getBoundingClientRect();
          if (!container) return field;
          // Clear the editor horizontally while lining up with the active time row.
          return pickerSide === "bottom" ? container : new DOMRect(container.x, field.y, container.width, field.height);
        },
      },
    }),
    [pickerContainerRef, pickerSide],
  );
  const validHours = validPart(draft.hours, limits.hours);
  const validMinutes = validPart(draft.minutes, limits.minutes);
  const pickedTime =
    validHours && validMinutes ? `${draft.hours.padStart(2, "0")}:${draft.minutes.padStart(2, "0")}` : "";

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
    if (disabled) setOpen(false);
  }, [disabled]);
  useLayoutEffect(() => {
    const container = pickerContainerRef?.current;
    if (!pickerOpen || !container) return;
    const placePicker = () => {
      const { left, right } = container.getBoundingClientRect();
      const rightSpace = window.innerWidth - right;
      const spaceNeeded = pickerWidth + pickerGap + collisionPadding;
      if (Math.max(left, rightSpace) < spaceNeeded) setPickerSide("bottom");
      else setPickerSide(left > rightSpace ? "left" : "right");
    };
    placePicker();
    let frame = 0;
    const onResize = () => {
      window.cancelAnimationFrame(frame);
      frame = window.requestAnimationFrame(placePicker);
    };
    window.addEventListener("resize", onResize);
    return () => {
      window.removeEventListener("resize", onResize);
      window.cancelAnimationFrame(frame);
    };
  }, [pickerContainerRef, pickerOpen]);

  const apply = () => {
    if (disabled || !isTimeValue(pickedTime)) return;
    onChange(pickedTime);
    setOpen(false);
  };
  const setPart = (part: keyof TimeParts, value: string) => setDraft((current) => ({ ...current, [part]: value }));
  const step = (part: keyof TimeParts, direction: -1 | 1) => {
    const value = validPart(draft[part], limits[part]) ? Number(draft[part]) : 0;
    const increment = part === "minutes" ? 5 : 1;
    let next = value + direction * increment;
    if (part === "minutes") {
      if (next >= limits.minutes) next = 0;
      else if (next < 0) next = limits.minutes + 1 - increment;
    } else {
      next = Math.max(0, Math.min(limits.hours, next));
    }
    setPart(part, String(next).padStart(2, "0"));
  };
  const navigate = (event: KeyboardEvent<HTMLInputElement>, part: keyof TimeParts) => {
    if (event.nativeEvent.isComposing) return;
    if (["ArrowUp", "ArrowDown", "Home", "End"].includes(event.key)) {
      event.preventDefault();
      if (event.key === "Home" || event.key === "End")
        setPart(part, event.key === "Home" ? "00" : String(limits[part]));
      else step(part, event.key === "ArrowUp" ? 1 : -1);
    } else if (event.key === "Enter" && !event.metaKey && !event.ctrlKey && !event.altKey) {
      event.preventDefault();
      apply();
    }
  };
  const segment = (part: keyof TimeParts) => {
    const valid = validPart(draft[part], limits[part]);
    return (
      <div className="grid min-w-0 gap-1 text-center text-ui-meta text-muted-foreground">
        <label htmlFor={`${segmentId}-${part}`}>{part === "hours" ? "Hours" : "Minutes"}</label>
        <span className="ui-field inline-flex h-7 min-w-0 items-center overflow-hidden rounded-[var(--radius-control)] border border-[var(--border-default)] bg-[var(--surface-2)] text-foreground">
          <Button
            type="button"
            variant="ghost"
            size="icon-sm"
            tabIndex={-1}
            aria-label={`Decrease ${part}`}
            disabled={disabled || (part === "hours" && valid && Number(draft[part]) === 0)}
            className="h-full w-6 shrink-0 rounded-none p-0"
            onClick={() => step(part, -1)}
          >
            <IconMinus className="size-3" />
          </Button>
          <Input
            id={`${segmentId}-${part}`}
            ref={part === "hours" ? hourInput : undefined}
            appearance="embedded"
            type="text"
            inputMode="numeric"
            autoComplete="off"
            role="spinbutton"
            aria-label={part === "hours" ? "Hours" : "Minutes"}
            aria-valuemin={0}
            aria-valuemax={limits[part]}
            aria-valuenow={valid ? Number(draft[part]) : undefined}
            aria-invalid={!valid}
            disabled={disabled}
            value={draft[part]}
            placeholder="--"
            className="h-full min-w-0 flex-1 rounded-none bg-transparent p-0 text-center text-base font-semibold tabular-nums"
            onChange={(event) => setPart(part, event.target.value)}
            onFocus={(event) => event.currentTarget.select()}
            onMouseDown={(event) => {
              if (event.button !== 0) return;
              event.preventDefault();
              event.currentTarget.focus({ preventScroll: true });
              event.currentTarget.select();
            }}
            onClick={(event) => {
              event.preventDefault();
              event.currentTarget.select();
            }}
            onBlur={() => {
              if (valid) setPart(part, draft[part].padStart(2, "0"));
            }}
            onKeyDown={(event) => navigate(event, part)}
          />
          <Button
            type="button"
            variant="ghost"
            size="icon-sm"
            tabIndex={-1}
            aria-label={`Increase ${part}`}
            disabled={disabled || (part === "hours" && valid && Number(draft[part]) === limits.hours)}
            className="h-full w-6 shrink-0 rounded-none border-l border-solid border-[var(--border-subtle)] p-0"
            onClick={() => step(part, 1)}
          >
            <IconPlus className="size-3" />
          </Button>
        </span>
      </div>
    );
  };

  return (
    <InputGroup
      ref={fieldRef}
      data-picker-open={pickerOpen}
      className="ui-field date-time-field data-[picker-open=true]:border-ring"
    >
      <InputGroupInput
        ref={inputRef}
        type="text"
        inputMode="numeric"
        autoComplete="off"
        aria-label={label}
        aria-describedby={describedBy}
        aria-invalid={(required || value !== "") && !isTimeValue(value)}
        required={required}
        disabled={disabled}
        placeholder="HH:mm"
        value={value}
        onBlur={(event) => {
          const current = event.currentTarget.value;
          if (/^\d:\d{2}$/u.test(current) && isTimeValue(`0${current}`)) onChange(`0${current}`);
        }}
        onChange={(event) => {
          const input = event.currentTarget;
          const native = event.nativeEvent as InputEvent;
          if (native.isComposing) return;
          const next = assistTimeInput(
            input.value,
            input.selectionStart ?? input.value.length,
            native.inputType?.startsWith("delete"),
          );
          caret.current = next.caret;
          input.value = next.value;
          input.setSelectionRange(next.caret, next.caret);
          onChange(next.value);
        }}
      />
      <InputGroupAddon align="inline-end">
        <Popover
          open={pickerOpen}
          onOpenChange={(next) => {
            if (next && !disabled) setDraft(partsFor(value));
            setOpen(next && !disabled);
          }}
        >
          {pickerContainerRef && <PopoverAnchor virtualRef={pickerAnchor} />}
          <PopoverTrigger asChild>
            <InputGroupButton size="icon-xs" disabled={disabled} aria-label={`Choose ${label.toLowerCase()}`}>
              <IconClock className="size-4" />
            </InputGroupButton>
          </PopoverTrigger>
          <PopoverContent
            size="auto"
            padding="none"
            side={pickerContainerRef ? pickerSide : "bottom"}
            align={pickerContainerRef && pickerSide === "bottom" ? "end" : "start"}
            sideOffset={pickerContainerRef ? pickerGap : undefined}
            collisionPadding={collisionPadding}
            aria-label={`Choose ${label.toLowerCase()}`}
            className="grid gap-2 p-3"
            style={{ width: pickerWidth }}
            onOpenAutoFocus={(event) => {
              event.preventDefault();
              hourInput.current?.focus({ preventScroll: true });
              hourInput.current?.select();
            }}
            onEscapeKeyDown={(event) => event.stopPropagation()}
            onKeyDown={(event) => event.stopPropagation()}
            onClick={(event) => event.stopPropagation()}
          >
            <p className="text-ui-control font-medium">{label}</p>
            <div className="grid grid-cols-2 gap-2">
              {segment("hours")}
              {segment("minutes")}
            </div>
            {((draft.hours !== "" && !validHours) || (draft.minutes !== "" && !validMinutes)) && (
              <p className="text-ui-meta text-destructive">Use hours 00–23 and minutes 00–59.</p>
            )}
            <div className="flex justify-end gap-1 border-t border-[var(--border-subtle)] pt-2">
              <Button type="button" variant="ghost" onClick={() => setOpen(false)}>
                Cancel
              </Button>
              <Button
                type="button"
                aria-label="Apply time"
                disabled={!isTimeValue(pickedTime) || disabled}
                onClick={apply}
              >
                Apply
              </Button>
            </div>
          </PopoverContent>
        </Popover>
      </InputGroupAddon>
    </InputGroup>
  );
}
