import type { RemoteAccess } from "@codeforge/contracts";
import { useCallback, useEffect, useRef, useState } from "react";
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
    <div className="remote-command">
      <code ref={code} className="command-line">
        {props.command}
      </code>
      <button type="button" className="button button-small" onClick={() => void copy()}>
        {state === "copied"
          ? t("remote.copied")
          : state === "selected"
            ? t("remote.selected")
            : t("remote.copy")}
      </button>
    </div>
  );
}

function Tailscale(props: { access: RemoteAccess }) {
  const { access } = props;
  const { tailscale } = access;
  // Serve proxies to the loopback server; a TLS server has its own certificate, not a public one.
  const target = `${access.tls ? "https+insecure" : "http"}://127.0.0.1:${access.port}`;
  const servePort = tailscale.serveUrl ? new URL(tailscale.serveUrl).port || "443" : "443";
  return (
    <section className="card-section">
      <h3 className="section-title">{t("remote.tailscale")}</h3>
      {tailscale.state === "missing" && (
        <p className="small">
          {t("remote.tailscaleMissing")}{" "}
          <a href="https://tailscale.com/download" target="_blank" rel="noreferrer">
            {t("remote.tailscaleInstall")}
          </a>
        </p>
      )}
      {tailscale.state === "stopped" && <p className="small">{t("remote.tailscaleStopped")}</p>}
      {tailscale.state === "running" && !tailscale.serveUrl && (
        <>
          <p className="small">{t("remote.tailscaleServe")}</p>
          <CommandLine command={`tailscale serve --bg ${target}`} />
          {tailscale.dnsName && (
            <p className="small muted">
              {t("remote.tailscaleWillBe", { url: `https://${tailscale.dnsName}` })}
            </p>
          )}
        </>
      )}
      {tailscale.state === "running" && tailscale.serveUrl && (
        <>
          <p className="notice notice-info">
            {t("remote.tailscaleServing", { url: tailscale.serveUrl })}
          </p>
          <p className="small">{t("remote.tailscaleStop")}</p>
          <CommandLine command={`tailscale serve --https=${servePort} off`} />
        </>
      )}
    </section>
  );
}

function Ssh(props: { access: RemoteAccess }) {
  const { access } = props;
  const port = access.port;
  const local = `${access.tls ? "https" : "http"}://127.0.0.1:${port}`;
  return (
    <section className="card-section">
      <h3 className="section-title">{t("remote.ssh")}</h3>
      {!access.ssh.listening && <p className="notice notice-warning">{t("remote.sshOff")}</p>}
      <p className="small">{t("remote.sshBody")}</p>
      <CommandLine
        command={`ssh -N -L ${port}:127.0.0.1:${port} ${access.ssh.user}@${access.ssh.host}`}
      />
      <p className="small">{t("remote.sshThen", { url: local })}</p>
      <p className="small muted">{t("remote.sshHost", { host: access.ssh.host })}</p>
    </section>
  );
}

/**
 * Tunnels to this server (M8): Tailscale Serve and an SSH tunnel. CodeForge reads their state and
 * shows the commands; the user runs them, so it never changes their network on its own.
 */
export function RemoteAccessSection() {
  const client = useClient();
  const [access, setAccess] = useState<RemoteAccess | null>(null);
  const [checking, setChecking] = useState(false);
  const check = useCallback(() => {
    setChecking(true);
    client
      .call("server.remoteAccess", {})
      .then(
        (r) => setAccess(r as RemoteAccess),
        () => setAccess(null),
      )
      .finally(() => setChecking(false));
  }, [client]);
  useEffect(check, [check]);
  if (!access) return null;
  return (
    <div className="remote-access">
      <div className="remote-head">
        <h2 className="section-title">{t("remote.title")}</h2>
        <button type="button" className="button button-small" disabled={checking} onClick={check}>
          {checking ? t("remote.checking") : t("remote.check")}
        </button>
      </div>
      <p className="small muted">
        {access.loopback ? t("remote.introLoopback") : t("remote.introNetwork")}
      </p>
      <Tailscale access={access} />
      <Ssh access={access} />
    </div>
  );
}
