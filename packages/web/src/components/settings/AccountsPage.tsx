import { ServiceCallError } from "@codeforge/client-runtime";
import {
  ACCOUNT_LOGOS,
  ACP_AGENTS,
  ACP_CUSTOM,
  type AccountEnvironment,
  type AccountLogo,
  acpAgent,
  acpAgentId,
  acpKind,
  type InstanceSetup,
  type InstanceView,
} from "@codeforge/contracts";
import { Link } from "@tanstack/react-router";
import { ChevronRight } from "lucide-react";
import { type FormEvent, lazy, Suspense, useEffect, useState } from "react";
import { Button } from "~/components/ui/button.tsx";
import { Dialog, DialogTitle } from "~/components/ui/dialog.tsx";
import {
  FieldActions,
  FieldDescription,
  FieldError,
  FieldGroup,
  FieldLabel,
} from "~/components/ui/field.tsx";
import { Input, NativeSelect, Textarea } from "~/components/ui/input.tsx";
import { Switch } from "~/components/ui/switch.tsx";
import { useCan, useClient, useShell } from "../../client.tsx";
import { errorText, t } from "../../i18n/t.ts";
import { ProviderIcon } from "../../icons/ProviderIcon.tsx";
import { AccountIcon } from "../AccountIcon.tsx";
import { AccountVariables } from "./AccountVariables.tsx";
import { accountStatus } from "./accountStatus.ts";
import { type VariableRow, variableEntries, variableRows } from "./accountVariables.ts";
import { KINDS, kindLabel } from "./kinds.ts";
import { type MarkDraft, MarkField } from "./MarkField.tsx";
import { InfoTip, SETTINGS_ROW, SettingsFrame, SettingsSection } from "./settingRow.tsx";

// Every Settings page and Schedules load on demand from this chunk, so they are one file of the
// desktop package, whose file budget counts the web client's files (decisions 258, 270).
export { SchedulesPage } from "../SchedulesPage.tsx";
export { AccountPage } from "./AccountPage.tsx";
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
export function InstallHint(props: { kind: string }) {
  const agent = acpAgent(props.kind);
  if (!agent) return null;
  return (
    <p className="text-[12px] text-muted-foreground">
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
/** Who an account signs in as, or for a gateway account the gateway it talks to (decision 294). */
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

export function Identity(props: { value: string | null }) {
  const [shown, setShown] = useState(false);
  if (!props.value) return <span className="text-muted-foreground">—</span>;
  return shown ? (
    <span>{props.value}</span>
  ) : (
    <Button type="button" variant="link" onClick={() => setShown(true)}>
      {t("accounts.showIdentity")}
    </Button>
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
      {error && <FieldError>{error}</FieldError>}
      {setup && !setup.terminal && (
        <>
          <p className="text-[12px]">{t("accounts.setupManual")}</p>
          <pre className="mx-0 mt-1.5 mb-0 max-h-80 overflow-auto rounded-[6px] border border-border bg-background px-2.5 py-2 font-mono text-[12px] leading-[1.45] whitespace-pre">
            {Object.entries(setup.env)
              .map(([k, v]) => `$env:${k} = "${v}"`)
              .concat(setup.command)
              .join("\n")}
          </pre>
        </>
      )}
      {setup?.terminal && (
        <div className="relative my-2 h-80 rounded-sm border border-border">
          <Suspense fallback={null}>
            <TerminalPane terminalId={setup.terminal.id} visible />
          </Suspense>
        </div>
      )}
    </>
  );
}

export function SetupDialog(props: { instance: InstanceView; onClose(): void }) {
  const { instance, onClose } = props;
  return (
    <Dialog onClose={onClose} size="wide">
      <DialogTitle>{t("accounts.setupTitle", { account: instance.label })}</DialogTitle>
      <p className="text-[12px]">{t("accounts.setupBody")}</p>
      <SignInTerminal instanceId={instance.id} />
      <FieldActions>
        <Button type="button" variant="primary" onClick={onClose}>
          {t("accounts.setupDone")}
        </Button>
      </FieldActions>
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
    <form
      className="my-3 rounded-sm border border-border px-3.5 py-3"
      onSubmit={(e) => void submit(e)}
    >
      <h3 className="mt-0 mb-2.5 text-[14px]">{t("accounts.add")}</h3>
      <div className="grid grid-cols-2 gap-2.5">
        <FieldLabel>
          {t("accounts.kind")}
          <span className="flex items-center gap-2">
            <ProviderIcon kind={kind} size={18} />
            <NativeSelect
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
            </NativeSelect>
          </span>
        </FieldLabel>
        <FieldLabel>
          {t("accounts.name")}
          <Input value={name} onChange={(e) => setName(e.target.value)} />
        </FieldLabel>
        {!acp && (
          <FieldLabel className="col-span-full">
            {t("accounts.home")}
            <Input value={home} onChange={(e) => setHome(e.target.value)} />
            <FieldDescription as="span">{t("accounts.homeHint")}</FieldDescription>
          </FieldLabel>
        )}
        {acp && !custom && (
          <FieldLabel as="div" className="col-span-full">
            {t("accounts.agentStarts")}
            <div>
              <code>{launchLine({ kind, binaryPath: null, launchArgs: null })}</code>
            </div>
            <InstallHint kind={kind} />
          </FieldLabel>
        )}
        {custom && (
          <>
            <FieldLabel className="col-span-full">
              {t("accounts.agentCommand")}
              <Input value={command} required onChange={(e) => setCommand(e.target.value)} />
              <FieldDescription as="span">{t("accounts.agentCommandHint")}</FieldDescription>
            </FieldLabel>
            <FieldLabel className="col-span-full">
              {t("accounts.agentArgs")}
              <Textarea rows={2} value={args} onChange={(e) => setArgs(e.target.value)} />
              <FieldDescription as="span">{t("accounts.agentArgsHint")}</FieldDescription>
            </FieldLabel>
          </>
        )}
      </div>
      {error && <FieldError>{error}</FieldError>}
      <FieldActions>
        <Button type="button" variant="quiet" onClick={props.onDone}>
          {t("addProject.cancel")}
        </Button>
        <Button type="submit" variant="primary">
          {t("accounts.addSubmit", { label })}
        </Button>
      </FieldActions>
    </form>
  );
}

/** A status badge's look, by its tone. */
export const TONE_VARIANT = { ok: "success", warn: "warning", muted: "default" } as const;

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
export function AccountForm(props: {
  instance: InstanceView;
  onDone(): void;
  /** Shown as Cancel; left out where the form stays on the page (decision 295). */
  onCancel?: () => void;
}) {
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
  const [logo, setLogo] = useState<AccountLogo | null>(instance.logo);
  // Variables are read from the server, which never sends a secret's value (decision 292).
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
      accentColor: accent,
      mark,
      logo,
    });
    if (result.status === "rejected")
      setError(result.error.message || errorText(result.error.code));
    else props.onDone();
  };
  return (
    <FieldGroup as="form" onSubmit={(e) => void submit(e)}>
      <FieldLabel>
        {t("accounts.name")}
        <Input value={label} onChange={(e) => setLabel(e.target.value)} />
      </FieldLabel>
      {cli && (
        <>
          {!acp && (
            <FieldLabel>
              {t("accounts.home")}
              <Input
                value={home}
                placeholder={t("accounts.defaultHome")}
                onChange={(e) => setHome(e.target.value)}
              />
            </FieldLabel>
          )}
          <FieldLabel>
            {acp ? t("accounts.agentCommand") : t("accounts.binaryPath")}
            <Input
              value={binary}
              placeholder={acpAgent(instance.kind)?.command ?? t("accounts.binaryPathDefault")}
              onChange={(e) => setBinary(e.target.value)}
            />
          </FieldLabel>
          {acp && (
            <FieldLabel>
              <span className="flex items-center font-medium">
                {t("accounts.agentArgs")}
                <InfoTip text={t("accounts.agentArgsHint")} />
              </span>
              <Textarea
                rows={2}
                value={args}
                placeholder={acpAgent(instance.kind)?.args.join("\n")}
                onChange={(e) => setArgs(e.target.value)}
              />
            </FieldLabel>
          )}
          <FieldLabel>
            <span className="flex items-center font-medium">
              {t("accounts.envAllowlist")}
              <InfoTip text={t("accounts.envAllowlistHint")} />
            </span>
            <Textarea
              rows={3}
              value={allowlist}
              placeholder={t("accounts.envAllowlistPlaceholder")}
              onChange={(e) => setAllowlist(e.target.value)}
            />
          </FieldLabel>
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
      <FieldLabel as="div">
        {t("accounts.accent")}
        <span className="mt-1 inline-flex items-center gap-2.5">
          <input
            type="color"
            aria-label={t("accounts.accent")}
            value={accent ?? "#7c8cff"}
            onChange={(e) => setAccent(e.target.value)}
          />
          <Button type="button" variant="link" size="sm" onClick={() => setAccent(null)}>
            {t("accounts.noAccent")}
          </Button>
          <span className="text-[12px] text-muted-foreground">
            {accent ?? t("accounts.noAccentSet")}
          </span>
        </span>
      </FieldLabel>
      <FieldLabel>
        <span className="flex items-center font-medium">
          {t("accounts.logo")}
          <InfoTip text={t("accounts.logoHint")} />
        </span>
        <NativeSelect
          value={logo ?? ""}
          onChange={(e) => setLogo((e.target.value || null) as AccountLogo | null)}
        >
          <option value="">{t("accounts.logo.agent")}</option>
          {ACCOUNT_LOGOS.map((name) => (
            <option key={name} value={name}>
              {t(`accounts.logo.${name}`)}
            </option>
          ))}
        </NativeSelect>
      </FieldLabel>
      <MarkField
        account={{ ...instance, label, accentColor: accent, logo }}
        value={mark}
        onChange={setMark}
      />
      {error && <FieldError>{error}</FieldError>}
      <FieldActions>
        {props.onCancel && (
          <Button type="button" variant="quiet" onClick={props.onCancel}>
            {t("rollback.cancel")}
          </Button>
        )}
        <Button type="submit" variant="primary">
          {t("accounts.save")}
        </Button>
      </FieldActions>
    </FieldGroup>
  );
}

/** An account in the list: its logo, name and one line of status, and its on/off switch. */
function AccountItem(props: { instance: InstanceView }) {
  const client = useClient();
  const admin = useCan("admin");
  const { instance } = props;
  const [error, setError] = useState<string | null>(null);
  const status = statusText(instance);
  const line = instance.gateway ?? instance.cliVersion;
  return (
    <li className={SETTINGS_ROW}>
      <Link
        to="/settings/accounts/$instanceId"
        params={{ instanceId: instance.id }}
        className="mr-auto flex min-w-0 items-center gap-2.5 text-inherit no-underline"
      >
        <AccountIcon account={instance} size={22} />
        <span className="min-w-0">
          <span className="flex items-center font-medium">{instance.label}</span>
          <span className="text-[12px] text-muted-foreground mt-0.5 block">
            {line ? `${status} · ${line}` : status}
          </span>
          {error && (
            <FieldError as="span" className="mt-0.5 block">
              {error}
            </FieldError>
          )}
        </span>
      </Link>
      <Switch
        checked={instance.enabled}
        disabled={!admin}
        aria-label={t("accounts.enabledSwitch", { account: instance.label })}
        onChange={async () => {
          setError(null);
          const result = await client.command("instance.setEnabled", {
            instanceId: instance.id,
            enabled: !instance.enabled,
          });
          if (result.status === "rejected") setError(errorText(result.error.code));
        }}
      />
      <ChevronRight size={16} className="text-muted-foreground" aria-hidden="true" />
    </li>
  );
}

/**
 * Accounts (provider instances, 05): one row each, with its switch; an account's settings are
 * on its own page (decision 297).
 */
export function AccountsPage() {
  const instances = useShell((s) => s.instances);
  const [adding, setAdding] = useState(false);
  return (
    <SettingsFrame
      title={t("accounts.title")}
      actions={
        !adding && (
          <Button type="button" size="sm" onClick={() => setAdding(true)}>
            {t("accounts.add")}
          </Button>
        )
      }
    >
      {adding && <AddAccount onDone={() => setAdding(false)} />}
      <SettingsSection title={t("accounts.title")} actions={<InfoTip text={t("accounts.intro")} />}>
        {instances.map((instance) => (
          <AccountItem key={instance.id} instance={instance} />
        ))}
      </SettingsSection>
    </SettingsFrame>
  );
}
