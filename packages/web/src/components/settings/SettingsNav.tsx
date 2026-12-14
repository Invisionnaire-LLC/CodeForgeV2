import { Lock, Search } from "lucide-react";
import { Fragment, useEffect, useRef, useState } from "react";
import { cn } from "~/lib/utils.ts";
import { useCan } from "../../client.tsx";
import { t } from "../../i18n/t.ts";
import { openSettings, type SettingsTarget } from "./settingsDialog.ts";
import { SETTINGS_GROUPS, searchSettings } from "./settingsIndex.ts";

/** True when a key press belongs to a text field rather than to a shortcut. */
const typing = (target: EventTarget | null) =>
  target instanceof HTMLElement &&
  (target.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(target.tagName));

/** A menu entry: a page, a search hit, or a page still to come. */
const NAV_LINK =
  "flex w-full items-center gap-2 rounded-sm border-0 bg-transparent px-2 py-1.5 text-left font-[inherit] text-[13px] text-foreground no-underline";

/**
 * The Settings window's menu, on its left (decision 324; before, decision 184, it took the
 * project sidebar's place on a page of its own). A search box over every setting sits on top,
 * "/" focuses it, and the pages come in groups (decision 296).
 */
export function SettingsNav(props: { at: SettingsTarget }) {
  const admin = useCan("admin");
  const [query, setQuery] = useState("");
  const search = useRef<HTMLInputElement>(null);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "/" || e.metaKey || e.ctrlKey || e.altKey || typing(e.target)) return;
      e.preventDefault();
      search.current?.focus();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);
  const hits = searchSettings(query, t, admin);

  return (
    <nav
      className="flex w-60 min-h-0 flex-none flex-col overflow-auto border-r border-border bg-background px-2 py-2.5 narrow:max-h-[35vh] narrow:w-auto narrow:border-r-0 narrow:border-b"
      aria-label={t("settings.title")}
    >
      <h2 className="mx-2 mt-1 mb-2.5 text-[15px] font-semibold">{t("settings.title")}</h2>
      <label className="mb-1.5 flex items-center gap-2 rounded-sm border border-border px-2 py-1.5">
        <Search size={15} aria-hidden="true" />
        <input
          ref={search}
          type="search"
          className="min-w-0 flex-1 border-0 bg-transparent font-[inherit] text-inherit outline-none"
          value={query}
          placeholder={t("settings.search")}
          aria-label={t("settings.search")}
          onChange={(e) => setQuery(e.target.value)}
          onKeyDown={(e) => {
            // Esc clears the search first; with nothing to clear it closes the window.
            if (e.key !== "Escape" || !query) return;
            e.preventDefault();
            setQuery("");
          }}
        />
        <kbd className="text-[12px] text-muted-foreground">/</kbd>
      </label>
      {query.trim() ? (
        <ul className="m-0 list-none p-0">
          {hits.map((hit) => (
            <li key={`${hit.to}#${hit.id ?? ""}`}>
              <button
                type="button"
                className={cn(NAV_LINK, "cursor-pointer hover:bg-accent")}
                onClick={() => {
                  setQuery("");
                  openSettings({ page: hit.to, ...(hit.id ? { anchor: hit.id } : {}) });
                }}
              >
                <span>
                  {hit.label}
                  {hit.id && (
                    <span className="text-[12px] text-muted-foreground mt-0.5 block">
                      {hit.page}
                    </span>
                  )}
                </span>
              </button>
            </li>
          ))}
          {hits.length === 0 && (
            <li className="text-[12px] text-muted-foreground mx-2 mt-3.5 mb-1 font-medium">
              {t("settings.noMatch")}
            </li>
          )}
        </ul>
      ) : (
        SETTINGS_GROUPS.map((group) => {
          const pages = group.pages.filter((p) => admin || !p.admin);
          if (pages.length === 0 && group.soon.length === 0) return null;
          return (
            <Fragment key={group.label ?? "main"}>
              {group.label && (
                <h2 className="mx-2 mt-3.5 mb-1 text-[12px] font-medium text-muted-foreground">
                  {t(group.label)}
                </h2>
              )}
              <ul className="m-0 list-none p-0">
                {pages.map((page) => (
                  <li key={page.to}>
                    <button
                      type="button"
                      className={cn(
                        NAV_LINK,
                        "cursor-pointer",
                        props.at.page === page.to
                          ? "bg-secondary font-semibold"
                          : "hover:bg-accent",
                      )}
                      aria-current={props.at.page === page.to ? "page" : undefined}
                      onClick={() => openSettings({ page: page.to })}
                    >
                      <page.icon size={15} aria-hidden="true" />
                      {t(page.label)}
                    </button>
                  </li>
                ))}
                {/* Pages still to come: locked, no link (decision 299). */}
                {group.soon.map((page) => (
                  <li key={page.label}>
                    <span
                      className={cn(NAV_LINK, "cursor-default text-muted-foreground")}
                      aria-disabled="true"
                    >
                      <page.icon size={15} aria-hidden="true" />
                      <span className="min-w-0 flex-1 truncate">{t(page.label)}</span>
                      <span className="inline-flex items-center gap-[3px] rounded-full border border-border px-1.5 py-px text-[10px] whitespace-nowrap">
                        <Lock size={10} aria-hidden="true" />
                        {t("settings.comingSoon")}
                      </span>
                    </span>
                  </li>
                ))}
              </ul>
            </Fragment>
          );
        })
      )}
    </nav>
  );
}
