import type {
  InstanceId,
  ProjectId,
  ScheduleRecurrence,
  ScheduleView,
  ThreadId,
} from "@codeforge/contracts";
import { Link } from "@tanstack/react-router";
import { type FormEvent, useMemo, useState } from "react";
import { Button, buttonVariants } from "~/components/ui/button.tsx";
import { Dialog, DialogTitle } from "~/components/ui/dialog.tsx";
import {
  FieldActions,
  FieldError,
  FieldGroup,
  FieldLabel,
  FieldToggle,
} from "~/components/ui/field.tsx";
import { Input, NativeSelect, Textarea } from "~/components/ui/input.tsx";
import { Item, ItemGroup, ItemTitle } from "~/components/ui/item.tsx";
import { PageHeader, PageTitle } from "~/components/ui/page-header.tsx";
import { useCan, useClient, useShell } from "../client.tsx";
import { useAction } from "../commands/registry.ts";
import { errorText, t } from "../i18n/t.ts";
import { projectLabel } from "./projectLabel.ts";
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
    <Dialog onClose={props.onClose}>
      <DialogTitle>
        {schedule ? t("schedules.editTitle", { label: schedule.label }) : t("schedules.new")}
      </DialogTitle>
      <FieldGroup as="form" onSubmit={(e) => void submit(e)}>
        <FieldLabel>
          {t("schedules.label")}
          <Input
            value={label}
            placeholder={t("schedules.labelPlaceholder")}
            onChange={(e) => setLabel(e.target.value)}
          />
        </FieldLabel>
        <FieldLabel>
          {t("schedules.project")}
          <NativeSelect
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
          </NativeSelect>
        </FieldLabel>
        <FieldLabel>
          {t("schedules.sendTo")}
          <NativeSelect
            value={threadId}
            onChange={(e) => setThreadId(e.target.value as ThreadId | "")}
          >
            <option value="">{t("schedules.newThreadEachTime")}</option>
            {threads.map((th) => (
              <option key={th.id} value={th.id}>
                {th.title}
              </option>
            ))}
          </NativeSelect>
        </FieldLabel>
        {!threadId && (
          <FieldLabel>
            {t("schedules.account")}
            <NativeSelect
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
            </NativeSelect>
          </FieldLabel>
        )}
        <FieldLabel>
          {t("schedules.prompt")}
          <Textarea rows={4} value={prompt} onChange={(e) => setPrompt(e.target.value)} />
        </FieldLabel>
        <FieldLabel>
          {t("schedules.when")}
          <NativeSelect value={kind} onChange={(e) => setKind(e.target.value as Kind)}>
            <option value="daily">{t("schedules.kind.daily")}</option>
            <option value="interval">{t("schedules.kind.interval")}</option>
            <option value="once">{t("schedules.kind.once")}</option>
          </NativeSelect>
        </FieldLabel>
        {kind === "once" && (
          <FieldLabel>
            {t("schedules.at")}
            <Input type="datetime-local" value={at} onChange={(e) => setAt(e.target.value)} />
          </FieldLabel>
        )}
        {kind === "interval" && (
          <div className="flex gap-2 items-end">
            <FieldLabel>
              {t("schedules.every")}
              <Input
                type="number"
                min={1}
                value={every}
                onChange={(e) => setEvery(e.target.value)}
              />
            </FieldLabel>
            <NativeSelect
              aria-label={t("schedules.unit")}
              value={unit}
              onChange={(e) => setUnit(e.target.value as "minutes" | "hours")}
            >
              <option value="minutes">{t("schedules.unit.minutes")}</option>
              <option value="hours">{t("schedules.unit.hours")}</option>
            </NativeSelect>
          </div>
        )}
        {kind === "daily" && (
          <>
            <FieldLabel>
              {t("schedules.time")}
              <Input type="time" value={time} onChange={(e) => setTime(e.target.value)} />
            </FieldLabel>
            <fieldset className="border-0 m-0 p-0 flex flex-wrap gap-y-1 gap-x-3">
              <FieldLabel as="legend">{t("schedules.days")}</FieldLabel>
              {DAYS.map((d) => (
                <label key={d} className="flex gap-1 items-center cursor-pointer">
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
        <p className="text-[12px] text-muted-foreground">
          {t("schedules.zoneNote", { zone: localZone() })}
        </p>
        {error && <FieldError>{error}</FieldError>}
        <FieldActions>
          {schedule && (
            <Button type="button" variant="destructive" size="sm" onClick={() => void remove()}>
              {t("schedules.delete")}
            </Button>
          )}
          <span className="flex-1" />
          <Button type="button" variant="quiet" onClick={props.onClose}>
            {t("rollback.cancel")}
          </Button>
          <Button type="submit" disabled={!label.trim() || !prompt.trim() || !projectId}>
            {t("schedules.save")}
          </Button>
        </FieldActions>
      </FieldGroup>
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
    <Item className="justify-start items-start">
      {props.canRun && <PaletteEntry schedule={schedule} run={() => void runNow()} />}
      <FieldToggle className="schedule-toggle">
        <input
          type="checkbox"
          checked={schedule.enabled}
          disabled={!props.admin}
          aria-label={t("schedules.enabled", { label: schedule.label })}
          onChange={(e) => void toggle(e.target.checked)}
        />
      </FieldToggle>
      <div className="flex flex-col gap-[3px] flex-1 min-w-0">
        <ItemTitle as="span">{schedule.label}</ItemTitle>
        <span className="text-[12px] text-muted-foreground">
          {describe(schedule)} · {project ? projectLabel(project) : "?"} ·{" "}
          {schedule.threadId
            ? t("schedules.intoThread", { title: target?.title ?? "?" })
            : t("schedules.newThreadEachTime")}
        </span>
        <span className="text-[12px]">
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
                    className={buttonVariants({ variant: "link", size: "sm" })}
                  >
                    {t("schedules.openLast")}
                  </Link>
                </>
              )}
            </>
          )}
        </span>
        {schedule.lastError && (
          <FieldError as="span">
            {t("schedules.lastFailed", { reason: errorText(schedule.lastError) })}
          </FieldError>
        )}
        {problem && (
          <FieldError as="span" role="alert">
            {problem}
          </FieldError>
        )}
      </div>
      <span className="flex gap-1.5 shrink-0">
        {props.canRun && (
          <Button type="button" size="sm" onClick={() => void runNow()}>
            {t("schedules.runNow")}
          </Button>
        )}
        {props.admin && (
          <Button type="button" variant="quiet" size="sm" onClick={props.onEdit}>
            {t("schedules.edit")}
          </Button>
        )}
      </span>
    </Item>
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
    <div className="flex flex-col w-full min-h-0">
      <PageHeader>
        <PageTitle>{t("schedules.title")}</PageTitle>
        <span className="flex-1" />
        {admin && (
          <Button type="button" size="sm" disabled={!hasProjects} onClick={() => setEditing("new")}>
            {t("schedules.new")}
          </Button>
        )}
      </PageHeader>
      <div className="overflow-auto py-4 px-5 max-w-225">
        <p className="text-[12px] text-muted-foreground">{t("schedules.intro")}</p>
        {schedules.length === 0 ? (
          <p className="text-muted-foreground">
            {hasProjects ? t("schedules.empty") : t("schedules.noProjects")}
          </p>
        ) : (
          <ItemGroup>
            {schedules.map((s) => (
              <ScheduleRow
                key={s.id}
                schedule={s}
                admin={admin}
                canRun={canRun}
                onEdit={() => setEditing(s)}
              />
            ))}
          </ItemGroup>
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
