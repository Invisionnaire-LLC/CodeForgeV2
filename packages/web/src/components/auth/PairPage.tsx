import { redeemPairing } from "@codeforge/client-runtime";
import { useNavigate } from "@tanstack/react-router";
import { type FormEvent, useEffect, useState } from "react";
import { Button } from "~/components/ui/button.tsx";
import { FieldActions, FieldError, FieldLabel } from "~/components/ui/field.tsx";
import { Input } from "~/components/ui/input.tsx";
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
    <form className="flex flex-col gap-3 mt-3" onSubmit={(e) => void submit(e)}>
      <FieldLabel>
        {t("pair.code")}
        <Input
          className="font-mono text-[18px] tracking-[0.08em]"
          value={code}
          autoComplete="one-time-code"
          spellCheck={false}
          onChange={(e) => setCode(e.target.value.toUpperCase())}
          placeholder={t("pair.codePlaceholder")}
        />
      </FieldLabel>
      <FieldLabel>
        {t("pair.label")}
        <Input value={label} onChange={(e) => setLabel(e.target.value)} />
      </FieldLabel>
      {error && <FieldError>{error}</FieldError>}
      <FieldActions>
        <Button type="submit" variant="primary" disabled={busy || code.trim().length < 4}>
          {busy ? t("pair.pairing") : t("pair.submit")}
        </Button>
      </FieldActions>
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
    <div className="min-h-full flex items-center justify-center p-5">
      <div className="w-[min(440px,100%)] min-h-0 rounded-lg border border-border bg-card p-6 [&_h1]:mb-2 [&_h1]:text-[20px]">
        <h1>{t("pair.title")}</h1>
        <p className="text-[12px] text-muted-foreground">{t("pair.body")}</p>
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
    <div className="min-h-full flex items-center justify-center p-5">
      <div className="w-[min(440px,100%)] min-h-0 rounded-lg border border-border bg-card p-6 [&_h1]:mb-2 [&_h1]:text-[20px]">
        <h1>{props.revoked ? t("signin.revokedTitle") : t("signin.title")}</h1>
        <p className="text-[12px]">{props.revoked ? t("signin.revokedBody") : t("signin.body")}</p>
        <p className="text-[12px] text-muted-foreground">{t("signin.cli")}</p>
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
