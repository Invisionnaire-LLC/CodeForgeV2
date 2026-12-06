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

/**
 * Twingate (no detection): its Connector reaches this computer over the network, so the card says
 * which addresses to give the Resource. Loopback names would point at each client's own device.
 */
function Twingate(props: { access: RemoteAccess }) {
  const { access } = props;
  const scheme = access.tls ? "https" : "http";
  const addresses = [...access.lanAddresses, access.ssh.host];
  return (
    <section className="card-section">
      <h3 className="section-title">{t("remote.twingate")}</h3>
      <p className="small">{t("remote.twingateAbout")}</p>
      {access.loopback ? (
        <p className="notice notice-warning">{t("remote.twingateLoopback")}</p>
      ) : access.lanAddresses.length === 0 ? (
        <p className="notice notice-warning">{t("remote.twingateNoAddress")}</p>
      ) : (
        <>
          <p className="small">{t("remote.twingateResource", { port: access.port })}</p>
          {addresses.map((address) => (
            <CommandLine key={address} command={address} />
          ))}
          <p className="small muted">{t("remote.twingateLoopbackName")}</p>
          <p className="small">
            {t("remote.twingateThen", {
              url: `${scheme}://${access.lanAddresses[0]}:${access.port}`,
            })}
          </p>
          {!access.tls && <p className="small muted">{t("remote.twingatePlain")}</p>}
        </>
      )}
      <p className="small">
        <a href="https://www.twingate.com/docs/resources" target="_blank" rel="noreferrer">
          {t("remote.twingateDocs")}
        </a>
      </p>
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
 * Tunnels to this server (M8): Tailscale Serve, Twingate and an SSH tunnel. CodeForge reads their state and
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
      <Twingate access={access} />
      <Ssh access={access} />
    </div>
  );
}
