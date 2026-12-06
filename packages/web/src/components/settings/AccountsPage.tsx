import { ServiceCallError } from "@codeforge/client-runtime";
import type { InstanceSetup, InstanceView } from "@codeforge/contracts";
import { type FormEvent, lazy, Suspense, useEffect, useState } from "react";
import { useClient, useShell } from "../../client.tsx";
import { errorText, t } from "../../i18n/t.ts";
import { Dialog } from "../Dialog.tsx";
import { LimitMeters } from "../UsageLimits.tsx";

const TerminalPane = lazy(() =>
  import("../workspace/TerminalDrawer.tsx").then((m) => ({ default: m.TerminalPane })),
);

const KINDS = [
  { kind: "claude", label: "Claude Code" },
  { kind: "codex", label: "Codex" },
] as const;

/** The identity stays masked until clicked (05, set up). */
function Identity(props: { value: string | null }) {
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
 * Setup: a terminal in the server's home with this account's environment and the login command
 * typed but not run. When it ends, the server checks sign-in passively (S41).
 */
function SetupDialog(props: { instance: InstanceView; onClose(): void }) {
  const client = useClient();
  const [setup, setSetup] = useState<InstanceSetup | null>(null);
  const [error, setError] = useState<string | null>(null);
  const { instance, onClose } = props;
  useEffect(() => {
    let live = true;
    client.call("instance.startSetup", { instanceId: instance.id }).then(
      (result) => {
        if (live) setSetup(result as InstanceSetup);
      },
      (e: unknown) => {
        if (live) setError(errorText(e instanceof ServiceCallError ? e.code : "internal"));
      },
    );
    return () => {
      live = false;
    };
  }, [client, instance.id]);
  const close = () => {
    // The setup terminal's scrollback may hold codes: it is discarded when the dialog closes.
    if (setup?.terminal)
      void client.call("terminal.kill", { terminalId: setup.terminal.id }).catch(() => {});
    void client.call("instance.checkAuth", { instanceId: instance.id }).catch(() => {});
    onClose();
  };
  return (
    <Dialog title={t("accounts.setupTitle", { account: instance.label })} onClose={close} wide>
      <p className="small">{t("accounts.setupBody")}</p>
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
      <div className="form-actions">
        <button type="button" className="button button-primary" onClick={close}>
          {t("accounts.setupDone")}
        </button>
      </div>
    </Dialog>
  );
}

function AddAccount(props: { onDone(): void }) {
  const client = useClient();
  const [kind, setKind] = useState<"claude" | "codex">("claude");
  const [name, setName] = useState("Work");
  const [home, setHome] = useState("");
  const [error, setError] = useState<string | null>(null);
  const kindLabel = KINDS.find((k) => k.kind === kind)?.label ?? kind;
  useEffect(() => {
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
    const label = `${kindLabel} ${name.trim() || "Personal"}`;
    const result = await client.command("instance.add", { kind, label, homeDir: home });
    if (result.status === "rejected") setError(errorText(result.error.code));
    else props.onDone();
  };
  return (
    <form className="card-section" onSubmit={(e) => void submit(e)}>
      <h3 className="section-title">{t("accounts.add")}</h3>
      <div className="form-grid">
        <label className="field-label">
          {t("accounts.kind")}
          <select
            className="input"
            value={kind}
            onChange={(e) => setKind(e.target.value as "claude" | "codex")}
          >
            {KINDS.map((k) => (
              <option key={k.kind} value={k.kind}>
                {k.label}
              </option>
            ))}
          </select>
        </label>
        <label className="field-label">
          {t("accounts.name")}
          <input className="input" value={name} onChange={(e) => setName(e.target.value)} />
        </label>
        <label className="field-label form-wide">
          {t("accounts.home")}
          <input className="input" value={home} onChange={(e) => setHome(e.target.value)} />
          <span className="field-hint">{t("accounts.homeHint")}</span>
        </label>
      </div>
      {error && <p className="field-error small">{error}</p>}
      <div className="form-actions">
        <button type="button" className="button button-quiet" onClick={props.onDone}>
          {t("addProject.cancel")}
        </button>
        <button type="submit" className="button button-primary">
          {t("accounts.addSubmit", { label: `${kindLabel} ${name.trim() || "Personal"}` })}
        </button>
      </div>
    </form>
  );
}

/**
 * An account's own settings (05): clearing a field removes the setting, so the account goes back
 * to the CLI's default home, the CLI on the PATH, the server's whole environment, or no color.
 */
function EditAccountDialog(props: { instance: InstanceView; onClose(): void }) {
  const client = useClient();
  const { instance } = props;
  const cli = instance.kind !== "replay";
  const [label, setLabel] = useState(instance.label);
  const [home, setHome] = useState(instance.homeDir ?? "");
  const [binary, setBinary] = useState(instance.binaryPath ?? "");
  const [allowlist, setAllowlist] = useState((instance.envAllowlist ?? []).join("\n"));
  const [accent, setAccent] = useState(instance.accentColor);
  const [error, setError] = useState<string | null>(null);
  const submit = async (event: FormEvent) => {
    event.preventDefault();
    const names = allowlist
      .split(/[\s,]+/)
      .map((n) => n.trim())
      .filter(Boolean);
    const result = await client.command("instance.update", {
      instanceId: instance.id,
      label: label.trim(),
      ...(cli
        ? {
            homeDir: home.trim(),
            binaryPath: binary.trim(),
            envAllowlist: names.length > 0 ? names : null,
          }
        : {}),
      accentColor: accent,
    });
    if (result.status === "rejected")
      setError(result.error.message || errorText(result.error.code));
    else props.onClose();
  };
  return (
    <Dialog title={t("accounts.editTitle", { account: instance.label })} onClose={props.onClose}>
      <form className="account-form" onSubmit={(e) => void submit(e)}>
        <label className="field-label">
          {t("accounts.name")}
          <input className="input" value={label} onChange={(e) => setLabel(e.target.value)} />
        </label>
        {cli && (
          <>
            <label className="field-label">
              {t("accounts.home")}
              <input
                className="input"
                value={home}
                placeholder={t("accounts.defaultHome")}
                onChange={(e) => setHome(e.target.value)}
              />
            </label>
            <label className="field-label">
              {t("accounts.binaryPath")}
              <input
                className="input"
                value={binary}
                placeholder={t("accounts.binaryPathDefault")}
                onChange={(e) => setBinary(e.target.value)}
              />
            </label>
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
        {error && <p className="field-error small">{error}</p>}
        <div className="form-actions">
          <button type="button" className="button button-quiet" onClick={props.onClose}>
            {t("rollback.cancel")}
          </button>
          <button type="submit" className="button button-primary">
            {t("accounts.save")}
          </button>
        </div>
      </form>
    </Dialog>
  );
}

function AccountRow(props: { instance: InstanceView; onSetup(): void }) {
  const client = useClient();
  const { instance } = props;
  const [editing, setEditing] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const act = async (name: string, fn: () => Promise<unknown>) => {
    setBusy(name);
    setMessage(null);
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
  const status = !instance.enabled
    ? t("accounts.disabled")
    : !instance.available
      ? (instance.detail ?? t("accounts.unavailable"))
      : instance.kind === "replay"
        ? t("accounts.ready")
        : t(`accounts.auth.${instance.authState}`);
  const tone =
    !instance.enabled || !instance.available
      ? "muted"
      : instance.authState === "ok" || instance.kind === "replay"
        ? "ok"
        : instance.authState === "needs-login"
          ? "warn"
          : "muted";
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
          <strong>{instance.label}</strong>
          <span className={`chip account-status account-${tone}`}>{status}</span>
        </div>
        <dl className="account-facts small">
          {signIn && (
            <>
              <dt>{t("accounts.identity")}</dt>
              <dd>
                <Identity value={instance.identity} />
              </dd>
              <dt>{t("accounts.home")}</dt>
              <dd>
                <code>{instance.homeDir ?? t("accounts.defaultHome")}</code>
              </dd>
            </>
          )}
          <dt>{t("accounts.cli")}</dt>
          <dd>
            {instance.cliVersion ?? instance.detail ?? "—"}
            {instance.binaryPath && (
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
        {message && <p className="field-error small">{message}</p>}
      </div>
      <div className="account-actions">
        {signIn && instance.available && (
          <>
            <button type="button" className="button button-small" onClick={props.onSetup}>
              {t("accounts.setup")}
            </button>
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
            <button
              type="button"
              className="button button-small"
              disabled={busy !== null}
              onClick={() =>
                void act("catalog", () =>
                  client.call("instance.refreshCatalog", { instanceId: instance.id }),
                )
              }
            >
              {busy === "catalog" ? t("git.working") : t("accounts.refreshModels")}
            </button>
          </>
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
      {editing && <EditAccountDialog instance={instance} onClose={() => setEditing(false)} />}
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
