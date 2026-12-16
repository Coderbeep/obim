import { IconCalendar } from "@pierre/icons";
import { useAtom, useAtomValue } from "jotai";
import { useCallback, useEffect, useId, useRef, useState } from "react";
import { getAppleCalendarPreferences, updateConfig } from "@renderer/config";
import {
  calendarAccess,
  calendarCatalog,
  clearAppleCalendarEventCache,
  clearAppleCalendarSnapshots,
} from "@renderer/features/daily-notes/useAppleCalendarEvents";
import type { AppleCalendarCalendar, AppleCalendarPermission } from "@shared/apple-calendar";
import type { AppleCalendarPreferences } from "@shared/config";
import { Button } from "@renderer/shared/ui/button";
import { Switch } from "@renderer/shared/ui/switch";
import { appleCalendarEnabledAtom, appleCalendarPreferencesAtom } from "@renderer/store/calendarStore";
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@renderer/shared/ui/dropdown-menu";
import { SettingsDropdownButton } from "./SettingsDropdownButton";
import { SettingsRow } from "./SettingsPrimitives";

const accessLabels: Record<AppleCalendarPermission, string> = {
  authorized: "Connected",
  denied: "Access denied in macOS",
  restricted: "Access restricted by macOS",
  unsupported: "Unavailable on this Mac",
  notDetermined: "Calendar access needed",
  writeOnly: "Full Calendar access needed",
};

export const AppleCalendarSettings = () => {
  const enabled = useAtomValue(appleCalendarEnabledAtom);
  const [prefs, setPrefs] = useAtom(appleCalendarPreferencesAtom);
  const [catalog, setCatalog] = useState<AppleCalendarCalendar[]>();
  const [systemDefault, setSystemDefault] = useState<string>();
  const [saving, setSaving] = useState(false);
  const savingRef = useRef(false);
  const [saveError, setSaveError] = useState(false);
  const headingId = useId();
  const descriptionId = useId();
  const [permission, setPermission] = useState<AppleCalendarPermission>();
  const [error, setError] = useState("");
  const [checking, setChecking] = useState(false);
  const sequence = useRef(0);
  const connecting = useRef(false);
  const check = useCallback(async (type: "status" | "connect" | "open-settings") => {
    // Focus can arrive on the initiating click or while macOS dismisses its prompt.
    // A passive refresh must neither disable Connect nor supersede its result.
    if (connecting.current) return;
    const id = ++sequence.current;
    connecting.current = type === "connect";
    setChecking(type !== "status");
    setError("");
    let status: AppleCalendarPermission | undefined;
    try {
      status = await calendarAccess(type);
      if (id !== sequence.current) return;
      setPermission(status);
      if (status === "authorized") {
        const result = await calendarCatalog();
        if (id !== sequence.current) return;
        status = result.status;
        setCatalog(result.calendars);
        setSystemDefault(result.defaultCalendarId);
      }
      if (id === sequence.current) {
        setPermission(status);
        if (status !== "authorized") {
          setCatalog(undefined);
          clearAppleCalendarSnapshots(status);
        }
      }
    } catch (cause) {
      if (id === sequence.current) {
        // Keep Connect available when the request failed before a new status arrived.
        if (type !== "connect" || status) setPermission(status);
        setCatalog(undefined);
        setError(cause instanceof Error ? cause.message : "Could not check Apple Calendar access.");
      }
    } finally {
      if (id === sequence.current) {
        connecting.current = false;
        setChecking(false);
      }
    }
  }, []);
  useEffect(() => {
    if (!enabled) {
      setPermission(undefined);
      setCatalog(undefined);
      setChecking(false);
      setError("");
      return;
    }
    const refresh = () => void check("status");
    refresh();
    window.addEventListener("focus", refresh);
    return () => {
      sequence.current++;
      connecting.current = false;
      window.removeEventListener("focus", refresh);
    };
  }, [enabled, check]);

  const save = async (next: boolean | AppleCalendarPreferences) => {
    if (enabled === undefined || savingRef.current) return;
    savingRef.current = true;
    setSaving(true);
    setSaveError(false);
    try {
      if (typeof next === "boolean") {
        await updateConfig("appleCalendarEnabled", next);
        if (!next) clearAppleCalendarEventCache();
      } else await updateConfig("appleCalendarPreferences", next);
    } catch {
      setSaveError(true);
    } finally {
      savingRef.current = false;
      setSaving(false);
    }
  };
  const visibleIds = prefs?.visibleCalendarIds;
  const visible = catalog?.filter((c) => !visibleIds || visibleIds.includes(c.id)) ?? [];
  const selectedNames = visibleIds && visible.length > 1 ? visible.map((c) => c.title).join(", ") : "";
  const destinations = visible.filter((calendar) => !calendar.readOnly);
  const preferred = catalog?.find((c) => c.id === (prefs?.defaultCalendarId ?? systemDefault));
  const canConnect = permission === "notDetermined" || permission === "writeOnly";
  const needsPrivacySettings = permission === "denied" || permission === "restricted";
  const visibleLabel = !visibleIds
    ? "All calendars"
    : visible.length === 1
      ? visible[0].title
      : visible.length
        ? `${visible.length} selected`
        : "None selected";
  const status =
    enabled === false
      ? "Paused in Obim"
      : permission
        ? accessLabels[permission]
        : error
          ? "Access unknown"
          : "Checking access…";
  const destinationHint = !preferred
    ? "Choose a visible writable calendar when creating an event."
    : visibleIds && !visibleIds.includes(preferred.id)
      ? `${preferred.title} is hidden. Choose another calendar to save a new event.`
      : preferred.readOnly
        ? `${preferred.title} is view-only. Choose another calendar to save a new event.`
        : prefs?.defaultCalendarId
          ? preferred.sourceTitle
          : `Apple default · ${preferred.title}`;
  const setOption = (patch: Partial<AppleCalendarPreferences>) => prefs && void save({ ...prefs, ...patch });

  return (
    <section className="settings-integration @container" aria-labelledby={headingId}>
      <SettingsRow
        icon={IconCalendar}
        label={<h4 id={headingId}>Apple Calendar</h4>}
        description={
          <span id={descriptionId} role="status">
            {status}
          </span>
        }
      >
        <Switch
          density="compact"
          aria-labelledby={headingId}
          aria-describedby={descriptionId}
          aria-checked={enabled === true}
          disabled={enabled === undefined || saving}
          onClick={() => void save(!enabled)}
        />
      </SettingsRow>
      {enabled && (canConnect || needsPrivacySettings || error) && (
        <div className="settings-integration-note flex-wrap">
          {canConnect && (
            <Button variant="ghost" disabled={checking} onClick={() => void check("connect")}>
              Connect Apple Calendar
            </Button>
          )}
          {needsPrivacySettings && (
            <Button variant="ghost" disabled={checking} onClick={() => void check("open-settings")}>
              Open privacy settings
            </Button>
          )}
          {error && (
            <>
              <span role="alert">{error}</span>
              <Button variant="ghost" onClick={() => void check("status")}>
                Retry
              </Button>
            </>
          )}
        </div>
      )}
      {enabled && prefs && (
        <>
          <fieldset className="apple-calendar-options">
            <legend>Display</legend>
            {permission === "authorized" && catalog && (
              <SettingsRow
                label="Visible calendars"
                description={
                  selectedNames ? (
                    <span className="truncate" title={selectedNames}>
                      {selectedNames}
                    </span>
                  ) : undefined
                }
              >
                <DropdownMenu modal={false}>
                  <DropdownMenuTrigger asChild>
                    <SettingsDropdownButton
                      aria-label="Visible calendars"
                      aria-describedby={`${headingId}-visible`}
                      disabled={saving}
                    >
                      <span id={`${headingId}-visible`}>{visibleLabel}</span>
                    </SettingsDropdownButton>
                  </DropdownMenuTrigger>
                  <DropdownMenuContent align="end" className="settings-dropdown-menu">
                    <DropdownMenuCheckboxItem
                      checked={!visibleIds}
                      disabled={saving}
                      onSelect={(e) => e.preventDefault()}
                      onCheckedChange={(checked) => setOption({ visibleCalendarIds: checked ? null : [] })}
                    >
                      All calendars, including new ones
                    </DropdownMenuCheckboxItem>
                    {catalog.length > 0 && <DropdownMenuSeparator />}
                    {catalog.map((c) => (
                      <DropdownMenuCheckboxItem
                        key={c.id}
                        checked={!visibleIds || visibleIds.includes(c.id)}
                        disabled={saving}
                        onSelect={(e) => e.preventDefault()}
                        onCheckedChange={(checked) => {
                          const ids = visibleIds ?? catalog.map((item) => item.id);
                          setOption({ visibleCalendarIds: checked ? [...ids, c.id] : ids.filter((id) => id !== c.id) });
                        }}
                      >
                        <span
                          aria-hidden="true"
                          className="size-2 shrink-0 rounded-full"
                          style={{ backgroundColor: c.color }}
                        />
                        {c.title} · {c.sourceTitle}
                        {c.readOnly ? " (view only)" : ""}
                      </DropdownMenuCheckboxItem>
                    ))}
                  </DropdownMenuContent>
                </DropdownMenu>
              </SettingsRow>
            )}
            <SettingsRow label="Show event dots in month view" htmlFor={`${headingId}-dots`}>
              <Switch
                id={`${headingId}-dots`}
                density="compact"
                disabled={saving}
                aria-checked={prefs.showMonthDots}
                onClick={() => setOption({ showMonthDots: !prefs.showMonthDots })}
              />
            </SettingsRow>
          </fieldset>
          <fieldset className="apple-calendar-options">
            <legend>Editing</legend>
            <SettingsRow
              label="Allow event editing"
              htmlFor={`${headingId}-editing`}
              description={
                prefs.allowEditing ? "Create, change and delete events from Obim." : "Events open in view-only mode."
              }
            >
              <Switch
                id={`${headingId}-editing`}
                density="compact"
                aria-label="Allow event editing"
                disabled={saving}
                aria-checked={prefs.allowEditing}
                onClick={() => setOption({ allowEditing: !prefs.allowEditing })}
              />
            </SettingsRow>
            {prefs.allowEditing && permission === "authorized" && catalog && (
              <SettingsRow label="Save new events to" description={destinationHint}>
                <DropdownMenu modal={false}>
                  <DropdownMenuTrigger asChild>
                    <SettingsDropdownButton
                      aria-label="Save new events to"
                      aria-describedby={`${headingId}-destination`}
                      disabled={saving}
                    >
                      <span id={`${headingId}-destination`}>
                        {prefs.defaultCalendarId ? (preferred?.title ?? "Unavailable") : "Apple default"}
                      </span>
                    </SettingsDropdownButton>
                  </DropdownMenuTrigger>
                  <DropdownMenuContent align="end" className="settings-dropdown-menu">
                    <DropdownMenuRadioGroup
                      value={prefs.defaultCalendarId ?? ""}
                      onValueChange={(id) => setOption({ defaultCalendarId: id || null })}
                    >
                      <DropdownMenuRadioItem value="">Apple default</DropdownMenuRadioItem>
                      {destinations.map((c) => (
                        <DropdownMenuRadioItem key={c.id} value={c.id}>
                          {c.title} · {c.sourceTitle}
                        </DropdownMenuRadioItem>
                      ))}
                    </DropdownMenuRadioGroup>
                  </DropdownMenuContent>
                </DropdownMenu>
              </SettingsRow>
            )}
          </fieldset>
        </>
      )}
      {enabled && prefs === null && (
        <div role="alert" className="settings-message settings-message-error">
          Calendar preferences could not be loaded.{" "}
          <Button
            variant="ghost"
            onClick={async () => {
              const next = await getAppleCalendarPreferences();
              setPrefs((current) => (current === null ? next : current));
            }}
          >
            Retry preferences
          </Button>
        </div>
      )}
      {saveError && (
        <p role="alert" className="settings-message settings-message-error">
          Could not save the Apple Calendar setting. Try again.
        </p>
      )}
    </section>
  );
};
