import { type FormEvent, useEffect, useState } from "react";
import { useClient, useShell } from "../../client.tsx";
import { errorText, t } from "../../i18n/t.ts";
import { Dialog } from "../Dialog.tsx";
import { Identity, SignInTerminal } from "./AccountsPage.tsx";
import { addAccountStep } from "./accountStatus.ts";
import { kindLabel } from "./kinds.ts";

/**
 * "Add Claude account" from the sidebar's account menu, as in the earlier CodeForge: a name, then
 * the new account's own config folder and a terminal to sign it in. Done makes it the account
 * new threads start on (decision 248).
 */
export function AddClaudeAccount(props: { onClose(): void; onAdded(instanceId: string): void }) {
  const client = useClient();
  const instances = useShell((s) => s.instances);
  const [name, setName] = useState("Work");
  const [proposed, setProposed] = useState("");
  const [home, setHome] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const short = name.trim() || "Personal";
  const label = `${kindLabel("claude")} ${short}`;
  const at = addAccountStep(home, instances);
  const account = "instanceId" in at ? instances.find((i) => i.id === at.instanceId) : undefined;

  useEffect(() => {
    if (home !== null) return;
    let live = true;
    client.call("instance.proposeHome", { kind: "claude", label: short }).then(
      (r) => {
        if (live) setProposed((r as { homeDir: string }).homeDir);
      },
      () => {},
    );
    return () => {
      live = false;
    };
  }, [client, short, home]);

  const add = async (event: FormEvent) => {
    event.preventDefault();
    if (busy || !proposed) return;
    // Claude has an account already, so this one needs a name of its own (decision 251).
    if (!name.trim()) {
      setError(t("accounts.nameRequired", { provider: kindLabel("claude") }));
      return;
    }
    setBusy(true);
    setError(null);
    const result = await client.command("instance.add", {
      kind: "claude",
      label,
      homeDir: proposed,
    });
    setBusy(false);
    if (result.status === "rejected") setError(errorText(result.error.code));
    else setHome(proposed);
  };
  const check = async () => {
    if (!account || busy) return;
    setBusy(true);
    await client.call("instance.checkAuth", { instanceId: account.id }).catch(() => {});
    setBusy(false);
  };

  return (
    <Dialog
      title={account ? account.label : t("accounts.addClaude")}
      onClose={props.onClose}
      wide={at.step === "sign-in"}
    >
      <p className="small">{t("accounts.addClaudeBody")}</p>
      {at.step === "name" && (
        <form className="form-grid" onSubmit={(e) => void add(e)}>
          <label className="field-label form-wide">
            {t("accounts.name")}
            <input
              className="input"
              value={name}
              autoFocus
              onChange={(e) => setName(e.target.value)}
            />
            {proposed && (
              <span className="field-hint">
                {t("accounts.addClaudeFolder", { folder: proposed })}
              </span>
            )}
          </label>
          {error && <p className="field-error small form-wide">{error}</p>}
          <div className="form-actions form-wide">
            <button type="button" className="button button-quiet" onClick={props.onClose}>
              {t("addProject.cancel")}
            </button>
            <button type="submit" className="button button-primary" disabled={busy || !proposed}>
              {t("accounts.addClaudeContinue")}
            </button>
          </div>
        </form>
      )}
      {at.step === "adding" && <p className="small muted">{t("git.working")}</p>}
      {at.step === "sign-in" && account && (
        <>
          <p className="small">{t("accounts.addClaudeSignIn")}</p>
          <SignInTerminal instanceId={account.id} />
          <div className="form-actions">
            <button type="button" className="button button-quiet" onClick={props.onClose}>
              {t("accounts.addClaudeLater")}
            </button>
            <button type="button" className="button" disabled={busy} onClick={() => void check()}>
              {busy ? t("git.working") : t("accounts.checkAuth")}
            </button>
          </div>
        </>
      )}
      {at.step === "signed-in" && account && (
        <>
          <p className="small">
            {t("accounts.identity")}: <Identity value={account.identity} />
          </p>
          <p className="small muted">{t("accounts.addClaudeReady")}</p>
          <div className="form-actions">
            <button
              type="button"
              className="button button-primary"
              onClick={() => props.onAdded(account.id)}
            >
              {t("accounts.setupDone")}
            </button>
          </div>
        </>
      )}
    </Dialog>
  );
}
