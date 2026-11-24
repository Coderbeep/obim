import { useKeyboardShortcuts } from "@renderer/shared/keyboardShortcuts";
import { SHORTCUT_COMMANDS, shortcutBindings, shortcutLabel } from "@shared/keyboard-shortcuts";
import { IconX } from "@pierre/icons";
import { useAtom } from "jotai";

import { Kbd } from "@renderer/shared/ui/kbd";
import { Card } from "@renderer/shared/ui/card";
import { Button } from "@renderer/shared/ui/button";
import { shortcutHelpOpenAtom } from "@renderer/store/appSessionStore";

export const primaryShortcutLabel = () => (window.config.isMacOS ? "⌘" : "Ctrl");

export const ShortcutHelpCard = () => {
  const [open, setOpen] = useAtom(shortcutHelpOpenAtom);
  const overrides = useKeyboardShortcuts();
  if (!open) return null;

  return (
    <Card className="shortcut-help-card" role="complementary" aria-label="Keyboard shortcuts">
      <div className="shortcut-help-header">
        <div>
          <strong>Keyboard shortcuts</strong>
          <span>Keep working while this reference is open.</span>
        </div>
        <Button
          type="button"
          variant="ghost"
          size="icon-sm"
          aria-label="Close keyboard shortcuts"
          title="Close"
          onClick={() => setOpen(false)}
        >
          <IconX size={14} aria-hidden="true" />
        </Button>
      </div>
      <div className="shortcut-help-grid">
        {SHORTCUT_COMMANDS.map((command) => (
          <div className="shortcut-help-row" key={command.id}>
            <span>{command.label}</span>
            <Kbd>
              {shortcutBindings(command.id, overrides)
                .map((binding) => shortcutLabel(binding, Boolean(window.config?.isMacOS)))
                .join(" · ") || "Unassigned"}
            </Kbd>
          </div>
        ))}
      </div>
      <div className="shortcut-help-footer">
        <span>Toggle this card</span>
        <Kbd>
          {shortcutBindings("shortcut-help", overrides)
            .map((binding) => shortcutLabel(binding, Boolean(window.config?.isMacOS)))
            .join(" · ") || "Unassigned"}
        </Kbd>
        <span aria-hidden="true">·</span>
        <span>Close</span>
        <Kbd>Esc</Kbd>
      </div>
    </Card>
  );
};
