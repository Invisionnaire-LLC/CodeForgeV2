import { ServiceCallError } from "@codeforge/client-runtime";
import {
  ACCOUNT_LOGOS,
  type AccountEnvironment,
  type AccountLogo,
  acpAgent,
  acpAgentId,
  type InstanceView,
  type ModelCatalog,
} from "@codeforge/contracts";
import { Link, useNavigate, useParams } from "@tanstack/react-router";
import { type FormEvent, type ReactNode, useEffect, useState } from "react";
import { useCan, useClient, useShell } from "../../client.tsx";
import { errorText, t } from "../../i18n/t.ts";
import { AccountIcon } from "../AccountIcon.tsx";
import { LimitMeters } from "../UsageLimits.tsx";
import { AccountConnectors } from "./AccountConnectors.tsx";
import { AccountModels } from "./AccountModels.tsx";
import { Identity, InstallHint, launchLine, SetupDialog, statusText } from "./AccountsPage.tsx";
import { AccountVariables } from "./AccountVariables.tsx";
import { accountStatus } from "./accountStatus.ts";
import { type VariableRow, variableEntries, variableRows } from "./accountVariables.ts";
import { type MarkDraft, MarkField } from "./MarkField.tsx";
import { SettingRow, SettingsFrame, SettingsSection } from "./settingRow.tsx";

type Outcome = { status?: string; error?: { code: string; message: string } } | null;

/** The text of a rejected command or a failed call, or null when it went through. */
async function failure(run: () => Promise<unknown>): Promise<string | null> {
  try {
    const result = (await run()) as Outcome;
    return result?.status === "rejected" && result.error
      ? result.error.message || errorText(result.error.code)
      : null;
  } catch (e) {
    return errorText(e instanceof ServiceCallError ? e.code : "internal");
  }
}

/** What Refresh models found: a gateway's own list, or the account's catalog and its source. */
const refreshedText = (instance: InstanceView, catalog: ModelCatalog) =>
  instance.gateway
    ? t("accounts.refreshedGateway", { count: catalog.models.length })
    : t("accounts.modelCount", {
        count: catalog.models.length,
        source: t(`accounts.source.${catalog.source}`),
      });

/** Arguments are edited one per line, so none needs quoting. */
const lines = (text: string) =>
  text
    .split("\n")
    .map((a) => a.trim())
    .filter(Boolean);

/** A row whose control sits under its name, for controls wider than a row's right side. */
function StackedRow(props: { title: ReactNode; hint?: string; children: ReactNode }) {
  return (
    <li className="settings-row" style={{ flexDirection: "column", alignItems: "stretch" }}>
      <span className="settings-row-text">
        <span className="settings-row-title">{props.title}</span>
        {props.hint && <span className="small muted setting-hint">{props.hint}</span>}
      </span>
      {props.children}
    </li>
  );
}

/**
 * One account's own page (decision 279): its status first, then its name and look, its models,
 * how its CLI runs, and for Claude its connectors. Each setting saves as it changes, except the
 * runtime ones, which go together with Save.
 */
export function AccountPage() {
  const { instanceId } = useParams({ strict: false }) as { instanceId?: string };
  const instance = useShell((s) => s.instances.find((i) => i.id === instanceId));
  const client = useClient();
  const navigate = useNavigate();
  const back = (
    <Link to="/settings/accounts" className="link-button" style={{ padding: 0 }}>
      {t("accounts.title")}
    </Link>
  );
  if (!instance) {
    return (
      <SettingsFrame title={t("accounts.title")}>
        <p className="muted">{t("accounts.gone")}</p>
      </SettingsFrame>
    );
  }
  return (
    <SettingsFrame
      title={instance.label}
      parent={back}
      actions={
        instance.kind !== "replay" && (
          <button
            type="button"
            className="button button-small button-danger"
            onClick={async () => {
              if (!window.confirm(t("accounts.removeConfirm", { account: instance.label }))) return;
              const problem = await failure(() =>
                client.command("instance.remove", { instanceId: instance.id }),
              );
              if (problem) window.alert(problem);
              else void navigate({ to: "/settings/accounts" });
            }}
          >
            {t("accounts.remove")}
          </button>
        )
      }
    >
      <AccountStatusSection instance={instance} />
      <AccountGeneralSection key={`general:${instance.id}`} instance={instance} />
      <AccountModels instance={instance} refresh={<RefreshModels instance={instance} />} />
      {instance.kind !== "replay" && (
        <AccountRuntimeSection key={runtimeKey(instance)} instance={instance} />
      )}
      {instance.kind === "claude" && <AccountConnectors instance={instance} />}
    </SettingsFrame>
  );
}

/** Status, who it signs in as or the gateway it talks to, its CLI, its limits, and sign-in. */
function AccountStatusSection(props: { instance: InstanceView }) {
  const { instance } = props;
  const client = useClient();
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [setup, setSetup] = useState(false);
  const acp = acpAgentId(instance.kind) !== null;
  const signIn = instance.kind !== "replay";
  const { tone } = accountStatus(instance);
  const check = async () => {
    setBusy(true);
    setProblem(await failure(() => client.call("instance.checkAuth", { instanceId: instance.id })));
    setBusy(false);
  };
  return (
    <>
      <SettingsSection title={t("accounts.status")}>
        <SettingRow
          title={
            <span className="account-title">
              <AccountIcon account={instance} size={20} always />
              {instance.label}
            </span>
          }
          hint={!instance.available && instance.detail ? instance.detail : undefined}
        >
          <span className="account-title">
            <span className={`chip account-status account-${tone}`}>{statusText(instance)}</span>
            {signIn && (instance.available || acp) && (
              <button
                type="button"
                className="button button-small"
                disabled={busy}
                onClick={() => void check()}
              >
                {busy ? t("git.working") : t("accounts.checkAuth")}
              </button>
            )}
            {signIn && instance.available && !instance.gateway && (
              <button type="button" className="button button-small" onClick={() => setSetup(true)}>
                {t("accounts.setup")}
              </button>
            )}
          </span>
        </SettingRow>
        {signIn && !acp && (
          <SettingRow title={instance.gateway ? t("accounts.gateway") : t("accounts.identity")}>
            {instance.gateway ? (
              <code>{instance.gateway}</code>
            ) : (
              <Identity value={instance.identity} />
            )}
          </SettingRow>
        )}
        <SettingRow
          title={acp ? t("accounts.agentVersion") : t("accounts.cli")}
          hint={acp ? launchLine(instance) : (instance.binaryPath ?? undefined)}
        >
          <span className="muted">{instance.cliVersion ?? "—"}</span>
        </SettingRow>
        {instance.limits.length > 0 && (
          <StackedRow title={t("limits.label")}>
            <LimitMeters instance={instance} />
          </StackedRow>
        )}
      </SettingsSection>
      {acp && !instance.available && <InstallHint kind={instance.kind} />}
      {problem && <p className="field-error small">{problem}</p>}
      {setup && <SetupDialog instance={instance} onClose={() => setSetup(false)} />}
    </>
  );
}

/** Refresh models, with what it found below the Models section's title. */
function RefreshModels(props: { instance: InstanceView }) {
  const { instance } = props;
  const client = useClient();
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  if (acpAgentId(instance.kind) !== null || instance.kind === "replay" || !instance.available)
    return null;
  return (
    <>
      {note && <span className="small muted">{note}</span>}
      <button
        type="button"
        className="button button-small"
        disabled={busy}
        onClick={async () => {
          setBusy(true);
          setNote(null);
          try {
            const catalog = (await client.call("instance.refreshCatalog", {
              instanceId: instance.id,
            })) as ModelCatalog | null;
            if (catalog) setNote(refreshedText(instance, catalog));
          } catch (e) {
            setNote(errorText(e instanceof ServiceCallError ? e.code : "internal"));
          }
          setBusy(false);
        }}
      >
        {busy ? t("git.working") : t("accounts.refreshModels")}
      </button>
    </>
  );
}

/** Name, on or off, logo, colour and mark: each saves as it changes. */
function AccountGeneralSection(props: { instance: InstanceView }) {
  const { instance } = props;
  const client = useClient();
  const admin = useCan("admin");
  const [label, setLabel] = useState(instance.label);
  const [accent, setAccent] = useState(instance.accentColor);
  const [mark, setMark] = useState<MarkDraft>(instance.mark);
  const [problem, setProblem] = useState<string | null>(null);
  const save = async (change: {
    label?: string;
    enabled?: boolean;
    logo?: AccountLogo | null;
    accentColor?: string | null;
    mark?: InstanceView["mark"];
  }) => {
    const { enabled, ...rest } = change;
    setProblem(
      await failure(() =>
        enabled === undefined
          ? client.command("instance.update", { instanceId: instance.id, ...rest })
          : client.command("instance.setEnabled", { instanceId: instance.id, enabled }),
      ),
    );
  };
  const saveLabel = () => {
    const next = label.trim();
    if (next && next !== instance.label) void save({ label: next });
    else setLabel(instance.label);
  };
  return (
    <>
      <SettingsSection title={t("accounts.general")}>
        <SettingRow title={t("accounts.name")}>
          <input
            className="input input-small"
            value={label}
            disabled={!admin}
            aria-label={t("accounts.name")}
            onChange={(e) => setLabel(e.target.value)}
            onBlur={saveLabel}
            onKeyDown={(e) => {
              if (e.key === "Enter") e.currentTarget.blur();
            }}
          />
        </SettingRow>
        <SettingRow title={t("accounts.on")} hint={t("accounts.onHint")}>
          <input
            type="checkbox"
            role="switch"
            className="switch"
            checked={instance.enabled}
            aria-checked={instance.enabled}
            disabled={!admin}
            aria-label={t("accounts.on")}
            onChange={(e) => void save({ enabled: e.target.checked })}
          />
        </SettingRow>
        <SettingRow title={t("accounts.logo")} info={t("accounts.logoHint")}>
          <select
            className="input input-small"
            value={instance.logo ?? ""}
            disabled={!admin}
            aria-label={t("accounts.logo")}
            onChange={(e) => void save({ logo: (e.target.value || null) as AccountLogo | null })}
          >
            <option value="">{t("accounts.logo.agent")}</option>
            {ACCOUNT_LOGOS.map((name) => (
              <option key={name} value={name}>
                {t(`accounts.logo.${name}`)}
              </option>
            ))}
          </select>
        </SettingRow>
        <SettingRow title={t("accounts.accent")}>
          <span className="account-title">
            <input
              type="color"
              aria-label={t("accounts.accent")}
              value={accent ?? "#7c8cff"}
              disabled={!admin}
              onChange={(e) => setAccent(e.target.value)}
              onBlur={() => {
                if (accent !== instance.accentColor) void save({ accentColor: accent });
              }}
            />
            {instance.accentColor && (
              <button
                type="button"
                className="link-button small"
                disabled={!admin}
                onClick={() => {
                  setAccent(null);
                  void save({ accentColor: null });
                }}
              >
                {t("accounts.noAccent")}
              </button>
            )}
          </span>
        </SettingRow>
        <StackedRow title="">
          <MarkField
            account={{ ...instance, accentColor: accent }}
            value={mark}
            onChange={(next) => {
              setMark(next);
              if (next !== "invalid" && admin) void save({ mark: next });
            }}
          />
        </StackedRow>
      </SettingsSection>
      {problem && <p className="field-error small">{problem}</p>}
    </>
  );
}

/** What the runtime form edits, so it starts over when the server changes one of them. */
const runtimeKey = (i: InstanceView) =>
  JSON.stringify([i.id, i.homeDir, i.binaryPath, i.launchArgs, i.envAllowlist]);

/**
 * How the account's CLI runs: its folder, its command, the environment it sees and its own
 * variables. These change together, with Save, since a CLI restarts on them.
 */
function AccountRuntimeSection(props: { instance: InstanceView }) {
  const { instance } = props;
  const client = useClient();
  const admin = useCan("admin");
  const acp = acpAgentId(instance.kind) !== null;
  const [home, setHome] = useState(instance.homeDir ?? "");
  const [binary, setBinary] = useState(instance.binaryPath ?? "");
  const [args, setArgs] = useState((instance.launchArgs ?? []).join("\n"));
  const [allowlist, setAllowlist] = useState((instance.envAllowlist ?? []).join(", "));
  // Read from the server, which never sends a secret's value (decision 274).
  const [variables, setVariables] = useState<VariableRow[] | null>(null);
  const [variablesEdited, setVariablesEdited] = useState(false);
  const [dirty, setDirty] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  useEffect(() => {
    let live = true;
    client.call("instance.environment", { instanceId: instance.id }).then(
      (r) => {
        if (live) setVariables(variableRows((r as AccountEnvironment).entries));
      },
      () => {
        if (live) setVariables([]);
      },
    );
    return () => {
      live = false;
    };
  }, [client, instance.id]);
  const edit =
    <T,>(set: (value: T) => void) =>
    (value: T) => {
      set(value);
      setDirty(true);
      setSaved(false);
    };
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setProblem(null);
    if (variables && variablesEdited) {
      const failed = await failure(() =>
        client.call("instance.setEnvironment", {
          instanceId: instance.id,
          entries: variableEntries(variables),
        }),
      );
      if (failed) {
        setProblem(failed);
        return;
      }
    }
    const names = allowlist
      .split(/[\s,]+/)
      .map((n) => n.trim())
      .filter(Boolean);
    const failed = await failure(() =>
      client.command("instance.update", {
        instanceId: instance.id,
        ...(acp ? { launchArgs: lines(args) } : { homeDir: home.trim() }),
        binaryPath: binary.trim(),
        envAllowlist: names.length > 0 ? names : null,
      }),
    );
    setProblem(failed);
    if (!failed) {
      setDirty(false);
      setVariablesEdited(false);
      setSaved(true);
    }
  };
  return (
    <form onSubmit={(e) => void submit(e)}>
      <SettingsSection
        title={t("accounts.runtime")}
        actions={
          <>
            {saved && <span className="small muted">{t("accounts.saved")}</span>}
            <button
              type="submit"
              className="button button-small button-primary"
              disabled={!admin || !dirty}
            >
              {t("accounts.save")}
            </button>
          </>
        }
      >
        {!acp && (
          <SettingRow title={t("accounts.home")} info={t("accounts.homeHint")}>
            <input
              className="input input-small"
              value={home}
              disabled={!admin}
              placeholder={t("accounts.defaultHome")}
              aria-label={t("accounts.home")}
              onChange={(e) => edit(setHome)(e.target.value)}
            />
          </SettingRow>
        )}
        <SettingRow title={acp ? t("accounts.agentCommand") : t("accounts.binaryPath")}>
          <input
            className="input input-small"
            value={binary}
            disabled={!admin}
            placeholder={acpAgent(instance.kind)?.command ?? t("accounts.binaryPathDefault")}
            aria-label={acp ? t("accounts.agentCommand") : t("accounts.binaryPath")}
            onChange={(e) => edit(setBinary)(e.target.value)}
          />
        </SettingRow>
        {acp && (
          <StackedRow title={t("accounts.agentArgs")} hint={t("accounts.agentArgsHint")}>
            <textarea
              className="input"
              rows={2}
              value={args}
              disabled={!admin}
              placeholder={acpAgent(instance.kind)?.args.join("\n")}
              aria-label={t("accounts.agentArgs")}
              onChange={(e) => edit(setArgs)(e.target.value)}
            />
          </StackedRow>
        )}
        <SettingRow title={t("accounts.envAllowlist")} info={t("accounts.envAllowlistHint")}>
          <input
            className="input input-small"
            value={allowlist}
            disabled={!admin}
            spellCheck={false}
            placeholder={t("accounts.envAllowlistShort")}
            aria-label={t("accounts.envAllowlist")}
            onChange={(e) => edit(setAllowlist)(e.target.value)}
          />
        </SettingRow>
        {variables && (
          <StackedRow title="">
            <AccountVariables
              rows={variables}
              onChange={(rows) => {
                edit(setVariables)(rows);
                setVariablesEdited(true);
              }}
            />
          </StackedRow>
        )}
      </SettingsSection>
      {problem && <p className="field-error small">{problem}</p>}
    </form>
  );
}
