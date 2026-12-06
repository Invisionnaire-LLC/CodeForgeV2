import { redeemPairing } from "@codeforge/client-runtime";
import { useNavigate } from "@tanstack/react-router";
import { type FormEvent, useEffect, useState } from "react";
import { deviceToken, useClient } from "../../client.tsx";
import { t } from "../../i18n/t.ts";

/** A name the user will recognize in the device list. */
function defaultLabel(): string {
  const ua = navigator.userAgent;
  if (/iPhone/i.test(ua)) return "iPhone";
  if (/iPad/i.test(ua)) return "iPad";
  if (/Android/i.test(ua)) return "Android phone";
  if (/Windows/i.test(ua)) return "Windows browser";
  if (/Mac/i.test(ua)) return "Mac browser";
  return "Browser";
}

/**
 * Pairing: the code arrives in the URL fragment (never sent to a server or logged) and is removed
 * from the address bar and history at once (08).
 */
function PairForm(props: { initialCode?: string; onPaired(): void }) {
  const [code, setCode] = useState(props.initialCode ?? "");
  const [label, setLabel] = useState(defaultLabel);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const submit = async (event?: FormEvent) => {
    event?.preventDefault();
    setBusy(true);
    setError(null);
    const result = await redeemPairing(
      window.location.origin,
      code,
      label.trim() || "Browser",
    ).catch(() => ({ error: { code: "offline", message: t("pair.offline") } }));
    setBusy(false);
    if ("error" in result) {
      setError(result.error.message);
      return;
    }
    deviceToken.set(result.token);
    props.onPaired();
  };
  return (
    <form className="pair-form" onSubmit={(e) => void submit(e)}>
      <label className="field-label">
        {t("pair.code")}
        <input
          className="input pair-code"
          value={code}
          autoComplete="one-time-code"
          spellCheck={false}
          onChange={(e) => setCode(e.target.value.toUpperCase())}
          placeholder={t("pair.codePlaceholder")}
        />
      </label>
      <label className="field-label">
        {t("pair.label")}
        <input className="input" value={label} onChange={(e) => setLabel(e.target.value)} />
      </label>
      {error && <p className="field-error small">{error}</p>}
      <div className="form-actions">
        <button
          type="submit"
          className="button button-primary"
          disabled={busy || code.trim().length < 4}
        >
          {busy ? t("pair.pairing") : t("pair.submit")}
        </button>
      </div>
    </form>
  );
}

export function PairPage() {
  const client = useClient();
  const navigate = useNavigate();
  const [code] = useState(
    () => new URLSearchParams(window.location.hash.slice(1)).get("code") ?? "",
  );
  useEffect(() => {
    // Strip the secret from the address bar and the history entry.
    if (window.location.hash) {
      window.history.replaceState(null, "", window.location.pathname + window.location.search);
    }
  }, []);
  return (
    <div className="auth-page">
      <div className="card auth-card">
        <h1>{t("pair.title")}</h1>
        <p className="small muted">{t("pair.body")}</p>
        <PairForm
          initialCode={code}
          onPaired={() => {
            client.reconnectNow();
            void navigate({ to: "/" });
          }}
        />
      </div>
    </div>
  );
}

/** Shown instead of the app when this browser has no valid token, or was revoked. */
export function SignInScreen(props: { revoked: boolean }) {
  const client = useClient();
  useEffect(() => {
    // A revoked token is worthless; do not keep it around.
    if (props.revoked) deviceToken.clear();
  }, [props.revoked]);
  return (
    <div className="auth-page">
      <div className="card auth-card">
        <h1>{props.revoked ? t("signin.revokedTitle") : t("signin.title")}</h1>
        <p className="small">{props.revoked ? t("signin.revokedBody") : t("signin.body")}</p>
        <p className="small muted">{t("signin.cli")}</p>
        <PairForm
          onPaired={() => {
            if (props.revoked) window.location.reload();
            else client.reconnectNow();
          }}
        />
      </div>
    </div>
  );
}
