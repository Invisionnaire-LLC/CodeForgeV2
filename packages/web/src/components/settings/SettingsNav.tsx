import { Link, useNavigate } from "@tanstack/react-router";
import { ArrowLeft, Lock, Search } from "lucide-react";
import { Fragment, useEffect, useRef, useState } from "react";
import { useCan } from "../../client.tsx";
import { t } from "../../i18n/t.ts";
import { SETTINGS_GROUPS, searchSettings } from "./settingsIndex.ts";

/** True when a key press belongs to a text field rather than to a shortcut. */
const typing = (target: EventTarget | null) =>
  target instanceof HTMLElement &&
  (target.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(target.tagName));

/**
 * Settings get a page of their own (decision 184): this list takes the project sidebar's place,
 * and Back returns to the page open before settings. A search box over every setting sits on
 * top, "/" focuses it, and the pages come in groups (decision 278).
 */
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
    <nav className="sidebar settings-nav" aria-label={t("settings.title")}>
      <button
        type="button"
        className="link-button small icon-label settings-back"
        onClick={() => void navigate({ to: props.back })}
      >
        <ArrowLeft size={14} aria-hidden="true" />
        {t("settings.back")}
      </button>
      <label className="settings-search">
        <Search size={15} aria-hidden="true" />
        <input
          ref={search}
          type="search"
          value={query}
          placeholder={t("settings.search")}
          aria-label={t("settings.search")}
          onChange={(e) => setQuery(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Escape") setQuery("");
          }}
        />
        <kbd className="small muted">/</kbd>
      </label>
      {query.trim() ? (
        <ul className="settings-nav-list">
          {hits.map((hit) => (
            <li key={`${hit.to}#${hit.id ?? ""}`}>
              <Link
                to={hit.to}
                {...(hit.id ? { hash: hit.id } : {})}
                className="settings-nav-link"
                onClick={() => setQuery("")}
              >
                <span>
                  {hit.label}
                  {hit.id && <span className="small muted setting-hint">{hit.page}</span>}
                </span>
              </Link>
            </li>
          ))}
          {hits.length === 0 && (
            <li className="small muted settings-group">{t("settings.noMatch")}</li>
          )}
        </ul>
      ) : (
        SETTINGS_GROUPS.map((group) => {
          const pages = group.pages.filter((p) => admin || !p.admin);
          if (pages.length === 0 && group.soon.length === 0) return null;
          return (
            <Fragment key={group.label ?? "main"}>
              {group.label && <h2 className="settings-group">{t(group.label)}</h2>}
              <ul className="settings-nav-list">
                {pages.map((page) => (
                  <li key={page.to}>
                    <Link
                      to={page.to}
                      className="settings-nav-link"
                      activeProps={{
                        className: "settings-nav-link is-active",
                        "aria-current": "page",
                      }}
                    >
                      <page.icon size={15} aria-hidden="true" />
                      {t(page.label)}
                    </Link>
                  </li>
                ))}
                {/* Pages still to come: locked, no link (decision 281). */}
                {group.soon.map((page) => (
                  <li key={page.label}>
                    <span className="settings-nav-link is-locked" aria-disabled="true">
                      <page.icon size={15} aria-hidden="true" />
                      <span className="settings-nav-name">{t(page.label)}</span>
                      <span className="soon-badge">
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
