import type { RuntimeMode, StartIn } from "@codeforge/contracts";
import { useRouterState } from "@tanstack/react-router";
import { FolderGit2, FolderOpen, Info, PencilLine, ShieldCheck, Zap } from "lucide-react";
import { type ComponentProps, type ReactNode, useEffect, useRef } from "react";
import { PageHeader, PageTitle } from "~/components/ui/page-header.tsx";
import { cn } from "~/lib/utils.ts";
import { t } from "../../i18n/t.ts";

// The pieces every Settings page is made of (decision 296), shared by the pages, which load on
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
    <div className="flex min-h-0 w-full flex-col">
      <PageHeader>
        <PageTitle>
          <span className="text-muted-foreground">{t("settings.title")} / </span>
          {props.parent && (
            <>
              {props.parent}
              <span className="text-muted-foreground"> / </span>
            </>
          )}
          {props.title}
        </PageTitle>
        <span className="flex-1" />
        {props.actions}
      </PageHeader>
      <div className="overflow-auto px-5 py-4">
        <div className="mx-auto max-w-215 pb-6">{props.children}</div>
      </div>
    </div>
  );
}

/** Rows in one card: a section's, or a dialog's own. */
export function SettingsCard({ className, ...props }: ComponentProps<"ul">) {
  return (
    <ul
      className={cn("m-0 list-none rounded-lg border border-border bg-card p-0", className)}
      {...props}
    />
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
      <div className="mx-1 mt-5.5 mb-2.5 flex items-center gap-2.5">
        <h2 className="m-0 text-[15px]">{props.title}</h2>
        {props.actions}
      </div>
      <SettingsCard>{props.children}</SettingsCard>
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
    // `setting-flash` is the stylesheet's: a short tint that fades.
    el.classList.add("setting-flash");
    const done = window.setTimeout(() => el.classList.remove("setting-flash"), 1200);
    return () => window.clearTimeout(done);
  }, [hash, props.id]);
  return (
    <li
      ref={row}
      id={props.id}
      className={cn(
        SETTINGS_ROW,
        // A field on the right keeps one width.
        "[&>:is([data-slot=input],[data-slot=native-select],form)]:m-0 [&>:is([data-slot=input],[data-slot=native-select],form)]:flex-[0_0_280px]",
      )}
    >
      <span className="min-w-0">
        <span className="flex items-center font-medium">
          {props.title}
          {props.info && <InfoTip text={props.info} />}
        </span>
        {props.hint && (
          <span className="mt-0.5 block text-[12px] text-muted-foreground">{props.hint}</span>
        )}
      </span>
      {props.children}
    </li>
  );
}

/** A row of a section's card: a line between it and the one before. */
export const SETTINGS_ROW =
  "flex items-center justify-between gap-4 border-border px-4 py-3.5 not-first:border-t";

/** A row whose control sits under its name, for controls wider than a row's right side. */
export function StackedRow(props: {
  id?: string;
  title: ReactNode;
  hint?: string | undefined;
  info?: string | undefined;
  children: ReactNode;
}) {
  return (
    <li id={props.id} className={cn(SETTINGS_ROW, "flex-col items-stretch")}>
      {(props.title || props.hint) && (
        <span className="min-w-0">
          <span className="flex items-center font-medium">
            {props.title}
            {props.info && <InfoTip text={props.info} />}
          </span>
          {props.hint && (
            <span className="mt-0.5 block text-[12px] text-muted-foreground">{props.hint}</span>
          )}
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
      className={cn(
        "relative ml-1.5 inline-flex cursor-help border-0 bg-transparent px-1 py-0 text-muted-foreground",
        "after:pointer-events-none after:absolute after:top-[calc(100%+6px)] after:-left-2 after:z-20 after:w-max after:max-w-80 after:rounded-sm after:bg-popover after:px-2.5 after:py-2 after:text-[12px] after:leading-[1.4] after:font-normal after:text-foreground after:opacity-0 after:transition-opacity after:duration-100 after:content-[attr(data-tip)] after:[box-shadow:0_0_0_1px_var(--card-border),0_6px_20px_rgb(0_0_0/0.2)]",
        "hover:after:opacity-100 focus-visible:after:opacity-100",
      )}
      data-tip={props.text}
      aria-label={props.text}
      onClick={(e) => e.preventDefault()}
    >
      <Info size={13} aria-hidden="true" />
    </button>
  );
}
