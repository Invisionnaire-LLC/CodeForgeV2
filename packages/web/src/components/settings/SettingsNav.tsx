import { Link, useNavigate } from "@tanstack/react-router";
import { ArrowLeft, Lock, Search } from "lucide-react";
import { Fragment, useEffect, useRef, useState } from "react";
import { Button } from "~/components/ui/button.tsx";
import { cn } from "~/lib/utils.ts";
import { useCan } from "../../client.tsx";
import { t } from "../../i18n/t.ts";
import { SIDEBAR_FRAME } from "../Sidebar.tsx";
import { SETTINGS_GROUPS, searchSettings } from "./settingsIndex.ts";

/** True when a key press belongs to a text field rather than to a shortcut. */
const typing = (target: EventTarget | null) =>
  target instanceof HTMLElement &&
  (target.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(target.tagName));

/**
 * Settings get a page of their own (decision 184): this list takes the project sidebar's place,
 * and Back returns to the page open before settings. A search box over every setting sits on
 * top, "/" focuses it, and the pages come in groups (decision 296).
 */
/** A menu entry: a page, a search hit, or a page still to come. */
const NAV_LINK =
  "flex items-center gap-2 rounded-sm px-2 py-1.5 text-[13px] text-foreground no-underline";

export function SettingsNav(props: { back: string }) {
  const admin = useCan("admin");
  const navigate = useNavigate();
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
      className={cn("flex min-h-0 flex-col overflow-hidden px-2 py-2.5", SIDEBAR_FRAME)}
      aria-label={t("settings.title")}
    >
      <Button
        type="button"
        variant="link"
        size="sm"
        className="inline-flex items-center gap-1.5 mt-0 mr-0 mb-2.5 ml-0.5 self-start"
        onClick={() => void navigate({ to: props.back })}
      >
        <ArrowLeft size={14} aria-hidden="true" />
        {t("settings.back")}
      </Button>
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
            if (e.key === "Escape") setQuery("");
          }}
        />
        <kbd className="text-[12px] text-muted-foreground">/</kbd>
      </label>
      {query.trim() ? (
        <ul className="m-0 list-none p-0">
          {hits.map((hit) => (
            <li key={`${hit.to}#${hit.id ?? ""}`}>
              <Link
                to={hit.to}
                {...(hit.id ? { hash: hit.id } : {})}
                className={NAV_LINK}
                onClick={() => setQuery("")}
              >
                <span>
                  {hit.label}
                  {hit.id && (
                    <span className="text-[12px] text-muted-foreground mt-0.5 block">
                      {hit.page}
                    </span>
                  )}
                </span>
              </Link>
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
                    <Link
                      to={page.to}
                      className={NAV_LINK}
                      activeProps={{
                        className: "bg-secondary font-semibold",
                        "aria-current": "page",
                      }}
                      inactiveProps={{ className: "hover:bg-accent" }}
                    >
                      <page.icon size={15} aria-hidden="true" />
                      {t(page.label)}
                    </Link>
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
