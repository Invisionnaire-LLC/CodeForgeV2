import type { RemoteAccess } from "@codeforge/contracts";
import { useCallback, useEffect, useRef, useState } from "react";
import { Alert } from "~/components/ui/alert.tsx";
import { Button } from "~/components/ui/button.tsx";
import { CodeLine } from "~/components/ui/code.tsx";
import { FieldActions } from "~/components/ui/field.tsx";
import { useClient } from "../../client.tsx";
import { t } from "../../i18n/t.ts";

/**
 * A command to run by hand, with a copy button. Pages on plain-HTTP network addresses have no
 * clipboard access, so copying falls back to selecting the command for the user to copy.
 */
function CommandLine(props: { command: string }) {
  const [state, setState] = useState<"idle" | "copied" | "selected">("idle");
  const code = useRef<HTMLElement>(null);
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(props.command);
      setState("copied");
    } catch {
      if (code.current) window.getSelection()?.selectAllChildren(code.current);
      setState("selected");
    }
    window.setTimeout(() => setState("idle"), 2500);
  };
  return (
    <div className="mt-1.5 mb-2.5 flex items-center gap-2 rounded-[6px] border border-border bg-background px-2 py-1.5">
      <CodeLine ref={code} className="min-w-0 flex-1">
        {props.command}
      </CodeLine>
      <Button type="button" size="sm" onClick={() => void copy()}>
        {state === "copied"
          ? t("remote.copied")
          : state === "selected"
            ? t("remote.selected")
            : t("remote.copy")}
      </Button>
    </div>
  );
}

function Tailscale(props: { access: RemoteAccess }) {
  const { access } = props;
  const { tailscale } = access;
  // Serve proxies to the loopback server; a TLS server has its own certificate, not a public one.
  const target = `${access.tls ? "https+insecure" : "http"}://127.0.0.1:${access.port}`;
  const servePort = tailscale.serveUrl ? new URL(tailscale.serveUrl).port || "443" : "443";
  if (tailscale.state === "missing")
    return (
      <p className="text-[12px]">
        {t("remote.tailscaleMissing")}{" "}
        <a href="https://tailscale.com/download" target="_blank" rel="noreferrer">
          {t("remote.tailscaleInstall")}
        </a>
      </p>
    );
  if (tailscale.state === "stopped")
    return <p className="text-[12px]">{t("remote.tailscaleStopped")}</p>;
  if (!tailscale.serveUrl)
    return (
      <>
        <p className="text-[12px]">{t("remote.tailscaleServe")}</p>
        <CommandLine command={`tailscale serve --bg ${target}`} />
        {tailscale.dnsName && (
          <p className="text-[12px] text-muted-foreground">
            {t("remote.tailscaleWillBe", { url: `https://${tailscale.dnsName}` })}
          </p>
        )}
      </>
    );
  return (
    <>
      <Alert as="p">{t("remote.tailscaleServing", { url: tailscale.serveUrl })}</Alert>
      <p className="text-[12px]">{t("remote.tailscaleStop")}</p>
      <CommandLine command={`tailscale serve --https=${servePort} off`} />
    </>
  );
}

/**
 * Twingate (no detection): its Connector reaches this computer over the network, so this says
 * which addresses to give the Resource. Loopback names would point at each client's own device.
 */
function Twingate(props: { access: RemoteAccess }) {
  const { access } = props;
  const scheme = access.tls ? "https" : "http";
  const addresses = [...access.lanAddresses, access.ssh.host];
  return (
    <>
      {access.loopback ? (
        <Alert as="p" variant="warning">
          {t("remote.twingateLoopback")}
        </Alert>
      ) : access.lanAddresses.length === 0 ? (
        <Alert as="p" variant="warning">
          {t("remote.twingateNoAddress")}
        </Alert>
      ) : (
        <>
          <p className="text-[12px]">{t("remote.twingateResource", { port: access.port })}</p>
          {addresses.map((address) => (
            <CommandLine key={address} command={address} />
          ))}
          <p className="text-[12px] text-muted-foreground">{t("remote.twingateLoopbackName")}</p>
          <p className="text-[12px]">
            {t("remote.twingateThen", {
              url: `${scheme}://${access.lanAddresses[0]}:${access.port}`,
            })}
          </p>
          {!access.tls && (
            <p className="text-[12px] text-muted-foreground">{t("remote.twingatePlain")}</p>
          )}
        </>
      )}
      <p className="text-[12px]">
        <a href="https://www.twingate.com/docs/resources" target="_blank" rel="noreferrer">
          {t("remote.twingateDocs")}
        </a>
      </p>
    </>
  );
}

function Ssh(props: { access: RemoteAccess }) {
  const { access } = props;
  const port = access.port;
  const local = `${access.tls ? "https" : "http"}://127.0.0.1:${port}`;
  return (
    <>
      {!access.ssh.listening && (
        <Alert as="p" variant="warning">
          {t("remote.sshOff")}
        </Alert>
      )}
      <p className="text-[12px]">{t("remote.sshBody")}</p>
      <CommandLine
        command={`ssh -N -L ${port}:127.0.0.1:${port} ${access.ssh.user}@${access.ssh.host}`}
      />
      <p className="text-[12px]">{t("remote.sshThen", { url: local })}</p>
      <p className="text-[12px] text-muted-foreground">
        {t("remote.sshHost", { host: access.ssh.host })}
      </p>
    </>
  );
}

type Way = "tailscale" | "twingate" | "ssh";

/** One line under each way's name: where it stands on this computer. */
function wayHint(way: Way, access: RemoteAccess): string {
  if (way === "twingate")
    return access.loopback ? t("remote.hint.twingateLoopback") : t("remote.hint.twingate");
  if (way === "ssh") return access.ssh.listening ? t("remote.hint.ssh") : t("remote.hint.sshOff");
  const { state, serveUrl } = access.tailscale;
  if (state === "missing") return t("remote.hint.tailscaleMissing");
  if (state === "stopped") return t("remote.hint.tailscaleStopped");
  return serveUrl
    ? t("remote.hint.tailscaleServing", { url: serveUrl })
    : t("remote.hint.tailscale");
}

function Choice(props: { name: string; hint: string; onPick(): void }) {
  return (
    <li>
      <button
        type="button"
        className="border border-border rounded-sm py-3 px-3.5 my-2 mx-0 grid w-full text-left [font:inherit] text-inherit bg-transparent cursor-pointer hover:border-primary"
        onClick={props.onPick}
      >
        <strong>{props.name}</strong>
        <span className="text-[12px] text-muted-foreground">{props.hint}</span>
      </button>
    </li>
  );
}

/**
 * The first step of pairing: how the new device will reach this server. It lists the ways in
 * (this network, Tailscale Serve, Twingate, an SSH tunnel) with where each stands, and shows the
 * steps for the one picked. CodeForge reads their state and shows the commands; the user runs
 * them, so it never changes their network on its own (M8).
 */
export function ConnectionPicker(props: { onContinue(): void; onClose(): void }) {
  const client = useClient();
  const { onContinue } = props;
  const [access, setAccess] = useState<RemoteAccess | null>(null);
  const [checking, setChecking] = useState(false);
  const [way, setWay] = useState<Way | null>(null);
  const answered = useRef(false);
  const check = useCallback(() => {
    setChecking(true);
    client
      .call("server.remoteAccess", {})
      .then(
        (r) => {
          answered.current = true;
          setAccess(r as RemoteAccess);
        },
        () => {
          // With no answer there is nothing to choose from: go on to the code.
          if (!answered.current) onContinue();
        },
      )
      .finally(() => setChecking(false));
  }, [client, onContinue]);
  useEffect(check, [check]);
  if (!access) return <p className="text-[12px] text-muted-foreground">{t("remote.checking")}</p>;
  if (way) {
    return (
      <>
        <h3 className="text-[14px] mt-0 mr-0 mb-2.5 ml-0">{t(`remote.${way}`)}</h3>
        {way === "tailscale" && <Tailscale access={access} />}
        {way === "twingate" && <Twingate access={access} />}
        {way === "ssh" && <Ssh access={access} />}
        <FieldActions>
          <Button type="button" variant="quiet" onClick={() => setWay(null)}>
            {t("remote.back")}
          </Button>
          <Button type="button" disabled={checking} onClick={check}>
            {checking ? t("remote.checking") : t("remote.check")}
          </Button>
          <Button type="button" variant="primary" onClick={onContinue}>
            {t("remote.continue")}
          </Button>
        </FieldActions>
      </>
    );
  }
  const address = access.loopback ? undefined : access.lanAddresses[0];
  return (
    <>
      <p className="text-[12px]">
        {access.loopback ? t("remote.introLoopback") : t("remote.introNetwork")}
      </p>
      <ul className="list-none p-0">
        {address && (
          <Choice
            name={t("remote.network")}
            hint={t("remote.hint.network", {
              url: `${access.tls ? "https" : "http"}://${address}:${access.port}`,
            })}
            onPick={onContinue}
          />
        )}
        {(["tailscale", "twingate", "ssh"] as const).map((w) => (
          <Choice
            key={w}
            name={t(`remote.${w}`)}
            hint={wayHint(w, access)}
            onPick={() => setWay(w)}
          />
        ))}
        <Choice name={t("remote.other")} hint={t("remote.hint.other")} onPick={onContinue} />
      </ul>
      <FieldActions>
        <Button type="button" variant="quiet" onClick={props.onClose}>
          {t("rollback.cancel")}
        </Button>
      </FieldActions>
    </>
  );
}
