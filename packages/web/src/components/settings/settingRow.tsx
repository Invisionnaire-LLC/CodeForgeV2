import type { RuntimeMode, StartIn } from "@codeforge/contracts";
import { useRouterState } from "@tanstack/react-router";
import { FolderGit2, FolderOpen, Info, PencilLine, ShieldCheck, Zap } from "lucide-react";
import { type InputHTMLAttributes, type ReactNode, useEffect, useRef } from "react";
import { t } from "../../i18n/t.ts";

// The pieces every Settings page is made of (decision 278), shared by the pages, which load on
// demand, and Project settings, which does not.

export const MODE_OPTIONS = [
  { value: "supervised", label: "mode.supervised", Icon: ShieldCheck },
  { value: "auto-edit", label: "mode.auto-edit", Icon: PencilLine },
  { value: "full-access", label: "mode.full-access", Icon: Zap },
] as const satisfies readonly { value: RuntimeMode; label: string; Icon: unknown }[];

export const START_OPTIONS = [
  { value: "project", label: "threads.startIn.project", Icon: FolderOpen },
  { value: "worktree", label: "threads.startIn.worktree", Icon: FolderGit2 },
] as const satisfies readonly { value: StartIn; label: string; Icon: unknown }[];

/**
 * A Settings page: "Settings / {title}" over a centred column of sections; `actions` sit at the
 * right of the header.
 */
export function SettingsFrame(props: {
  title: string;
  /** The page this one belongs to, as a link, between "Settings" and the title. */
  parent?: ReactNode;
  actions?: ReactNode;
  children: ReactNode;
}) {
  return (
    <div className="settings-page">
      <header className="thread-header">
        <h1 className="thread-heading">
          <span className="muted">{t("settings.title")} / </span>
          {props.parent && (
            <>
              {props.parent}
              <span className="muted"> / </span>
            </>
          )}
          {props.title}
        </h1>
        <span className="thread-header-spacer" />
        {props.actions}
      </header>
      <div className="settings-body">
        <div className="settings-column">{props.children}</div>
      </div>
    </div>
  );
}

/** A titled group of rows in one card. */
export function SettingsSection(props: {
  title: string;
  actions?: ReactNode;
  children: ReactNode;
}) {
  return (
    <section>
      <div className="account-title settings-section-title">
        <h2 className="account-all">{props.title}</h2>
        {props.actions}
      </div>
      <ul className="settings-card">{props.children}</ul>
    </section>
  );
}

/**
 * A setting: its name, one short line on what it does, and its control on the right. A longer
 * explanation goes in `info`, behind an (i) that shows it on hover or focus. A row with an `id` is
 * one the Settings search finds: arriving with `#id` scrolls it into view and flashes it.
 */
export function SettingRow(props: {
  id?: string;
  title: ReactNode;
  hint?: string | undefined;
  info?: string | undefined;
  children?: ReactNode;
}) {
  const hash = useRouterState({ select: (s) => s.location.hash });
  const row = useRef<HTMLLIElement>(null);
  useEffect(() => {
    const el = row.current;
    if (!el || !props.id || hash !== props.id) return;
    el.scrollIntoView({ block: "center" });
    el.classList.add("setting-flash");
    const done = window.setTimeout(() => el.classList.remove("setting-flash"), 1200);
    return () => window.clearTimeout(done);
  }, [hash, props.id]);
  return (
    <li ref={row} id={props.id} className="settings-row">
      <span className="settings-row-text">
        <span className="settings-row-title">
          {props.title}
          {props.info && <InfoTip text={props.info} />}
        </span>
        {props.hint && <span className="small muted setting-hint">{props.hint}</span>}
      </span>
      {props.children}
    </li>
  );
}

/** A row whose control sits under its name, for controls wider than a row's right side. */
export function StackedRow(props: {
  id?: string;
  title: ReactNode;
  hint?: string | undefined;
  info?: string | undefined;
  children: ReactNode;
}) {
  return (
    <li id={props.id} className="settings-row settings-row-stacked">
      {(props.title || props.hint) && (
        <span className="settings-row-text">
          <span className="settings-row-title">
            {props.title}
            {props.info && <InfoTip text={props.info} />}
          </span>
          {props.hint && <span className="small muted setting-hint">{props.hint}</span>}
        </span>
      )}
      {props.children}
    </li>
  );
}

/** An (i) that shows `text` on hover or keyboard focus, for explanations too long for a row. */
export function InfoTip(props: { text: string }) {
  return (
    // A button, so the keyboard reaches it; it does nothing when pressed.
    <button
      type="button"
      className="link-button info-tip"
      data-tip={props.text}
      aria-label={props.text}
      onClick={(e) => e.preventDefault()}
    >
      <Info size={13} aria-hidden="true" />
    </button>
  );
}

/** A checkbox drawn as an on/off switch. */
export function Switch(props: Omit<InputHTMLAttributes<HTMLInputElement>, "type" | "role">) {
  return (
    <input
      {...props}
      type="checkbox"
      role="switch"
      aria-checked={props.checked ?? false}
      className="switch"
    />
  );
}
