import { type FormEvent, useEffect, useState } from "react";
import { Button } from "~/components/ui/button.tsx";
import { Dialog, DialogTitle } from "~/components/ui/dialog.tsx";
import { FieldActions, FieldDescription, FieldError, FieldLabel } from "~/components/ui/field.tsx";
import { Input } from "~/components/ui/input.tsx";
import { useClient, useShell } from "../../client.tsx";
import { errorText, t } from "../../i18n/t.ts";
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
    <Dialog onClose={props.onClose} size={at.step === "sign-in" ? "wide" : "default"}>
      <DialogTitle>{account ? account.label : t("accounts.addClaude")}</DialogTitle>
      <p className="text-[12px]">{t("accounts.addClaudeBody")}</p>
      {at.step === "name" && (
        <form
          className="grid [grid-template-columns:1fr_1fr] gap-2.5"
          onSubmit={(e) => void add(e)}
        >
          <FieldLabel className="col-span-full">
            {t("accounts.name")}
            <Input value={name} autoFocus onChange={(e) => setName(e.target.value)} />
            {proposed && (
              <FieldDescription as="span">
                {t("accounts.addClaudeFolder", { folder: proposed })}
              </FieldDescription>
            )}
          </FieldLabel>
          {error && <FieldError className="col-span-full">{error}</FieldError>}
          <FieldActions className="col-span-full">
            <Button type="button" variant="quiet" onClick={props.onClose}>
              {t("addProject.cancel")}
            </Button>
            <Button type="submit" variant="primary" disabled={busy || !proposed}>
              {t("accounts.addClaudeContinue")}
            </Button>
          </FieldActions>
        </form>
      )}
      {at.step === "adding" && (
        <p className="text-[12px] text-muted-foreground">{t("git.working")}</p>
      )}
      {at.step === "sign-in" && account && (
        <>
          <p className="text-[12px]">{t("accounts.addClaudeSignIn")}</p>
          <SignInTerminal instanceId={account.id} />
          <FieldActions>
            <Button type="button" variant="quiet" onClick={props.onClose}>
              {t("accounts.addClaudeLater")}
            </Button>
            <Button type="button" disabled={busy} onClick={() => void check()}>
              {busy ? t("git.working") : t("accounts.checkAuth")}
            </Button>
          </FieldActions>
        </>
      )}
      {at.step === "signed-in" && account && (
        <>
          <p className="text-[12px]">
            {t("accounts.identity")}: <Identity value={account.identity} />
          </p>
          <p className="text-[12px] text-muted-foreground">{t("accounts.addClaudeReady")}</p>
          <FieldActions>
            <Button type="button" variant="primary" onClick={() => props.onAdded(account.id)}>
              {t("accounts.setupDone")}
            </Button>
          </FieldActions>
        </>
      )}
    </Dialog>
  );
}
