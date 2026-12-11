import { useState } from "react";
import { Alert } from "~/components/ui/alert.tsx";
import { Button } from "~/components/ui/button.tsx";
import { FieldError } from "~/components/ui/field.tsx";
import { Input } from "~/components/ui/input.tsx";
import { PageHeader, PageTitle } from "~/components/ui/page-header.tsx";
import { Table, TableCell, TableHead } from "~/components/ui/table.tsx";
import { cn } from "~/lib/utils.ts";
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
    <div className="flex flex-col w-full min-h-0">
      <PageHeader>
        <PageTitle>{t("keybindings.title")}</PageTitle>
      </PageHeader>
      <div className="overflow-auto py-4 px-5 max-w-225">
        <p className="text-[12px] text-muted-foreground">{t("keybindings.scope")}</p>
        {Object.keys(clashes).length > 0 && (
          <Alert as="p" variant="warning" role="alert">
            {t("keybindings.conflicts", { count: Object.keys(clashes).length })}
          </Alert>
        )}
        <Table>
          <thead>
            <tr>
              <TableHead scope="col">{t("keybindings.action")}</TableHead>
              <TableHead scope="col">{t("keybindings.shortcut")}</TableHead>
              <TableHead scope="col">
                <span className="sr-only">{t("keybindings.change")}</span>
              </TableHead>
            </tr>
          </thead>
          <tbody>
            {ids.map((id) => {
              const entry = ACTIONS[id];
              if (!entry) return null;
              const binding = bindingOf(id, overrides);
              const clash = clashOf(binding);
              return (
                <tr
                  key={id}
                  className={cn(
                    clash && "[&>td]:bg-[color-mix(in_srgb,var(--warning)_10%,transparent)]",
                  )}
                >
                  <TableCell>{t(entry.label, entry.params)}</TableCell>
                  <TableCell>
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
                      <kbd className="[font:11px_var(--font-code)] py-[1px] px-1.5 border border-border rounded-[4px] text-muted-foreground">
                        {formatShortcut(binding)}
                      </kbd>
                    ) : (
                      <span className="text-muted-foreground text-[12px]">
                        {t("keybindings.none")}
                      </span>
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
                  </TableCell>
                  <TableCell className="whitespace-nowrap">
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
                  </TableCell>
                </tr>
              );
            })}
          </tbody>
        </Table>
      </div>
    </div>
  );
}
