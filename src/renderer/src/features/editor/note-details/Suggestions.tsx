/**
 * Feature-local async combobox controller and popup.
 *
 * Focus remains in the input; keyboard navigation uses
 * `aria-activedescendant`. Field-specific filtering stays with each caller.
 */
import { useEffect, useId, useRef, useState, type KeyboardEvent } from "react";

import type { IconComponent } from "@renderer/shared/icons/types";
import { PopoverContent } from "@renderer/shared/ui/popover";
import { MenuOption } from "@renderer/shared/ui/MenuOption";
import { hasModifier } from "./keyboardNavigation";

export type SuggestionOption<Value = string> = {
  id: string;
  icon?: IconComponent;
  label: string;
  value: Value;
};

type SuggestionRow<Value> = { domId: string; option: SuggestionOption<Value> };

type SuggestionInputProps = {
  role: "combobox";
  "aria-autocomplete": "list";
  "aria-controls": string;
  "aria-expanded": boolean;
  "aria-activedescendant": string | undefined;
};

type UseSuggestionsOptions<Value> = {
  query: string;
  autoHighlight?: boolean;
  loadOptions: () => Promise<readonly SuggestionOption<Value>[]>;
  filterOptions?: (options: readonly SuggestionOption<Value>[], query: string) => readonly SuggestionOption<Value>[];
  onSelect: (option: SuggestionOption<Value>) => void;
  onCommitQuery: (query: string) => void;
};

type RequestState<Value> = {
  status: "idle" | "loading" | "loaded";
  options: readonly SuggestionOption<Value>[];
};

const defaultFilter = <Value,>(options: readonly SuggestionOption<Value>[], query: string) => {
  const normalizedQuery = query.trim().toLocaleLowerCase();
  return normalizedQuery ? options.filter(({ label }) => label.toLocaleLowerCase().includes(normalizedQuery)) : options;
};

export const useSuggestions = <Value,>({
  query,
  autoHighlight = true,
  loadOptions,
  filterOptions = defaultFilter,
  onSelect,
  onCommitQuery,
}: UseSuggestionsOptions<Value>) => {
  const listboxId = `${useId()}-note-details-suggestions`;
  const requestSequence = useRef(0);
  const openRef = useRef(false);
  const dismissedRef = useRef(false);
  const loadOptionsRef = useRef(loadOptions);
  const requestRef = useRef<RequestState<Value>>({ status: "idle", options: [] });

  useEffect(() => {
    loadOptionsRef.current = loadOptions;
  }, [loadOptions]);

  const [open, setOpen] = useState(false);
  const [requestVersion, setRequestVersion] = useState(0);
  const [request, setRequest] = useState<RequestState<Value>>({ status: "idle", options: [] });
  const [activeId, setActiveId] = useState<string | null>(null);

  const openSuggestions = () => {
    dismissedRef.current = false;
    if (openRef.current) return;
    openRef.current = true;
    setOpen(true);
    requestRef.current = { status: "idle", options: [] };
    setRequest(requestRef.current);
    setRequestVersion((version) => version + 1);
  };

  const refreshSuggestions = (nextQuery: string) => {
    if (!autoHighlight) setActiveId(null);
    if (dismissedRef.current || openRef.current) return;
    const currentRequest = requestRef.current;
    if (currentRequest.status === "loaded" && filterOptions(currentRequest.options, nextQuery).length === 0) return;
    openRef.current = true;
    setOpen(true);
    if (currentRequest.status === "loaded") return;
    requestRef.current = { status: "idle", options: [] };
    setRequest(requestRef.current);
    setRequestVersion((version) => version + 1);
  };

  const closeSuggestions = () => {
    openRef.current = false;
    setOpen(false);
    setActiveId(null);
  };

  const dismissSuggestions = () => {
    dismissedRef.current = true;
    closeSuggestions();
  };

  const loadedOptions = request.status === "loaded" ? request.options : null;
  const options = loadedOptions ? filterOptions(loadedOptions, query) : [];
  const rows: readonly SuggestionRow<Value>[] = options.map((option) => ({
    domId: `${listboxId}-option-${encodeURIComponent(option.id)}`,
    option,
  }));
  const activeRow =
    rows.find((row) => row.domId === activeId) ??
    (autoHighlight ? (rows.find(({ option }) => option.label === query) ?? rows[0]) : undefined);
  const loading = open && request.status !== "loaded";
  const expanded = open && (loading || rows.length > 0);

  useEffect(() => {
    const sequence = ++requestSequence.current;
    if (!open) return;
    requestRef.current = { status: "loading", options: [] };
    setRequest(requestRef.current);
    void loadOptionsRef.current().then(
      (nextOptions) => {
        if (sequence === requestSequence.current) {
          requestRef.current = { status: "loaded", options: nextOptions };
          setRequest(requestRef.current);
        }
      },
      () => {
        if (sequence === requestSequence.current) {
          requestRef.current = { status: "loaded", options: [] };
          setRequest(requestRef.current);
        }
      },
    );
  }, [open, requestVersion]);

  const chooseRow = (row: SuggestionRow<Value>) => {
    closeSuggestions();
    onSelect(row.option);
  };

  const moveActive = (key: "ArrowDown" | "ArrowUp" | "Home" | "End") => {
    if (!rows.length) return;
    if (key === "Home" || key === "End") {
      setActiveId(rows[key === "Home" ? 0 : rows.length - 1]!.domId);
      return;
    }
    const currentIndex = activeRow ? rows.indexOf(activeRow) : key === "ArrowDown" ? -1 : 0;
    const direction = key === "ArrowDown" ? 1 : -1;
    setActiveId(rows[(currentIndex + direction + rows.length) % rows.length]!.domId);
  };

  const onInputKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.nativeEvent.isComposing) return false;
    if (
      event.key === "ArrowDown" ||
      event.key === "ArrowUp" ||
      ((event.key === "Home" || event.key === "End") && expanded && activeRow)
    ) {
      if (hasModifier(event)) return false;
      event.preventDefault();
      if (expanded) moveActive(event.key);
      else openSuggestions();
      return true;
    }

    if (event.key === "Enter") {
      if (loading && autoHighlight) {
        event.preventDefault();
        return true;
      }
      if (activeRow && expanded) {
        event.preventDefault();
        chooseRow(activeRow);
        return true;
      }
      event.preventDefault();
      closeSuggestions();
      onCommitQuery(query);
      return true;
    }

    if (event.key !== "Escape") return false;
    event.preventDefault();
    event.stopPropagation();
    dismissSuggestions();
    return true;
  };

  const inputProps: SuggestionInputProps = {
    role: "combobox",
    "aria-autocomplete": "list",
    "aria-controls": listboxId,
    "aria-expanded": expanded,
    "aria-activedescendant": expanded ? activeRow?.domId : undefined,
  };

  return {
    closeSuggestions,
    expanded,
    inputProps,
    listProps: {
      activeId: activeRow?.domId ?? null,
      id: listboxId,
      loading,
      onActiveChange: setActiveId,
      onChoose: chooseRow,
      rows,
    },
    onInputKeyDown,
    onOpenChange: (nextOpen: boolean) => (nextOpen ? openSuggestions() : closeSuggestions()),
    openSuggestions,
    refreshSuggestions,
  };
};

type SuggestionListProps<Value> = {
  activeId: string | null;
  id: string;
  loading: boolean;
  onActiveChange: (id: string) => void;
  onChoose: (row: SuggestionRow<Value>) => void;
  rows: readonly SuggestionRow<Value>[];
};

export const SuggestionList = <Value,>({
  activeId,
  id,
  loading,
  onActiveChange,
  onChoose,
  rows,
}: SuggestionListProps<Value>) => {
  const listRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const activeOption = activeId ? document.getElementById(activeId) : null;
    if (activeOption && listRef.current?.contains(activeOption)) {
      activeOption.scrollIntoView?.({ block: "nearest" });
    }
  }, [activeId]);

  if (!loading && !rows.length) return null;

  return (
    <PopoverContent
      ref={listRef}
      id={id}
      role="listbox"
      align="start"
      size="auto"
      padding="none"
      className="note-details-suggestions"
      // Radix listens on document capture. Let the input consume the first Escape.
      onEscapeKeyDown={(event) => event.preventDefault()}
      onOpenAutoFocus={(event) => event.preventDefault()}
      onCloseAutoFocus={(event) => event.preventDefault()}
    >
      {loading ? (
        <div role="option" aria-disabled="true" className="note-details-suggestions-loading">
          Loading suggestions…
        </div>
      ) : (
        rows.map((row) => {
          const active = activeId === row.domId;
          const Icon = row.option.icon;
          return (
            <MenuOption
              density="compact"
              key={row.option.id}
              id={row.domId}
              type="button"
              role="option"
              tabIndex={-1}
              aria-selected={active}
              data-active={active || undefined}
              className="note-details-suggestion"
              onMouseDown={(event) => event.preventDefault()}
              onMouseMove={() => onActiveChange(row.domId)}
              onClick={() => onChoose(row)}
            >
              {Icon ? <Icon className="note-details-suggestion-icon" aria-hidden="true" /> : null}
              <span className="note-details-suggestion-label" title={row.option.label}>
                {row.option.label}
              </span>
            </MenuOption>
          );
        })
      )}
    </PopoverContent>
  );
};
