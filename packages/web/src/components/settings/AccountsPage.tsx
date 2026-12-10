import { ServiceCallError } from "@codeforge/client-runtime";
import {
  ACP_AGENTS,
  ACP_CUSTOM,
  type AccountEnvironment,
  acpAgent,
  acpAgentId,
  acpKind,
  type InstanceSetup,
  type InstanceView,
  type ModelCatalog,
} from "@codeforge/contracts";
import { type FormEvent, lazy, Suspense, useEffect, useState } from "react";
import { useClient, useShell } from "../../client.tsx";
import { errorText, t } from "../../i18n/t.ts";
import { ProviderIcon } from "../../icons/ProviderIcon.tsx";
import { AccountIcon } from "../AccountIcon.tsx";
import { Dialog } from "../Dialog.tsx";
import { LimitMeters } from "../UsageLimits.tsx";
import { AccountVariables } from "./AccountVariables.tsx";
import { accountStatus } from "./accountStatus.ts";
import { type VariableRow, variableEntries, variableRows } from "./accountVariables.ts";
import { KINDS, kindLabel } from "./kinds.ts";
import { type MarkDraft, MarkField } from "./MarkField.tsx";

// Every Settings page and Schedules load on demand from this chunk, so they are one file of the
// desktop package, whose file budget counts the web client's files (decisions 258, 270).
export { SchedulesPage } from "../SchedulesPage.tsx";
export { AppearancePage } from "./AppearancePage.tsx";
export { DevicesPage } from "./DevicesPage.tsx";
export { GeneralPage } from "./GeneralPage.tsx";
export { KeybindingsPage } from "./KeybindingsPage.tsx";
export { ThreadsPage } from "./ThreadsPage.tsx";

const TerminalPane = lazy(() =>
  import("../workspace/TerminalDrawer.tsx").then((m) => ({ default: m.TerminalPane })),
);

/** Arguments are edited one per line, so none needs quoting. */
const argLines = (text: string) =>
  text
    .split("\n")
    .map((a) => a.trim())
    .filter(Boolean);

/** The command an ACP account runs, as one line for reading. */
export function launchLine(
  instance: Pick<InstanceView, "kind" | "binaryPath" | "launchArgs">,
): string {
  const agent = acpAgent(instance.kind);
  const command = instance.binaryPath ?? agent?.command ?? "";
  const args = instance.launchArgs ?? agent?.args ?? [];
  return [command, ...args].join(" ");
}

/** Where to get a known agent, shown when adding it and while it is not found. */
function InstallHint(props: { kind: string }) {
  const agent = acpAgent(props.kind);
  if (!agent) return null;
  return (
    <p className="small muted">
      {agent.install ? (
        <>
          {t("accounts.agentInstall")} <code>{agent.install}</code>{" "}
        </>
      ) : null}
      <a href={agent.url} target="_blank" rel="noreferrer">
        {t("accounts.agentDocs")}
      </a>
    </p>
  );
}

/** The identity stays masked until clicked (05, set up). */
/** Who an account signs in as, or for a gateway account the gateway it talks to (decision 276). */
export function IdentityFact(props: { instance: InstanceView }) {
  const { instance } = props;
  return instance.gateway ? (
    <>
      <dt>{t("accounts.gateway")}</dt>
      <dd>
        <code>{instance.gateway}</code>
      </dd>
    </>
  ) : (
    <>
      <dt>{t("accounts.identity")}</dt>
      <dd>
        <Identity value={instance.identity} />
      </dd>
    </>
  );
}

/** What Refresh models found: a gateway's own list, or the account's catalog and its source. */
const refreshedText = (instance: InstanceView, catalog: ModelCatalog) =>
  instance.gateway
    ? t("accounts.refreshedGateway", { count: catalog.models.length })
    : t("accounts.modelCount", {
        count: catalog.models.length,
        source: t(`accounts.source.${catalog.source}`),
      });

export function Identity(props: { value: string | null }) {
  const [shown, setShown] = useState(false);
  if (!props.value) return <span className="muted">—</span>;
  return shown ? (
    <span>{props.value}</span>
  ) : (
    <button type="button" className="link-button" onClick={() => setShown(true)}>
      {t("accounts.showIdentity")}
    </button>
  );
}

/**
 * An account's sign-in terminal: the server's home with this account's environment and the login
 * command typed but not run. Where no terminal can open, the command to run by hand. When it goes,
 * the terminal is closed (its scrollback may hold codes) and sign-in is checked passively (S41).
 */
export function SignInTerminal(props: { instanceId: string }) {
  const client = useClient();
  const [setup, setSetup] = useState<InstanceSetup | null>(null);
  const [error, setError] = useState<string | null>(null);
  const { instanceId } = props;
  useEffect(() => {
    let live = true;
    let terminalId: string | null = null;
    const discard = (id: string) =>
      void client.call("terminal.kill", { terminalId: id }).catch(() => {});
    client.call("instance.startSetup", { instanceId }).then(
      (result) => {
        const started = result as InstanceSetup;
        if (!live) {
          if (started.terminal) discard(started.terminal.id);
          return;
        }
        terminalId = started.terminal?.id ?? null;
        setSetup(started);
      },
      (e: unknown) => {
        if (live) setError(errorText(e instanceof ServiceCallError ? e.code : "internal"));
      },
    );
    return () => {
      live = false;
      if (terminalId) discard(terminalId);
      void client.call("instance.checkAuth", { instanceId }).catch(() => {});
    };
  }, [client, instanceId]);
  return (
    <>
      {error && <p className="field-error small">{error}</p>}
      {setup && !setup.terminal && (
        <>
          <p className="small">{t("accounts.setupManual")}</p>
          <pre className="tool-output">
            {Object.entries(setup.env)
              .map(([k, v]) => `$env:${k} = "${v}"`)
              .concat(setup.command)
              .join("\n")}
          </pre>
        </>
      )}
      {setup?.terminal && (
        <div className="setup-terminal">
          <Suspense fallback={null}>
            <TerminalPane terminalId={setup.terminal.id} visible />
          </Suspense>
        </div>
      )}
    </>
  );
}

function SetupDialog(props: { instance: InstanceView; onClose(): void }) {
  const { instance, onClose } = props;
  return (
    <Dialog title={t("accounts.setupTitle", { account: instance.label })} onClose={onClose} wide>
      <p className="small">{t("accounts.setupBody")}</p>
      <SignInTerminal instanceId={instance.id} />
      <div className="form-actions">
        <button type="button" className="button button-primary" onClick={onClose}>
          {t("accounts.setupDone")}
        </button>
      </div>
    </Dialog>
  );
}

function AddAccount(props: { onDone(): void }) {
  const client = useClient();
  const instances = useShell((s) => s.instances);
  const [kind, setKind] = useState<string>("claude");
  const [name, setName] = useState("Work");
  const [home, setHome] = useState("");
  const [command, setCommand] = useState("");
  const [args, setArgs] = useState("");
  const [error, setError] = useState<string | null>(null);
  const acp = acpAgentId(kind) !== null;
  const custom = acpAgentId(kind) === ACP_CUSTOM;
  const label = acp
    ? [kindLabel(kind), name.trim()].filter(Boolean).join(" ")
    : `${kindLabel(kind)} ${name.trim() || "Personal"}`;
  useEffect(() => {
    // ACP agents keep their own state; only the first-party CLIs take a config folder.
    if (acpAgentId(kind) !== null) return;
    let live = true;
    const label = name.trim() || "Personal";
    client.call("instance.proposeHome", { kind, label }).then(
      (r) => {
        if (live) setHome((r as { homeDir: string }).homeDir);
      },
      () => {},
    );
    return () => {
      live = false;
    };
  }, [client, kind, name]);
  const submit = async (event: FormEvent) => {
    event.preventDefault();
    // A second account of a provider needs a name of its own (decision 251).
    if (!name.trim() && instances.some((i) => i.kind === kind)) {
      setError(t("accounts.nameRequired", { provider: kindLabel(kind) }));
      return;
    }
    const result = await client.command(
      "instance.add",
      acp
        ? {
            kind,
            label,
            ...(custom ? { binaryPath: command.trim(), launchArgs: argLines(args) } : {}),
          }
        : { kind, label, homeDir: home },
    );
    if (result.status === "rejected") setError(errorText(result.error.code));
    else props.onDone();
  };
  return (
    <form className="card-section" onSubmit={(e) => void submit(e)}>
      <h3 className="section-title">{t("accounts.add")}</h3>
      <div className="form-grid">
        <label className="field-label">
          {t("accounts.kind")}
          <span className="kind-select">
            <ProviderIcon kind={kind} size={18} />
            <select
              className="input"
              value={kind}
              onChange={(e) => {
                setKind(e.target.value);
                if (acpAgentId(e.target.value) !== null && name === "Work") setName("");
              }}
            >
              <optgroup label={t("accounts.groupProviders")}>
                {KINDS.map((k) => (
                  <option key={k.kind} value={k.kind}>
                    {k.label}
                  </option>
                ))}
              </optgroup>
              <optgroup label={t("accounts.groupAcp")}>
                {ACP_AGENTS.map((a) => (
                  <option key={a.id} value={acpKind(a.id)}>
                    {a.label}
                  </option>
                ))}
                <option value={acpKind(ACP_CUSTOM)}>{t("accounts.acpCustom")}</option>
              </optgroup>
            </select>
          </span>
        </label>
        <label className="field-label">
          {t("accounts.name")}
          <input className="input" value={name} onChange={(e) => setName(e.target.value)} />
        </label>
        {!acp && (
          <label className="field-label form-wide">
            {t("accounts.home")}
            <input className="input" value={home} onChange={(e) => setHome(e.target.value)} />
            <span className="field-hint">{t("accounts.homeHint")}</span>
          </label>
        )}
        {acp && !custom && (
          <div className="field-label form-wide">
            {t("accounts.agentStarts")}
            <div>
              <code>{launchLine({ kind, binaryPath: null, launchArgs: null })}</code>
            </div>
            <InstallHint kind={kind} />
          </div>
        )}
        {custom && (
          <>
            <label className="field-label form-wide">
              {t("accounts.agentCommand")}
              <input
                className="input"
                value={command}
                required
                onChange={(e) => setCommand(e.target.value)}
              />
              <span className="field-hint">{t("accounts.agentCommandHint")}</span>
            </label>
            <label className="field-label form-wide">
              {t("accounts.agentArgs")}
              <textarea
                className="input"
                rows={2}
                value={args}
                onChange={(e) => setArgs(e.target.value)}
              />
              <span className="field-hint">{t("accounts.agentArgsHint")}</span>
            </label>
          </>
        )}
      </div>
      {error && <p className="field-error small">{error}</p>}
      <div className="form-actions">
        <button type="button" className="button button-quiet" onClick={props.onDone}>
          {t("addProject.cancel")}
        </button>
        <button type="submit" className="button button-primary">
          {t("accounts.addSubmit", { label })}
        </button>
      </div>
    </form>
  );
}

/** The account's state in words: off, why it is unavailable, ready, or how its sign-in stands. */
export function statusText(instance: InstanceView): string {
  const { state } = accountStatus(instance);
  if (state === "off") return t("accounts.disabled");
  if (state === "unavailable") return instance.detail ?? t("accounts.unavailable");
  if (state === "ready") return t("accounts.ready");
  return t(`accounts.auth.${state}`);
}

/**
 * An account's own settings (05): clearing a field removes the setting, so the account goes back
 * to the CLI's default home, the CLI on the PATH, the server's whole environment, or no color.
 * `onDone` is called once they are saved, and on Cancel.
 */
export function AccountForm(props: { instance: InstanceView; onDone(): void }) {
  const client = useClient();
  const { instance } = props;
  const cli = instance.kind !== "replay";
  const acp = acpAgentId(instance.kind) !== null;
  const [label, setLabel] = useState(instance.label);
  const [args, setArgs] = useState((instance.launchArgs ?? []).join("\n"));
  const [home, setHome] = useState(instance.homeDir ?? "");
  const [binary, setBinary] = useState(instance.binaryPath ?? "");
  const [allowlist, setAllowlist] = useState((instance.envAllowlist ?? []).join("\n"));
  const [accent, setAccent] = useState(instance.accentColor);
  const [mark, setMark] = useState<MarkDraft>(instance.mark);
  const claude = instance.kind === "claude";
  const [models, setModels] = useState(instance.customModels.join("\n"));
  // Variables are read from the server, which never sends a secret's value (decision 274).
  const [variables, setVariables] = useState<VariableRow[] | null>(null);
  const [variablesEdited, setVariablesEdited] = useState(false);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    if (!cli) return;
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
  }, [client, cli, instance.id]);
  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (mark === "invalid") {
      setError(t("accounts.markInvalid"));
      return;
    }
    const names = allowlist
      .split(/[\s,]+/)
      .map((n) => n.trim())
      .filter(Boolean);
    if (variables && variablesEdited) {
      try {
        await client.call("instance.setEnvironment", {
          instanceId: instance.id,
          entries: variableEntries(variables),
        });
      } catch (e) {
        setError(e instanceof ServiceCallError ? e.message : String(e));
        return;
      }
    }
    const result = await client.command("instance.update", {
      instanceId: instance.id,
      label: label.trim(),
      ...(cli
        ? {
            ...(acp ? { launchArgs: argLines(args) } : { homeDir: home.trim() }),
            binaryPath: binary.trim(),
            envAllowlist: names.length > 0 ? names : null,
          }
        : {}),
      ...(claude ? { customModels: argLines(models) } : {}),
      accentColor: accent,
      mark,
    });
    if (result.status === "rejected")
      setError(result.error.message || errorText(result.error.code));
    else props.onDone();
  };
  return (
    <form className="account-form" onSubmit={(e) => void submit(e)}>
      <label className="field-label">
        {t("accounts.name")}
        <input className="input" value={label} onChange={(e) => setLabel(e.target.value)} />
      </label>
      {cli && (
        <>
          {!acp && (
            <label className="field-label">
              {t("accounts.home")}
              <input
                className="input"
                value={home}
                placeholder={t("accounts.defaultHome")}
                onChange={(e) => setHome(e.target.value)}
              />
            </label>
          )}
          <label className="field-label">
            {acp ? t("accounts.agentCommand") : t("accounts.binaryPath")}
            <input
              className="input"
              value={binary}
              placeholder={acpAgent(instance.kind)?.command ?? t("accounts.binaryPathDefault")}
              onChange={(e) => setBinary(e.target.value)}
            />
          </label>
          {acp && (
            <label className="field-label">
              {t("accounts.agentArgs")}
              <textarea
                className="input"
                rows={2}
                value={args}
                placeholder={acpAgent(instance.kind)?.args.join("\n")}
                onChange={(e) => setArgs(e.target.value)}
              />
              <span className="small muted">{t("accounts.agentArgsHint")}</span>
            </label>
          )}
          <label className="field-label">
            {t("accounts.envAllowlist")}
            <textarea
              className="input"
              rows={3}
              value={allowlist}
              placeholder={t("accounts.envAllowlistPlaceholder")}
              onChange={(e) => setAllowlist(e.target.value)}
            />
            <span className="small muted">{t("accounts.envAllowlistHint")}</span>
          </label>
          {claude && (
            <label className="field-label">
              {t("accounts.customModels")}
              <textarea
                className="input"
                rows={3}
                value={models}
                spellCheck={false}
                placeholder={t("accounts.customModelsPlaceholder")}
                onChange={(e) => setModels(e.target.value)}
              />
              <span className="small muted">{t("accounts.customModelsHint")}</span>
            </label>
          )}
          {variables && (
            <AccountVariables
              rows={variables}
              onChange={(rows) => {
                setVariables(rows);
                setVariablesEdited(true);
              }}
            />
          )}
        </>
      )}
      <div className="field-label">
        {t("accounts.accent")}
        <span className="accent-row">
          <input
            type="color"
            aria-label={t("accounts.accent")}
            value={accent ?? "#7c8cff"}
            onChange={(e) => setAccent(e.target.value)}
          />
          <button type="button" className="link-button small" onClick={() => setAccent(null)}>
            {t("accounts.noAccent")}
          </button>
          <span className="small muted">{accent ?? t("accounts.noAccentSet")}</span>
        </span>
      </div>
      <MarkField
        account={{ ...instance, label, accentColor: accent }}
        value={mark}
        onChange={setMark}
      />
      {error && <p className="field-error small">{error}</p>}
      <div className="form-actions">
        <button type="button" className="button button-quiet" onClick={props.onDone}>
          {t("rollback.cancel")}
        </button>
        <button type="submit" className="button button-primary">
          {t("accounts.save")}
        </button>
      </div>
    </form>
  );
}

function AccountRow(props: { instance: InstanceView; onSetup(): void }) {
  const client = useClient();
  const { instance } = props;
  const [editing, setEditing] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  /** What the last action found, when it is not an error (Refresh models, decision 276). */
  const [note, setNote] = useState<string | null>(null);
  const act = async (name: string, fn: () => Promise<unknown>) => {
    setBusy(name);
    setMessage(null);
    setNote(null);
    try {
      const result = (await fn()) as {
        status?: string;
        error?: { code: string; message: string };
      } | null;
      if (result?.status === "rejected" && result.error)
        setMessage(result.error.message || errorText(result.error.code));
    } catch (e) {
      setMessage(errorText(e instanceof ServiceCallError ? e.code : "internal"));
    } finally {
      setBusy(null);
    }
  };
  const acp = acpAgentId(instance.kind) !== null;
  const status = statusText(instance);
  const { tone } = accountStatus(instance);
  const signIn = instance.kind !== "replay";
  return (
    <li className="account-row">
      <div className="account-main">
        <div className="account-title">
          {instance.accentColor && (
            <span
              className="accent-dot"
              style={{ background: instance.accentColor }}
              aria-hidden="true"
            />
          )}
          <AccountIcon account={instance} size={18} always />
          <strong>{instance.label}</strong>
          <span className={`chip account-status account-${tone}`}>{status}</span>
        </div>
        <dl className="account-facts small">
          {acp && (
            <>
              <dt>{t("accounts.agentStarts")}</dt>
              <dd>
                <code>{launchLine(instance)}</code>
              </dd>
            </>
          )}
          {signIn && !acp && (
            <>
              <IdentityFact instance={instance} />
              <dt>{t("accounts.home")}</dt>
              <dd>
                <code>{instance.homeDir ?? t("accounts.defaultHome")}</code>
              </dd>
            </>
          )}
          <dt>{acp ? t("accounts.agentVersion") : t("accounts.cli")}</dt>
          <dd>
            {instance.cliVersion ?? instance.detail ?? "—"}
            {!acp && instance.binaryPath && (
              <>
                {" · "}
                <code>{instance.binaryPath}</code>
              </>
            )}
          </dd>
          {instance.envAllowlist && (
            <>
              <dt>{t("accounts.envAllowlist")}</dt>
              <dd>
                <code>{instance.envAllowlist.join(", ")}</code>
              </dd>
            </>
          )}
          <dt>{t("accounts.models")}</dt>
          <dd>
            {instance.catalog?.models.length
              ? t("accounts.modelCount", {
                  count: instance.catalog.models.length,
                  source: t(`accounts.source.${instance.catalog.source}`),
                })
              : "—"}
          </dd>
          {instance.limits.length > 0 && (
            <>
              <dt>{t("limits.label")}</dt>
              <dd>
                <LimitMeters instance={instance} />
              </dd>
            </>
          )}
        </dl>
        {acp && !instance.available && <InstallHint kind={instance.kind} />}
        {message && <p className="field-error small">{message}</p>}
        {note && <p className="small muted">{note}</p>}
      </div>
      <div className="account-actions">
        {signIn && instance.available && (
          <>
            {!instance.gateway && (
              <button type="button" className="button button-small" onClick={props.onSetup}>
                {t("accounts.setup")}
              </button>
            )}
            <button
              type="button"
              className="button button-small"
              disabled={busy !== null}
              onClick={() =>
                void act("auth", () =>
                  client.call("instance.checkAuth", { instanceId: instance.id }),
                )
              }
            >
              {busy === "auth" ? t("git.working") : t("accounts.checkAuth")}
            </button>
            {!acp && (
              <button
                type="button"
                className="button button-small"
                disabled={busy !== null}
                onClick={() =>
                  void act("catalog", async () => {
                    const catalog = (await client.call("instance.refreshCatalog", {
                      instanceId: instance.id,
                    })) as ModelCatalog | null;
                    if (catalog) setNote(refreshedText(instance, catalog));
                  })
                }
              >
                {busy === "catalog" ? t("git.working") : t("accounts.refreshModels")}
              </button>
            )}
          </>
        )}
        {acp && !instance.available && instance.enabled && (
          <button
            type="button"
            className="button button-small"
            disabled={busy !== null}
            onClick={() =>
              void act("auth", () => client.call("instance.checkAuth", { instanceId: instance.id }))
            }
          >
            {busy === "auth" ? t("git.working") : t("accounts.recheck")}
          </button>
        )}
        <button type="button" className="button button-small" onClick={() => setEditing(true)}>
          {t("accounts.edit")}
        </button>
        <button
          type="button"
          className="button button-small"
          onClick={() =>
            void act("enable", () =>
              client.command("instance.setEnabled", {
                instanceId: instance.id,
                enabled: !instance.enabled,
              }),
            )
          }
        >
          {instance.enabled ? t("accounts.disable") : t("accounts.enable")}
        </button>
        {instance.kind !== "replay" && (
          <button
            type="button"
            className="button button-small button-danger"
            onClick={() => {
              if (!window.confirm(t("accounts.removeConfirm", { account: instance.label }))) return;
              void act("remove", () =>
                client.command("instance.remove", { instanceId: instance.id }),
              );
            }}
          >
            {t("accounts.remove")}
          </button>
        )}
      </div>
      {editing && (
        <Dialog
          title={t("accounts.editTitle", { account: instance.label })}
          onClose={() => setEditing(false)}
        >
          <AccountForm instance={instance} onDone={() => setEditing(false)} />
        </Dialog>
      )}
    </li>
  );
}

/** Accounts (provider instances): status, sign-in, models, and their own CLI homes (05). */
export function AccountsPage() {
  const instances = useShell((s) => s.instances);
  const [adding, setAdding] = useState(false);
  const [setupFor, setSetupFor] = useState<InstanceView | null>(null);
  return (
    <div className="settings-page">
      <header className="thread-header">
        <h1 className="thread-heading">{t("accounts.title")}</h1>
        <span className="thread-header-spacer" />
        {!adding && (
          <button type="button" className="button button-small" onClick={() => setAdding(true)}>
            {t("accounts.add")}
          </button>
        )}
      </header>
      <div className="settings-body">
        <p className="muted small">{t("accounts.intro")}</p>
        {adding && <AddAccount onDone={() => setAdding(false)} />}
        <ul className="account-list">
          {instances.map((instance) => (
            <AccountRow
              key={instance.id}
              instance={instance}
              onSetup={() => setSetupFor(instance)}
            />
          ))}
        </ul>
      </div>
      {setupFor && <SetupDialog instance={setupFor} onClose={() => setSetupFor(null)} />}
    </div>
  );
}
