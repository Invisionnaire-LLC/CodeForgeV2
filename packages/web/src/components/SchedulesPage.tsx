import type {
  InstanceId,
  ProjectId,
  ScheduleRecurrence,
  ScheduleView,
  ThreadId,
} from "@codeforge/contracts";
import { Link } from "@tanstack/react-router";
import { type FormEvent, useMemo, useState } from "react";
import { useCan, useClient, useShell } from "../client.tsx";
import { useAction } from "../commands/registry.ts";
import { errorText, t } from "../i18n/t.ts";
import { Dialog } from "./Dialog.tsx";
import { formatReset } from "./UsageLimits.tsx";

/** Sunday first, as the schedule stores them; names come from the browser's locale. */
const DAYS = [0, 1, 2, 3, 4, 5, 6] as const;
const WEEKDAYS = [1, 2, 3, 4, 5];
// 2023-01-01 was a Sunday: day n of that week names weekday n.
const dayName = (day: number, width: "short" | "narrow" = "short") =>
  new Date(Date.UTC(2023, 0, 1 + day, 12)).toLocaleDateString(undefined, {
    weekday: width,
    timeZone: "UTC",
  });
const localZone = () => Intl.DateTimeFormat().resolvedOptions().timeZone;

function describe(schedule: ScheduleView): string {
  const r = schedule.recurrence;
  let text: string;
  if (r.kind === "once") text = t("schedules.onceAt", { when: formatReset(r.at) });
  else if (r.kind === "interval") {
    text =
      r.everyMinutes % 60 === 0
        ? t("schedules.everyHours", { count: r.everyMinutes / 60 })
        : t("schedules.everyMinutes", { count: r.everyMinutes });
  } else {
    const days = [...r.days].sort();
    const which =
      days.length === 7
        ? t("schedules.everyDay")
        : days.join() === WEEKDAYS.join()
          ? t("schedules.weekdays")
          : days.map((d) => dayName(d)).join(", ");
    text = t("schedules.dailyAt", { days: which, time: r.time });
  }
  return schedule.timeZone === localZone()
    ? text
    : `${text} ${t("schedules.inZone", { zone: schedule.timeZone })}`;
}

/** "2026-06-01T09:30" for a datetime-local input, in this browser's time. */
function toLocalInput(ms: number): string {
  const d = new Date(ms);
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

type Kind = ScheduleRecurrence["kind"];

function ScheduleDialog(props: { schedule: ScheduleView | null; onClose(): void }) {
  const client = useClient();
  const { schedule } = props;
  const projects = useShell((s) => s.projects);
  const allThreads = useShell((s) => s.threads);
  const instances = useShell((s) => s.instances);
  const projectList = Object.values(projects).sort((a, b) => a.sortOrder - b.sortOrder);
  const r = schedule?.recurrence;
  const [label, setLabel] = useState(schedule?.label ?? "");
  const [prompt, setPrompt] = useState(schedule?.prompt ?? "");
  const [projectId, setProjectId] = useState<ProjectId | "">(
    schedule?.projectId ?? projectList[0]?.id ?? "",
  );
  const [threadId, setThreadId] = useState<ThreadId | "">(schedule?.threadId ?? "");
  const [instanceId, setInstanceId] = useState<InstanceId | "">(schedule?.instanceId ?? "");
  const [kind, setKind] = useState<Kind>(r?.kind ?? "daily");
  const [at, setAt] = useState(toLocalInput(r?.kind === "once" ? r.at : Date.now() + 3_600_000));
  const everyMinutes = r?.kind === "interval" ? r.everyMinutes : 60;
  const [every, setEvery] = useState(
    String(everyMinutes % 60 === 0 ? everyMinutes / 60 : everyMinutes),
  );
  const [unit, setUnit] = useState<"minutes" | "hours">(
    everyMinutes % 60 === 0 ? "hours" : "minutes",
  );
  const [time, setTime] = useState(r?.kind === "daily" ? r.time : "09:00");
  const [days, setDays] = useState<number[]>(r?.kind === "daily" ? r.days : WEEKDAYS);
  const [error, setError] = useState<string | null>(null);
  const threads = Object.values(allThreads)
    .filter((th) => th.projectId === projectId)
    .sort((a, b) => b.lastActivityAt - a.lastActivityAt);

  const recurrence = (): ScheduleRecurrence | null => {
    if (kind === "once") {
      const ms = new Date(at).getTime();
      return Number.isFinite(ms) ? { kind, at: ms } : null;
    }
    if (kind === "interval") {
      const n = Number(every);
      if (!Number.isInteger(n) || n < 1) return null;
      return { kind, everyMinutes: unit === "hours" ? n * 60 : n };
    }
    return days.length > 0 ? { kind, time, days: [...days].sort() } : null;
  };

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    const when = recurrence();
    if (!when || !projectId) {
      setError(errorText("validation_failed"));
      return;
    }
    const fields = {
      label: label.trim(),
      prompt: prompt.trim(),
      threadId: threadId || null,
      instanceId: threadId ? null : instanceId || null,
    };
    // An edit that leaves the timing alone keeps the plan (an interval keeps its rhythm).
    const timing = { recurrence: when, timeZone: localZone() };
    const retimed = !schedule || JSON.stringify(when) !== JSON.stringify(schedule.recurrence);
    const result = schedule
      ? await client.command("schedule.update", {
          scheduleId: schedule.id,
          ...fields,
          ...(retimed ? timing : {}),
        })
      : await client.command("schedule.create", { projectId, ...fields, ...timing });
    if (result.status === "rejected") {
      setError(result.error.message || errorText(result.error.code));
    } else props.onClose();
  };
  const remove = async () => {
    if (!schedule || !window.confirm(t("schedules.deleteConfirm", { label: schedule.label }))) {
      return;
    }
    await client.command("schedule.delete", { scheduleId: schedule.id });
    props.onClose();
  };

  return (
    <Dialog
      title={schedule ? t("schedules.editTitle", { label: schedule.label }) : t("schedules.new")}
      onClose={props.onClose}
    >
      <form className="account-form" onSubmit={(e) => void submit(e)}>
        <label className="field-label">
          {t("schedules.label")}
          <input
            className="input"
            value={label}
            placeholder={t("schedules.labelPlaceholder")}
            onChange={(e) => setLabel(e.target.value)}
          />
        </label>
        <label className="field-label">
          {t("schedules.project")}
          <select
            className="input"
            value={projectId}
            disabled={schedule !== null}
            onChange={(e) => {
              setProjectId(e.target.value as ProjectId);
              setThreadId("");
            }}
          >
            {projectList.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
          </select>
        </label>
        <label className="field-label">
          {t("schedules.sendTo")}
          <select
            className="input"
            value={threadId}
            onChange={(e) => setThreadId(e.target.value as ThreadId | "")}
          >
            <option value="">{t("schedules.newThreadEachTime")}</option>
            {threads.map((th) => (
              <option key={th.id} value={th.id}>
                {th.title}
              </option>
            ))}
          </select>
        </label>
        {!threadId && (
          <label className="field-label">
            {t("schedules.account")}
            <select
              className="input"
              value={instanceId}
              onChange={(e) => setInstanceId(e.target.value as InstanceId | "")}
            >
              <option value="">{t("schedules.projectDefault")}</option>
              {instances
                .filter((i) => i.enabled)
                .map((i) => (
                  <option key={i.id} value={i.id}>
                    {i.label}
                  </option>
                ))}
            </select>
          </label>
        )}
        <label className="field-label">
          {t("schedules.prompt")}
          <textarea
            className="input"
            rows={4}
            value={prompt}
            onChange={(e) => setPrompt(e.target.value)}
          />
        </label>
        <label className="field-label">
          {t("schedules.when")}
          <select className="input" value={kind} onChange={(e) => setKind(e.target.value as Kind)}>
            <option value="daily">{t("schedules.kind.daily")}</option>
            <option value="interval">{t("schedules.kind.interval")}</option>
            <option value="once">{t("schedules.kind.once")}</option>
          </select>
        </label>
        {kind === "once" && (
          <label className="field-label">
            {t("schedules.at")}
            <input
              className="input"
              type="datetime-local"
              value={at}
              onChange={(e) => setAt(e.target.value)}
            />
          </label>
        )}
        {kind === "interval" && (
          <div className="schedule-every">
            <label className="field-label">
              {t("schedules.every")}
              <input
                className="input"
                type="number"
                min={1}
                value={every}
                onChange={(e) => setEvery(e.target.value)}
              />
            </label>
            <select
              className="input"
              aria-label={t("schedules.unit")}
              value={unit}
              onChange={(e) => setUnit(e.target.value as "minutes" | "hours")}
            >
              <option value="minutes">{t("schedules.unit.minutes")}</option>
              <option value="hours">{t("schedules.unit.hours")}</option>
            </select>
          </div>
        )}
        {kind === "daily" && (
          <>
            <label className="field-label">
              {t("schedules.time")}
              <input
                className="input"
                type="time"
                value={time}
                onChange={(e) => setTime(e.target.value)}
              />
            </label>
            <fieldset className="schedule-days">
              <legend className="field-label">{t("schedules.days")}</legend>
              {DAYS.map((d) => (
                <label key={d} className="schedule-day">
                  <input
                    type="checkbox"
                    checked={days.includes(d)}
                    onChange={(e) =>
                      setDays((list) =>
                        e.target.checked ? [...list, d] : list.filter((x) => x !== d),
                      )
                    }
                  />
                  <span>{dayName(d)}</span>
                </label>
              ))}
            </fieldset>
          </>
        )}
        <p className="small muted">{t("schedules.zoneNote", { zone: localZone() })}</p>
        {error && <p className="field-error small">{error}</p>}
        <div className="form-actions">
          {schedule && (
            <button
              type="button"
              className="button button-small button-danger"
              onClick={() => void remove()}
            >
              {t("schedules.delete")}
            </button>
          )}
          <span className="thread-header-spacer" />
          <button type="button" className="button button-quiet" onClick={props.onClose}>
            {t("rollback.cancel")}
          </button>
          <button
            type="submit"
            className="button"
            disabled={!label.trim() || !prompt.trim() || !projectId}
          >
            {t("schedules.save")}
          </button>
        </div>
      </form>
    </Dialog>
  );
}

/** Each task can be run from the palette as "Run scheduled task: …" (S71). */
function PaletteEntry(props: { schedule: ScheduleView; run(): void }) {
  useAction(`schedule.${props.schedule.id}`, props.run, {
    label: t("action.runSchedule", { label: props.schedule.label }),
    keywords: props.schedule.prompt.slice(0, 200),
  });
  return null;
}

function ScheduleRow(props: {
  schedule: ScheduleView;
  admin: boolean;
  canRun: boolean;
  onEdit(): void;
}) {
  const client = useClient();
  const { schedule } = props;
  const project = useShell((s) => s.projects[schedule.projectId]);
  const target = useShell((s) => (schedule.threadId ? s.threads[schedule.threadId] : null));
  const last = useShell((s) => (schedule.lastThreadId ? s.threads[schedule.lastThreadId] : null));
  const [problem, setProblem] = useState<string | null>(null);
  const runNow = async () => {
    setProblem(null);
    const result = await client.command("schedule.runNow", { scheduleId: schedule.id });
    if (result.status === "rejected") {
      setProblem(result.error.message || errorText(result.error.code));
    }
  };
  const toggle = async (enabled: boolean) => {
    setProblem(null);
    const result = await client.command("schedule.setEnabled", {
      scheduleId: schedule.id,
      enabled,
    });
    if (result.status === "rejected") {
      setProblem(result.error.message || errorText(result.error.code));
    }
  };
  return (
    <li className="account-row schedule-row">
      {props.canRun && <PaletteEntry schedule={schedule} run={() => void runNow()} />}
      <label className="setting-toggle schedule-toggle">
        <input
          type="checkbox"
          checked={schedule.enabled}
          disabled={!props.admin}
          aria-label={t("schedules.enabled", { label: schedule.label })}
          onChange={(e) => void toggle(e.target.checked)}
        />
      </label>
      <div className="schedule-main">
        <span className="account-title">{schedule.label}</span>
        <span className="small muted">
          {describe(schedule)} · {project?.name ?? "?"} ·{" "}
          {schedule.threadId
            ? t("schedules.intoThread", { title: target?.title ?? "?" })
            : t("schedules.newThreadEachTime")}
        </span>
        <span className="small">
          {schedule.nextRunAt !== null
            ? t("schedules.next", { when: formatReset(schedule.nextRunAt) })
            : t("schedules.off")}
          {schedule.lastRunAt !== null && (
            <>
              {" · "}
              {t("schedules.last", { when: formatReset(schedule.lastRunAt) })}
              {last && (
                <>
                  {" · "}
                  <Link
                    to="/thread/$threadId"
                    params={{ threadId: last.id }}
                    className="link-button small"
                  >
                    {t("schedules.openLast")}
                  </Link>
                </>
              )}
            </>
          )}
        </span>
        {schedule.lastError && (
          <span className="field-error small">
            {t("schedules.lastFailed", { reason: errorText(schedule.lastError) })}
          </span>
        )}
        {problem && (
          <span className="field-error small" role="alert">
            {problem}
          </span>
        )}
      </div>
      <span className="schedule-buttons">
        {props.canRun && (
          <button type="button" className="button button-small" onClick={() => void runNow()}>
            {t("schedules.runNow")}
          </button>
        )}
        {props.admin && (
          <button type="button" className="button button-small button-quiet" onClick={props.onEdit}>
            {t("schedules.edit")}
          </button>
        )}
      </span>
    </li>
  );
}

/**
 * Scheduled tasks (M8): prompts the server sends on a schedule, into a thread or a new thread
 * each time. They run whether or not any client is open.
 */
export function SchedulesPage() {
  const admin = useCan("admin");
  const canRun = useCan("run");
  const all = useShell((s) => s.schedules);
  const hasProjects = useShell((s) => Object.keys(s.projects).length > 0);
  const schedules = useMemo(
    () => Object.values(all).sort((a, b) => a.createdAt - b.createdAt),
    [all],
  );
  const [editing, setEditing] = useState<ScheduleView | "new" | null>(null);
  useAction("schedules.new", () => setEditing("new"), { enabled: admin && hasProjects });
  return (
    <div className="settings-page">
      <header className="thread-header">
        <h1 className="thread-heading">{t("schedules.title")}</h1>
        <span className="thread-header-spacer" />
        {admin && (
          <button
            type="button"
            className="button button-small"
            disabled={!hasProjects}
            onClick={() => setEditing("new")}
          >
            {t("schedules.new")}
          </button>
        )}
      </header>
      <div className="settings-body">
        <p className="small muted">{t("schedules.intro")}</p>
        {schedules.length === 0 ? (
          <p className="muted">{hasProjects ? t("schedules.empty") : t("schedules.noProjects")}</p>
        ) : (
          <ul className="account-list">
            {schedules.map((s) => (
              <ScheduleRow
                key={s.id}
                schedule={s}
                admin={admin}
                canRun={canRun}
                onEdit={() => setEditing(s)}
              />
            ))}
          </ul>
        )}
      </div>
      {editing && (
        <ScheduleDialog
          schedule={editing === "new" ? null : editing}
          onClose={() => setEditing(null)}
        />
      )}
    </div>
  );
}
