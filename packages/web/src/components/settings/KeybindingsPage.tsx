import { useState } from "react";
import { formatShortcut, shortcutFromEvent } from "../../commands/keys.ts";
import { ACTIONS, bindingOf, conflicts, useRegistry } from "../../commands/registry.ts";
import { t } from "../../i18n/t.ts";
import { InfoTip, SettingsFrame, SettingsSection } from "./settingRow.tsx";

const labelOf = (id: string) => {
  const entry = ACTIONS[id];
  return entry ? t(entry.label, entry.params) : id;
};

/**
 * Every bindable action with its shortcut (10, keybindings; decision 280), one row each: record a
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
        <p className="notice notice-warning" role="alert">
          {t("keybindings.conflicts", { count: Object.keys(clashes).length })}
        </p>
      )}
      <SettingsSection
        title={t("keybindings.actions")}
        actions={
          <>
            <InfoTip text={t("keybindings.scope")} />
            <input
              className="input input-small"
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
          <li className="settings-row small muted">{t("keybindings.noMatch")}</li>
        )}
        {ids.map((id) => {
          const binding = bindingOf(id, overrides);
          const clash = clashOf(binding);
          return (
            <li key={id} className={`settings-row${clash ? " keybinding-clash" : ""}`}>
              <span className="settings-row-text">
                <span className="settings-row-title">{labelOf(id)}</span>
                {clash && (
                  <span className="field-error small setting-hint">
                    {t("keybindings.clash", {
                      others: clash
                        .filter((other) => other !== id)
                        .map(labelOf)
                        .join(", "),
                    })}
                  </span>
                )}
              </span>
              <span className="account-title">
                {recording === id ? (
                  <input
                    className="input input-small"
                    // biome-ignore lint/a11y/noAutofocus: recording starts on an explicit click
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
                  <kbd className="palette-key">{formatShortcut(binding)}</kbd>
                ) : (
                  <span className="muted small">{t("keybindings.none")}</span>
                )}
                <button
                  type="button"
                  className="link-button small"
                  onClick={() => setRecording(id)}
                >
                  {t("keybindings.change")}
                </button>
                {binding && (
                  <button
                    type="button"
                    className="link-button small"
                    onClick={() => setOverride(id, null)}
                  >
                    {t("keybindings.unbind")}
                  </button>
                )}
                {id in overrides && (
                  <button
                    type="button"
                    className="link-button small"
                    onClick={() => setOverride(id, undefined)}
                  >
                    {t("keybindings.reset")}
                  </button>
                )}
              </span>
            </li>
          );
        })}
      </SettingsSection>
    </SettingsFrame>
  );
}
