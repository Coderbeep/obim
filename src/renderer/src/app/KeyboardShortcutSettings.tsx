import { IconPlus, IconSearch, IconX } from "@pierre/icons";
import { useCallback, useEffect, useRef, useState } from "react";
import { Kbd } from "@renderer/shared/ui/kbd";
import { Button } from "@renderer/shared/ui/button";
import { Input } from "@renderer/shared/ui/input";
import { saveKeyboardShortcuts, useKeyboardShortcuts } from "@renderer/shared/keyboardShortcuts";
import {
  MAX_SHORTCUT_BINDINGS,
  SHORTCUT_COMMANDS,
  shortcutBindings,
  shortcutBindingError,
  shortcutFromEvent,
  shortcutLabel,
  type ShortcutCommandId,
  type ShortcutOverrides,
} from "@shared/keyboard-shortcuts";
import { SettingsGroup } from "./SettingsPrimitives";

type Recording = { id: ShortcutCommandId; index: number | null; adding?: boolean };
const COMMAND_DETAILS: Partial<Record<ShortcutCommandId, string>> = {
  "search-files": "File names and note contents.",
  "close-current-tab": "Unsaved work is preserved.",
  "focus-mode": "Press Escape twice to exit.",
  "zoom-in": "Zoom shortcuts also apply to the focused PDF.",
};
export const KeyboardShortcutSettings = () => {
  const overrides = useKeyboardShortcuts();
  const [query, setQuery] = useState("");
  const [recording, setRecording] = useState<Recording | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const captureRef = useRef<HTMLButtonElement>(null);
  const returnFocusRef = useRef<string | null>(null);
  const isMac = Boolean(window.config?.isMacOS);

  const persist = useCallback(async (next: ShortcutOverrides) => {
    setSaving(true);
    setError(null);
    try {
      await saveKeyboardShortcuts(next);
      setRecording(null);
    } catch {
      setError("Could not save your shortcuts. Your previous bindings are still active. Please try again.");
    } finally {
      setSaving(false);
    }
  }, []);

  useEffect(() => {
    if (!recording) return;
    const { id, index, adding } = recording;
    let committed = false;
    window.config.setShortcutRecording?.(true);
    captureRef.current?.focus();
    const capture = (event: KeyboardEvent) => {
      if (event.key === "Tab") {
        setRecording(null);
        setError(null);
        return;
      }
      event.preventDefault();
      event.stopImmediatePropagation();
      if (event.key === "Escape") {
        returnFocusRef.current = `${id}:${adding ? "add" : (index ?? "unassigned")}`;
        setRecording(null);
        setError(null);
        return;
      }
      if (committed || event.isComposing || event.repeat) return;
      const nextBinding = shortcutFromEvent(event, isMac);
      if (!nextBinding) return;
      const invalid = shortcutBindingError(nextBinding);
      if (invalid) {
        setError(invalid);
        return;
      }
      const owner = SHORTCUT_COMMANDS.find(
        (command) => command.id !== id && shortcutBindings(command.id, overrides).includes(nextBinding),
      );
      if (owner) {
        setError(`Already assigned to “${owner.label}”. Remove that binding first or choose another combination.`);
        return;
      }
      const bindings = [...shortcutBindings(id, overrides)];
      if (bindings.some((value, bindingIndex) => value === nextBinding && bindingIndex !== index)) {
        setError("This command already has that shortcut.");
        return;
      }
      if (index === null) bindings.push(nextBinding);
      else bindings[index] = nextBinding;
      committed = true;
      returnFocusRef.current = `${id}:${adding ? "add" : (index ?? 0)}`;
      setRecording(null);
      void persist({ ...overrides, [id]: bindings });
    };
    const stop = () => {
      setRecording(null);
      setError(null);
    };
    window.addEventListener("keydown", capture, true);
    window.addEventListener("blur", stop);
    return () => {
      window.config.setShortcutRecording?.(false);
      window.removeEventListener("keydown", capture, true);
      window.removeEventListener("blur", stop);
    };
  }, [recording, isMac, overrides, persist]);

  useEffect(() => {
    if (recording || saving || !returnFocusRef.current) return;
    const target = returnFocusRef.current;
    returnFocusRef.current = null;
    const targetButton = document.querySelector<HTMLButtonElement>(`[data-shortcut-edit="${target}"]`);
    if (targetButton?.disabled) {
      targetButton
        .closest(".shortcut-settings-row")
        ?.querySelector<HTMLButtonElement>(".shortcut-settings-edit:not(:disabled)")
        ?.focus();
    } else targetButton?.focus();
  }, [recording, saving, overrides]);

  const filtered = SHORTCUT_COMMANDS.filter((command) =>
    `${command.label} ${command.description} ${command.group} ${shortcutBindings(command.id, overrides)
      .map((binding) => `${binding} ${shortcutLabel(binding, isMac)}`)
      .join(" ")} ${shortcutBindings(command.id, overrides).length ? "" : "unassigned"}`
      .toLowerCase()
      .includes(query.trim().toLowerCase()),
  );
  return (
    <div className="shortcut-settings">
      <div className="shortcut-settings-controls">
        <label className="ui-search-field ui-field shortcut-settings-search">
          <IconSearch size={14} aria-hidden="true" />
          <Input
            density="compact"
            appearance="embedded"
            inset="leadingIcon"
            aria-label="Search shortcuts"
            placeholder="Search shortcuts"
            value={query}
            disabled={!!recording}
            onChange={(event) => setQuery(event.target.value)}
          />
        </label>
        <Button
          variant="ghost"
          size="sm"
          disabled={saving || !!recording || !Object.keys(overrides).length}
          onClick={() => void persist({})}
        >
          Reset all to defaults
        </Button>
      </div>
      {error && !recording ? (
        <p className="shortcut-settings-error" role="alert">
          {error}
        </p>
      ) : null}
      {(["Application", "Workspace", "Editor"] as const).map((group) => {
        const commands = filtered.filter((command) => command.group === group);
        if (!commands.length) return null;
        return (
          <SettingsGroup
            className="shortcut-settings-group"
            key={group}
            title={group}
            headingId={`shortcut-group-${group}`}
            aria-labelledby={`shortcut-group-${group}`}
          >
            <div className="shortcut-settings-list">
              {commands.map((command) => {
                const bindings = shortcutBindings(command.id, overrides);
                const displayBindings: readonly (string | null)[] = [...bindings, null];
                return (
                  <section className="shortcut-settings-row" key={command.id} aria-label={command.label}>
                    <div className="shortcut-settings-identity">
                      <strong>{command.label}</strong>
                      {COMMAND_DETAILS[command.id] ? <p>{COMMAND_DETAILS[command.id]}</p> : null}
                    </div>
                    <div className="shortcut-settings-bindings">
                      {displayBindings.map((binding, index) => {
                        const bindingIndex = binding === null ? null : index;
                        const isRecording = recording?.id === command.id && recording.index === bindingIndex;
                        const collapsed = binding === null && bindings.length > 0 && !isRecording;
                        return (
                          <div
                            className={`shortcut-settings-binding${binding === null && bindings.length ? " shortcut-settings-new-binding" : ""}`}
                            data-recording={isRecording}
                            aria-hidden={collapsed || undefined}
                            inert={collapsed}
                            key={index}
                          >
                            <Button
                              ref={isRecording ? captureRef : undefined}
                              variant="ghost"
                              size="sm"
                              className="shortcut-settings-edit"
                              disabled={saving || (!!recording && !isRecording)}
                              data-shortcut-edit={`${command.id}:${bindingIndex ?? "unassigned"}`}
                              aria-label={
                                isRecording
                                  ? `Record shortcut for ${command.label}`
                                  : binding === null
                                    ? `Edit ${command.label} shortcut`
                                    : `Edit ${command.label} shortcut ${shortcutLabel(binding, isMac)}`
                              }
                              onClick={() => {
                                if (isRecording) return;
                                setError(null);
                                setRecording({ id: command.id, index: bindingIndex });
                              }}
                            >
                              <span className="shortcut-settings-current" aria-hidden={isRecording}>
                                {binding === null ? (
                                  <span className="shortcut-settings-unassigned">Unassigned</span>
                                ) : (
                                  <Kbd>{shortcutLabel(binding, isMac)}</Kbd>
                                )}
                              </span>
                              <span className="shortcut-settings-prompt" aria-hidden={!isRecording}>
                                Press shortcut
                              </span>
                            </Button>
                            {binding !== null ? (
                              <Button
                                variant="ghost"
                                size="icon-sm"
                                className="shortcut-settings-remove"
                                disabled={saving || !!recording}
                                aria-hidden={isRecording}
                                tabIndex={isRecording ? -1 : 0}
                                aria-label={`Remove ${command.label} shortcut ${shortcutLabel(binding, isMac)}`}
                                onClick={() => {
                                  const remaining = bindings.filter((_, i) => i !== index);
                                  const focusIndex = remaining.length
                                    ? Math.min(index, remaining.length - 1)
                                    : "unassigned";
                                  returnFocusRef.current = `${command.id}:${focusIndex}`;
                                  void persist({ ...overrides, [command.id]: remaining });
                                }}
                              >
                                <IconX size={12} aria-hidden="true" />
                              </Button>
                            ) : null}
                            <Button
                              size="sm"
                              variant="ghost"
                              className="shortcut-settings-cancel"
                              disabled={!isRecording}
                              aria-hidden={!isRecording}
                              tabIndex={isRecording ? 0 : -1}
                              onClick={() => {
                                returnFocusRef.current = `${command.id}:${recording?.adding ? "add" : (bindingIndex ?? "unassigned")}`;
                                setRecording(null);
                                setError(null);
                              }}
                            >
                              Cancel
                            </Button>
                          </div>
                        );
                      })}
                      {recording?.id === command.id && error ? (
                        <span className="shortcut-settings-error" role="alert">
                          {error}
                        </span>
                      ) : null}
                    </div>
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon-sm"
                      className="shortcut-settings-add"
                      aria-label={`Add shortcut for ${command.label}`}
                      title={
                        bindings.length >= MAX_SHORTCUT_BINDINGS
                          ? `Up to ${MAX_SHORTCUT_BINDINGS} shortcuts per command`
                          : "Add shortcut"
                      }
                      data-shortcut-edit={`${command.id}:add`}
                      disabled={saving || !!recording || bindings.length >= MAX_SHORTCUT_BINDINGS}
                      onClick={() => {
                        setError(null);
                        setRecording({ id: command.id, index: null, adding: true });
                      }}
                    >
                      <IconPlus size={16} aria-hidden="true" />
                    </Button>
                  </section>
                );
              })}
            </div>
          </SettingsGroup>
        );
      })}
      {!filtered.length ? <p className="shortcut-settings-empty">No shortcuts match “{query}”.</p> : null}
    </div>
  );
};
