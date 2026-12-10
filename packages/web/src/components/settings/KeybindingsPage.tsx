import { useState } from "react";
import { Button } from "~/components/ui/button.tsx";
import { FieldError } from "~/components/ui/field.tsx";
import { Input } from "~/components/ui/input.tsx";
import { formatShortcut, shortcutFromEvent } from "../../commands/keys.ts";
import { ACTIONS, bindingOf, conflicts, useRegistry } from "../../commands/registry.ts";
import { t } from "../../i18n/t.ts";

/**
 * Every bindable action with its shortcut (10, keybindings): record a new one, unbind, or go back
 * to the default. Two actions sharing a shortcut are flagged; the first one registered wins.
 */
export function KeybindingsPage() {
  const overrides = useRegistry((s) => s.overrides);
  const setOverride = useRegistry((s) => s.setOverride);
  const [recording, setRecording] = useState<string | null>(null);
  const clashes = conflicts(overrides);
  const clashOf = (binding: string | null) => (binding ? clashes[binding] : undefined);
  const ids = Object.keys(ACTIONS).sort((a, b) =>
    t(ACTIONS[a]?.label ?? "action.palette", ACTIONS[a]?.params).localeCompare(
      t(ACTIONS[b]?.label ?? "action.palette", ACTIONS[b]?.params),
    ),
  );
  return (
    <div className="settings-page">
      <header className="thread-header">
        <h1 className="thread-heading">{t("keybindings.title")}</h1>
      </header>
      <div className="settings-body">
        <p className="small muted">{t("keybindings.scope")}</p>
        {Object.keys(clashes).length > 0 && (
          <p className="notice notice-warning" role="alert">
            {t("keybindings.conflicts", { count: Object.keys(clashes).length })}
          </p>
        )}
        <table className="keybindings">
          <thead>
            <tr>
              <th scope="col">{t("keybindings.action")}</th>
              <th scope="col">{t("keybindings.shortcut")}</th>
              <th scope="col">
                <span className="visually-hidden">{t("keybindings.change")}</span>
              </th>
            </tr>
          </thead>
          <tbody>
            {ids.map((id) => {
              const entry = ACTIONS[id];
              if (!entry) return null;
              const binding = bindingOf(id, overrides);
              const clash = clashOf(binding);
              return (
                <tr key={id} className={clash ? "keybinding-clash" : undefined}>
                  <td>{t(entry.label, entry.params)}</td>
                  <td>
                    {recording === id ? (
                      <Input
                        size="sm"
                        // Takes focus at once: recording starts on an explicit click.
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
                    {clash && (
                      <FieldError as="span">
                        {" "}
                        {t("keybindings.clash", {
                          others: clash
                            .filter((other) => other !== id)
                            .map((other) => {
                              const o = ACTIONS[other];
                              return o ? t(o.label, o.params) : other;
                            })
                            .join(", "),
                        })}
                      </FieldError>
                    )}
                  </td>
                  <td className="keybinding-buttons">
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
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </div>
  );
}
