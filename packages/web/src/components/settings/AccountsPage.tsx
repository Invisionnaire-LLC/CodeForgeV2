import { ServiceCallError } from "@codeforge/client-runtime";
import {
  ACP_AGENTS,
  ACP_CUSTOM,
  acpAgent,
  acpAgentId,
  acpKind,
  type InstanceSetup,
  type InstanceView,
} from "@codeforge/contracts";
import { type FormEvent, lazy, Suspense, useEffect, useState } from "react";
import { Badge } from "~/components/ui/badge.tsx";
import { Button } from "~/components/ui/button.tsx";
import { CodeFrame } from "~/components/ui/code.tsx";
import { Dialog, DialogTitle } from "~/components/ui/dialog.tsx";
import {
  FieldActions,
  FieldDescription,
  FieldError,
  FieldGroup,
  FieldLabel,
} from "~/components/ui/field.tsx";
import { Input, NativeSelect, Textarea } from "~/components/ui/input.tsx";
import { Item, ItemFacts, ItemGroup, ItemTitle } from "~/components/ui/item.tsx";
import { PageHeader, PageTitle } from "~/components/ui/page-header.tsx";
import { useClient, useShell } from "../../client.tsx";
import { errorText, t } from "../../i18n/t.ts";
import { ProviderIcon } from "../../icons/ProviderIcon.tsx";
import { AccountIcon } from "../AccountIcon.tsx";
import { LimitMeters } from "../UsageLimits.tsx";
import { accountStatus } from "./accountStatus.ts";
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
          <CodeFrame>
            {Object.entries(setup.env)
              .map(([k, v]) => `$env:${k} = "${v}"`)
              .concat(setup.command)
              .join("\n")}
          </CodeFrame>
        </>
      )}
      {setup?.terminal && (
        <div className="h-80 relative border border-border rounded-sm my-2 mx-0">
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
      className="border border-border rounded-sm py-3 px-3.5 my-3 mx-0"
      onSubmit={(e) => void submit(e)}
    >
      <h3 className="text-[14px] mt-0 mr-0 mb-2.5 ml-0">{t("accounts.add")}</h3>
      <div className="grid [grid-template-columns:1fr_1fr] gap-2.5">
        <FieldLabel>
          {t("accounts.kind")}
          <span className="mt-1.5 flex items-center gap-2">
            <ProviderIcon kind={kind} size={18} />
            <NativeSelect
              className="flex-1"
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

/** The account's state in words: off, why it is unavailable, ready, or how its sign-in stands. */
/** A status badge's look, by its tone. */
export const TONE_VARIANT = { ok: "success", warn: "warning", muted: "default" } as const;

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
  const [error, setError] = useState<string | null>(null);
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
              {t("accounts.agentArgs")}
              <Textarea
                rows={2}
                value={args}
                placeholder={acpAgent(instance.kind)?.args.join("\n")}
                onChange={(e) => setArgs(e.target.value)}
              />
              <FieldDescription as="span" className="block font-normal">
                {t("accounts.agentArgsHint")}
              </FieldDescription>
            </FieldLabel>
          )}
          <FieldLabel>
            {t("accounts.envAllowlist")}
            <Textarea
              rows={3}
              value={allowlist}
              placeholder={t("accounts.envAllowlistPlaceholder")}
              onChange={(e) => setAllowlist(e.target.value)}
            />
            <FieldDescription as="span" className="block font-normal">
              {t("accounts.envAllowlistHint")}
            </FieldDescription>
          </FieldLabel>
        </>
      )}
      <FieldLabel as="div">
        {t("accounts.accent")}
        <span className="mt-1.5 flex items-center gap-2.5">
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
      <MarkField
        account={{ ...instance, label, accentColor: accent }}
        value={mark}
        onChange={setMark}
      />
      {error && <FieldError>{error}</FieldError>}
      <FieldActions>
        <Button type="button" variant="quiet" onClick={props.onDone}>
          {t("rollback.cancel")}
        </Button>
        <Button type="submit" variant="primary">
          {t("accounts.save")}
        </Button>
      </FieldActions>
    </FieldGroup>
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
  const acp = acpAgentId(instance.kind) !== null;
  const status = statusText(instance);
  const { tone } = accountStatus(instance);
  const signIn = instance.kind !== "replay";
  return (
    <Item>
      <div className="account-main">
        <ItemTitle>
          {instance.accentColor && (
            <span
              className="inline-block w-2.5 h-2.5 rounded-[50%] mr-1.5"
              style={{ background: instance.accentColor }}
              aria-hidden="true"
            />
          )}
          <AccountIcon account={instance} size={18} always />
          <strong>{instance.label}</strong>
          <Badge variant={TONE_VARIANT[tone]}>{status}</Badge>
        </ItemTitle>
        <ItemFacts className="text-[12px]">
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
        </ItemFacts>
        {acp && !instance.available && <InstallHint kind={instance.kind} />}
        {message && <FieldError>{message}</FieldError>}
      </div>
      <div className="flex flex-wrap [align-content:flex-start] justify-end gap-1.5 max-w-[45%]">
        {signIn && instance.available && (
          <>
            <Button type="button" size="sm" onClick={props.onSetup}>
              {t("accounts.setup")}
            </Button>
            <Button
              type="button"
              size="sm"
              disabled={busy !== null}
              onClick={() =>
                void act("auth", () =>
                  client.call("instance.checkAuth", { instanceId: instance.id }),
                )
              }
            >
              {busy === "auth" ? t("git.working") : t("accounts.checkAuth")}
            </Button>
            {!acp && (
              <Button
                type="button"
                size="sm"
                disabled={busy !== null}
                onClick={() =>
                  void act("catalog", () =>
                    client.call("instance.refreshCatalog", { instanceId: instance.id }),
                  )
                }
              >
                {busy === "catalog" ? t("git.working") : t("accounts.refreshModels")}
              </Button>
            )}
          </>
        )}
        {acp && !instance.available && instance.enabled && (
          <Button
            type="button"
            size="sm"
            disabled={busy !== null}
            onClick={() =>
              void act("auth", () => client.call("instance.checkAuth", { instanceId: instance.id }))
            }
          >
            {busy === "auth" ? t("git.working") : t("accounts.recheck")}
          </Button>
        )}
        <Button type="button" size="sm" onClick={() => setEditing(true)}>
          {t("accounts.edit")}
        </Button>
        <Button
          type="button"
          size="sm"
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
        </Button>
        {instance.kind !== "replay" && (
          <Button
            type="button"
            variant="destructive"
            size="sm"
            onClick={() => {
              if (!window.confirm(t("accounts.removeConfirm", { account: instance.label }))) return;
              void act("remove", () =>
                client.command("instance.remove", { instanceId: instance.id }),
              );
            }}
          >
            {t("accounts.remove")}
          </Button>
        )}
      </div>
      {editing && (
        <Dialog onClose={() => setEditing(false)}>
          <DialogTitle>{t("accounts.editTitle", { account: instance.label })}</DialogTitle>
          <AccountForm instance={instance} onDone={() => setEditing(false)} />
        </Dialog>
      )}
    </Item>
  );
}

/** Accounts (provider instances): status, sign-in, models, and their own CLI homes (05). */
export function AccountsPage() {
  const instances = useShell((s) => s.instances);
  const [adding, setAdding] = useState(false);
  const [setupFor, setSetupFor] = useState<InstanceView | null>(null);
  return (
    <div className="flex flex-col w-full min-h-0">
      <PageHeader>
        <PageTitle>{t("accounts.title")}</PageTitle>
        <span className="flex-1" />
        {!adding && (
          <Button type="button" size="sm" onClick={() => setAdding(true)}>
            {t("accounts.add")}
          </Button>
        )}
      </PageHeader>
      <div className="overflow-auto py-4 px-5 max-w-225">
        <p className="text-muted-foreground text-[12px]">{t("accounts.intro")}</p>
        {adding && <AddAccount onDone={() => setAdding(false)} />}
        <ItemGroup>
          {instances.map((instance) => (
            <AccountRow
              key={instance.id}
              instance={instance}
              onSetup={() => setSetupFor(instance)}
            />
          ))}
        </ItemGroup>
      </div>
      {setupFor && <SetupDialog instance={setupFor} onClose={() => setSetupFor(null)} />}
    </div>
  );
}
