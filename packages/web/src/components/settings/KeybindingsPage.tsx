import { useState } from "react";
import { Alert } from "~/components/ui/alert.tsx";
import { Button } from "~/components/ui/button.tsx";
import { FieldError } from "~/components/ui/field.tsx";
import { Input } from "~/components/ui/input.tsx";
import { ItemTitle } from "~/components/ui/item.tsx";
import { cn } from "~/lib/utils.ts";
import { formatShortcut, shortcutFromEvent } from "../../commands/keys.ts";
import { ACTIONS, bindingOf, conflicts, useRegistry } from "../../commands/registry.ts";
import { t } from "../../i18n/t.ts";
import { InfoTip, SETTINGS_ROW, SettingsFrame, SettingsSection } from "./settingRow.tsx";

const labelOf = (id: string) => {
  const entry = ACTIONS[id];
  return entry ? t(entry.label, entry.params) : id;
};

/**
 * Every bindable action with its shortcut (10, keybindings; decision 298), one row each: record a
 * new one, unbind, or go back to the default. Two actions sharing a shortcut are flagged; the
 * first one registered wins.
 */
export function KeybindingsPage() {
  const overrides = useRegistry((s) => s.overrides);
  const setOverride = useRegistry((s) => s.setOverride);
  const [recording, setRecording] = useState<string | null>(null);
  const [filter, setFilter] = useState("");
  const clashes = conflicts(overrides);
  const clashOf = (binding: string | null) => (binding ? clashes[binding] : undefined);
  const words = filter.toLocaleLowerCase().split(/\s+/).filter(Boolean);
  const ids = Object.keys(ACTIONS)
    .filter((id) => {
      // By the action's name or its keys, as shown ("⌘K") or as typed ("mod+k").
      const binding = bindingOf(id, overrides);
      const keys = binding ? ` ${formatShortcut(binding)} ${binding}` : "";
      const text = `${labelOf(id)}${keys}`.toLocaleLowerCase();
      return words.every((w) => text.includes(w));
    })
    .sort((a, b) => labelOf(a).localeCompare(labelOf(b)));
  return (
    <SettingsFrame title={t("keybindings.title")}>
      {Object.keys(clashes).length > 0 && (
        <Alert as="p" variant="warning" role="alert">
          {t("keybindings.conflicts", { count: Object.keys(clashes).length })}
        </Alert>
      )}
      <SettingsSection
        title={t("keybindings.actions")}
        actions={
          <>
            <InfoTip text={t("keybindings.scope")} />
            <Input
              size="sm"
              type="search"
              value={filter}
              placeholder={t("keybindings.filter")}
              aria-label={t("keybindings.filter")}
              style={{ marginLeft: "auto", maxWidth: 220 }}
              onChange={(e) => setFilter(e.target.value)}
            />
          </>
        }
      >
        {ids.length === 0 && (
          <li className={cn(SETTINGS_ROW, "text-[12px] text-muted-foreground")}>
            {t("keybindings.noMatch")}
          </li>
        )}
        {ids.map((id) => {
          const binding = bindingOf(id, overrides);
          const clash = clashOf(binding);
          return (
            <li
              key={id}
              className={cn(
                SETTINGS_ROW,
                clash && "bg-[color-mix(in_srgb,var(--warning)_10%,transparent)]",
              )}
            >
              <span className="min-w-0">
                <span className="flex items-center font-medium">{labelOf(id)}</span>
                {clash && (
                  <FieldError as="span" className="mt-0.5 block">
                    {t("keybindings.clash", {
                      others: clash
                        .filter((other) => other !== id)
                        .map(labelOf)
                        .join(", "),
                    })}
                  </FieldError>
                )}
              </span>
              <ItemTitle as="span">
                {recording === id ? (
                  <Input
                    size="sm"
                    autoFocus
                    readOnly
                    value={t("keybindings.pressKeys")}
                    onBlur={() => setRecording(null)}
                    onKeyDown={(e) => {
                      e.preventDefault();
                      e.stopPropagation();
                      if (e.key === "Escape") {
                        setRecording(null);
                        return;
                      }
                      const next = shortcutFromEvent(e.nativeEvent);
                      if (!next) return;
                      setOverride(id, next);
                      setRecording(null);
                    }}
                  />
                ) : binding ? (
                  <kbd className="rounded-[4px] border border-border px-1.5 py-px font-mono text-[11px] text-muted-foreground">
                    {formatShortcut(binding)}
                  </kbd>
                ) : (
                  <span className="text-muted-foreground text-[12px]">{t("keybindings.none")}</span>
                )}
                <Button type="button" variant="link" size="sm" onClick={() => setRecording(id)}>
                  {t("keybindings.change")}
                </Button>
                {binding && (
                  <Button
                    type="button"
                    variant="link"
                    size="sm"
                    onClick={() => setOverride(id, null)}
                  >
                    {t("keybindings.unbind")}
                  </Button>
                )}
                {id in overrides && (
                  <Button
                    type="button"
                    variant="link"
                    size="sm"
                    onClick={() => setOverride(id, undefined)}
                  >
                    {t("keybindings.reset")}
                  </Button>
                )}
              </ItemTitle>
            </li>
          );
        })}
      </SettingsSection>
    </SettingsFrame>
  );
}
