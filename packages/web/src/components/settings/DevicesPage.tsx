import { ServiceCallError } from "@codeforge/client-runtime";
import type {
  DeviceList,
  DeviceView,
  NetworkInfo,
  PairingOffer,
  RuntimeMode,
  Scope,
} from "@codeforge/contracts";
import qrcode from "qrcode-generator";
import { useCallback, useEffect, useMemo, useState } from "react";
import { useClient, useConnection, useWhoAmI } from "../../client.tsx";
import { errorText, t } from "../../i18n/t.ts";
import { Dialog } from "../Dialog.tsx";
import { ConnectionPicker } from "./ConnectionPicker.tsx";

const SCOPES: readonly Scope[] = ["read", "run", "files-write", "terminal", "admin"];
const MODES: readonly RuntimeMode[] = ["supervised", "auto-edit", "full-access"];

function Qr(props: { text: string }) {
  const src = useMemo(() => {
    const qr = qrcode(0, "M");
    qr.addData(props.text);
    qr.make();
    return qr.createDataURL(5, 8);
  }, [props.text]);
  return <img className="qr" src={src} alt={t("devices.qrAlt")} width={220} height={220} />;
}

function Countdown(props: { until: number }) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, []);
  const left = Math.max(0, Math.round((props.until - now) / 1000));
  return (
    <span className={left === 0 ? "field-error" : "muted"}>
      {left === 0
        ? t("devices.expired")
        : t("devices.expiresIn", {
            time: `${Math.floor(left / 60)}:${String(left % 60).padStart(2, "0")}`,
          })}
    </span>
  );
}

/**
 * Pairing in three steps: how the device will reach this server, its scopes and ceiling, then
 * the code, link and QR (S50).
 */
function PairDialog(props: { onClose(): void }) {
  const client = useClient();
  const me = useWhoAmI();
  const [label, setLabel] = useState("");
  const [scopes, setScopes] = useState<Scope[]>(["read", "run"]);
  const [ceiling, setCeiling] = useState<RuntimeMode>("supervised");
  const [offer, setOffer] = useState<PairingOffer | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [reached, setReached] = useState(false);
  const toForm = useCallback(() => setReached(true), []);
  const create = async () => {
    try {
      setError(null);
      setOffer(
        (await client.call("device.createPairing", {
          ...(label.trim() ? { label: label.trim() } : {}),
          scopes,
          modeCeiling: ceiling,
        })) as PairingOffer,
      );
    } catch (e) {
      setError(errorText(e instanceof ServiceCallError ? e.code : "internal"));
    }
  };
  const held = (s: Scope) => me === null || me.scopes.includes(s);
  return (
    <Dialog title={t("devices.pairTitle")} onClose={props.onClose} wide>
      {!reached ? (
        <ConnectionPicker onContinue={toForm} onClose={props.onClose} />
      ) : !offer ? (
        <>
          <p className="small">{t("devices.pairBody")}</p>
          <label className="field-label">
            {t("devices.label")}
            <input
              className="input"
              value={label}
              placeholder={t("devices.labelHint")}
              onChange={(e) => setLabel(e.target.value)}
            />
          </label>
          <fieldset className="radio-group">
            <legend className="field-label">{t("devices.scopes")}</legend>
            {SCOPES.map((s) => (
              <label key={s} className="checkbox-label">
                <input
                  type="checkbox"
                  disabled={!held(s) || s === "read"}
                  checked={scopes.includes(s)}
                  onChange={(e) =>
                    setScopes((list) =>
                      e.target.checked ? [...list, s] : list.filter((x) => x !== s),
                    )
                  }
                />
                <span>
                  <strong>{t(`scope.${s}`)}</strong>{" "}
                  <span className="muted small">{t(`scope.${s}.hint`)}</span>
                </span>
              </label>
            ))}
          </fieldset>
          <label className="field-label">
            {t("devices.ceiling")}
            <select
              className="input"
              value={ceiling}
              onChange={(e) => setCeiling(e.target.value as RuntimeMode)}
            >
              {MODES.map((m) => (
                <option key={m} value={m}>
                  {t(`mode.${m}`)}
                </option>
              ))}
            </select>
            <span className="field-hint">{t("devices.ceilingHint")}</span>
          </label>
          {(scopes.includes("terminal") || ceiling === "full-access") && (
            <p className="notice notice-warning">{t("devices.shellWarning")}</p>
          )}
          {error && <p className="field-error small">{error}</p>}
          <div className="form-actions">
            <button type="button" className="button button-quiet" onClick={props.onClose}>
              {t("rollback.cancel")}
            </button>
            <button type="button" className="button button-primary" onClick={() => void create()}>
              {t("devices.createOffer")}
            </button>
          </div>
        </>
      ) : (
        <div className="pair-offer">
          {offer.loopbackOnly && (
            <p className="notice notice-warning">{t("devices.loopbackOnly")}</p>
          )}
          <div className="pair-offer-body">
            {offer.urls[0] && <Qr text={offer.urls[0]} />}
            <div>
              <p className="small">{t("devices.scanOrOpen")}</p>
              <p className="pair-code-display">{offer.code}</p>
              <Countdown until={offer.expiresAt} />
              <ul className="pair-urls small">
                {offer.urls.map((u) => (
                  <li key={u}>
                    <code>{u}</code>
                  </li>
                ))}
              </ul>
            </div>
          </div>
          <div className="form-actions">
            <button
              type="button"
              className="button button-quiet"
              onClick={() => {
                void client.call("device.cancelPairing", { pairingId: offer.id }).catch(() => {});
                props.onClose();
              }}
            >
              {t("devices.cancelOffer")}
            </button>
            <button type="button" className="button button-primary" onClick={props.onClose}>
              {t("accounts.setupDone")}
            </button>
          </div>
        </div>
      )}
    </Dialog>
  );
}

function DeviceRow(props: { device: DeviceView; onChanged(): void }) {
  const client = useClient();
  const { device } = props;
  const [error, setError] = useState<string | null>(null);
  const revoke = async () => {
    if (!window.confirm(t("devices.revokeConfirm", { device: device.label }))) return;
    try {
      await client.call("device.revoke", { deviceId: device.id });
      props.onChanged();
    } catch (e) {
      setError(errorText(e instanceof ServiceCallError ? e.code : "internal"));
    }
  };
  return (
    <li className="account-row">
      <div className="account-main">
        <div className="account-title">
          <strong>{device.label}</strong>
          {device.current && <span className="chip account-ok">{t("devices.thisDevice")}</span>}
          <span className="chip">{t(`devices.kind.${device.kind}`)}</span>
        </div>
        <dl className="account-facts small">
          <dt>{t("devices.scopes")}</dt>
          <dd>{device.scopes.map((s) => t(`scope.${s}`)).join(", ")}</dd>
          <dt>{t("devices.ceiling")}</dt>
          <dd>{t(`mode.${device.modeCeiling}`)}</dd>
          <dt>{t("devices.lastSeen")}</dt>
          <dd>{device.lastSeenAt ? new Date(device.lastSeenAt).toLocaleString() : "—"}</dd>
        </dl>
        {error && <p className="field-error small">{error}</p>}
      </div>
      <div className="account-actions">
        {!device.current && device.kind !== "local" && (
          <button
            type="button"
            className="button button-small button-danger"
            onClick={() => void revoke()}
          >
            {t("devices.revoke")}
          </button>
        )}
      </div>
    </li>
  );
}

/** Devices that may connect, pairing new ones, and how this server is reachable (08). */
export function DevicesPage() {
  const client = useClient();
  const [list, setList] = useState<DeviceList | null>(null);
  const [network, setNetwork] = useState<NetworkInfo | null>(null);
  const [pairing, setPairing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const live = useConnection((s) => s.status === "live");
  const refresh = useCallback(() => {
    if (!live) return;
    setError(null);
    client.call("device.list", {}).then(
      (r) => setList(r as DeviceList),
      (e: unknown) => setError(errorText(e instanceof ServiceCallError ? e.code : "internal")),
    );
    client.call("server.network", {}).then(
      (r) => setNetwork(r as NetworkInfo),
      () => {},
    );
  }, [client, live]);
  useEffect(refresh, [refresh]);
  return (
    <div className="settings-page">
      <header className="thread-header">
        <h1 className="thread-heading">{t("devices.title")}</h1>
        <span className="thread-header-spacer" />
        <button type="button" className="button button-small" onClick={() => setPairing(true)}>
          {t("devices.pair")}
        </button>
      </header>
      <div className="settings-body">
        {network &&
          (network.lan ? (
            <p className="notice notice-warning">
              {t("devices.lanOn", { addresses: network.addresses.join(", ") })}
            </p>
          ) : (
            <p className="small muted">{t("devices.lanOff")}</p>
          ))}
        {error && <p className="field-error small">{error}</p>}
        <ul className="account-list">
          {list?.devices.map((d) => (
            <DeviceRow key={d.id} device={d} onChanged={refresh} />
          ))}
        </ul>
        {list && list.pairings.length > 0 && (
          <p className="small muted">{t("devices.openOffers", { count: list.pairings.length })}</p>
        )}
      </div>
      {pairing && (
        <PairDialog
          onClose={() => {
            setPairing(false);
            refresh();
          }}
        />
      )}
    </div>
  );
}
