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
import { Alert } from "~/components/ui/alert.tsx";
import { Badge } from "~/components/ui/badge.tsx";
import { Button } from "~/components/ui/button.tsx";
import { Dialog, DialogTitle } from "~/components/ui/dialog.tsx";
import { FieldActions, FieldDescription, FieldError, FieldLabel } from "~/components/ui/field.tsx";
import { Input, NativeSelect } from "~/components/ui/input.tsx";
import { Item, ItemFacts, ItemGroup, ItemTitle } from "~/components/ui/item.tsx";
import { PageHeader, PageTitle } from "~/components/ui/page-header.tsx";
import { useClient, useConnection, useWhoAmI } from "../../client.tsx";
import { errorText, t } from "../../i18n/t.ts";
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
  return (
    <img
      className="[image-rendering:pixelated] bg-[#fff] rounded-sm"
      src={src}
      alt={t("devices.qrAlt")}
      width={220}
      height={220}
    />
  );
}

function Countdown(props: { until: number }) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, []);
  const left = Math.max(0, Math.round((props.until - now) / 1000));
  return (
    <span className={left === 0 ? "text-[12px] text-destructive" : "text-muted-foreground"}>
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
    <Dialog onClose={props.onClose} size="wide">
      <DialogTitle>{t("devices.pairTitle")}</DialogTitle>
      {!reached ? (
        <ConnectionPicker onContinue={toForm} onClose={props.onClose} />
      ) : !offer ? (
        <>
          <p className="text-[12px]">{t("devices.pairBody")}</p>
          <FieldLabel>
            {t("devices.label")}
            <Input
              value={label}
              placeholder={t("devices.labelHint")}
              onChange={(e) => setLabel(e.target.value)}
            />
          </FieldLabel>
          <fieldset className="border-0 p-0 mt-0 mr-0 mb-3 ml-0 flex flex-col gap-1">
            <FieldLabel as="legend">{t("devices.scopes")}</FieldLabel>
            {SCOPES.map((s) => (
              <label key={s} className="inline-flex items-center gap-1.5">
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
                  <span className="text-muted-foreground text-[12px]">{t(`scope.${s}.hint`)}</span>
                </span>
              </label>
            ))}
          </fieldset>
          <FieldLabel>
            {t("devices.ceiling")}
            <NativeSelect
              value={ceiling}
              onChange={(e) => setCeiling(e.target.value as RuntimeMode)}
            >
              {MODES.map((m) => (
                <option key={m} value={m}>
                  {t(`mode.${m}`)}
                </option>
              ))}
            </NativeSelect>
            <FieldDescription as="span">{t("devices.ceilingHint")}</FieldDescription>
          </FieldLabel>
          {(scopes.includes("terminal") || ceiling === "full-access") && (
            <Alert as="p" variant="warning">
              {t("devices.shellWarning")}
            </Alert>
          )}
          {error && <FieldError>{error}</FieldError>}
          <FieldActions>
            <Button type="button" variant="quiet" onClick={props.onClose}>
              {t("rollback.cancel")}
            </Button>
            <Button type="button" variant="primary" onClick={() => void create()}>
              {t("devices.createOffer")}
            </Button>
          </FieldActions>
        </>
      ) : (
        <div className="pair-offer">
          {offer.loopbackOnly && (
            <Alert as="p" variant="warning">
              {t("devices.loopbackOnly")}
            </Alert>
          )}
          <div className="flex gap-5 items-start flex-wrap">
            {offer.urls[0] && <Qr text={offer.urls[0]} />}
            <div>
              <p className="text-[12px]">{t("devices.scanOrOpen")}</p>
              <p className="font-mono text-[28px] [letter-spacing:0.12em] my-2 mx-0">
                {offer.code}
              </p>
              <Countdown until={offer.expiresAt} />
              <ul className="text-[12px] pl-4.5 wrap-anywhere">
                {offer.urls.map((u) => (
                  <li key={u}>
                    <code>{u}</code>
                  </li>
                ))}
              </ul>
            </div>
          </div>
          <FieldActions>
            <Button
              type="button"
              variant="quiet"
              onClick={() => {
                void client.call("device.cancelPairing", { pairingId: offer.id }).catch(() => {});
                props.onClose();
              }}
            >
              {t("devices.cancelOffer")}
            </Button>
            <Button type="button" variant="primary" onClick={props.onClose}>
              {t("accounts.setupDone")}
            </Button>
          </FieldActions>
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
    <Item>
      <div className="account-main">
        <ItemTitle>
          <strong>{device.label}</strong>
          {device.current && <Badge variant="success">{t("devices.thisDevice")}</Badge>}
          <Badge>{t(`devices.kind.${device.kind}`)}</Badge>
        </ItemTitle>
        <ItemFacts className="text-[12px]">
          <dt>{t("devices.scopes")}</dt>
          <dd>{device.scopes.map((s) => t(`scope.${s}`)).join(", ")}</dd>
          <dt>{t("devices.ceiling")}</dt>
          <dd>{t(`mode.${device.modeCeiling}`)}</dd>
          <dt>{t("devices.lastSeen")}</dt>
          <dd>{device.lastSeenAt ? new Date(device.lastSeenAt).toLocaleString() : "—"}</dd>
        </ItemFacts>
        {error && <FieldError>{error}</FieldError>}
      </div>
      <div className="flex flex-wrap [align-content:flex-start] justify-end gap-1.5 max-w-[45%]">
        {!device.current && device.kind !== "local" && (
          <Button type="button" variant="destructive" size="sm" onClick={() => void revoke()}>
            {t("devices.revoke")}
          </Button>
        )}
      </div>
    </Item>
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
    <div className="flex flex-col w-full min-h-0">
      <PageHeader>
        <PageTitle>{t("devices.title")}</PageTitle>
        <span className="flex-1" />
        <Button type="button" size="sm" onClick={() => setPairing(true)}>
          {t("devices.pair")}
        </Button>
      </PageHeader>
      <div className="overflow-auto py-4 px-5 max-w-225">
        {network &&
          (network.lan ? (
            <Alert as="p" variant="warning">
              {t("devices.lanOn", { addresses: network.addresses.join(", ") })}
            </Alert>
          ) : (
            <p className="text-[12px] text-muted-foreground">{t("devices.lanOff")}</p>
          ))}
        {error && <FieldError>{error}</FieldError>}
        <ItemGroup>
          {list?.devices.map((d) => (
            <DeviceRow key={d.id} device={d} onChanged={refresh} />
          ))}
        </ItemGroup>
        {list && list.pairings.length > 0 && (
          <p className="text-[12px] text-muted-foreground">
            {t("devices.openOffers", { count: list.pairings.length })}
          </p>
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
