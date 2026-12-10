import { acpAgentId } from "@codeforge/contracts";
import { useNavigate } from "@tanstack/react-router";
import { Pencil, Settings } from "lucide-react";
import { useState } from "react";
import { useCan, useShell } from "../../client.tsx";
import { t } from "../../i18n/t.ts";
import { ProviderIcon } from "../../icons/ProviderIcon.tsx";
import { Dialog } from "../Dialog.tsx";
import { currentLimits, LimitMeters } from "../UsageLimits.tsx";
import { AccountConnectors } from "./AccountConnectors.tsx";
import { AccountLocalMcp } from "./AccountLocalMcp.tsx";
import { AccountForm, Identity, launchLine, statusText } from "./AccountsPage.tsx";
import { accountStatus } from "./accountStatus.ts";
import { kindLabel } from "./kinds.ts";

/**
 * One account at a glance, opened from the eye beside it in the sidebar's account menu
 * (decision 226): what it is, how its sign-in stands and what it has used. Edit changes the
 * settings that tell accounts apart, in place; All settings goes on to the Accounts page.
 */
export function AccountDialog(props: { instanceId: string; onClose(): void }) {
  const instance = useShell((s) => s.instances.find((i) => i.id === props.instanceId));
  const admin = useCan("admin");
  const navigate = useNavigate();
  const [editing, setEditing] = useState(false);
  if (!instance) {
    return (
      <Dialog title={t("accounts.title")} onClose={props.onClose}>
        <p className="small muted">{t("accounts.gone")}</p>
        <div className="form-actions">
          <button type="button" className="button button-primary" onClick={props.onClose}>
            {t("hooks.close")}
          </button>
        </div>
      </Dialog>
    );
  }
  if (editing) {
    return (
      <Dialog title={t("accounts.editTitle", { account: instance.label })} onClose={props.onClose}>
        <AccountForm instance={instance} onDone={() => setEditing(false)} />
      </Dialog>
    );
  }
  const acp = acpAgentId(instance.kind) !== null;
  const cli = instance.kind !== "replay";
  return (
    <Dialog title={instance.label} onClose={props.onClose}>
      <dl className="account-facts account-view">
        <dt>{t("accounts.kind")}</dt>
        <dd className="icon-label">
          <ProviderIcon kind={instance.kind} size={16} />
          {kindLabel(instance.kind)}
        </dd>
        <dt>{t("accounts.status")}</dt>
        <dd>
          <span className={`chip account-status account-${accountStatus(instance).tone}`}>
            {statusText(instance)}
          </span>
        </dd>
        {cli && !acp && (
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
        {acp && (
          <>
            <dt>{t("accounts.agentStarts")}</dt>
            <dd>
              <code>{launchLine(instance)}</code>
            </dd>
          </>
        )}
        {cli && (
          <>
            <dt>{acp ? t("accounts.agentVersion") : t("accounts.cli")}</dt>
            <dd>{instance.cliVersion ?? "—"}</dd>
          </>
        )}
        {instance.catalog?.models.length ? (
          <>
            <dt>{t("accounts.models")}</dt>
            <dd>
              {t("accounts.modelCount", {
                count: instance.catalog.models.length,
                source: t(`accounts.source.${instance.catalog.source}`),
              })}
            </dd>
          </>
        ) : null}
        {currentLimits(instance.limits, Date.now()).length > 0 && (
          <>
            <dt>{t("limits.label")}</dt>
            <dd>
              <LimitMeters instance={instance} />
            </dd>
          </>
        )}
      </dl>
      {instance.kind === "claude" && <AccountConnectors instance={instance} />}
      {instance.kind === "claude" && <AccountLocalMcp instance={instance} />}
      <div className="form-actions">
        {admin && (
          <button
            type="button"
            className="button button-quiet icon-label account-all"
            onClick={() => {
              props.onClose();
              void navigate({ to: "/settings/accounts" });
            }}
          >
            <Settings size={14} aria-hidden="true" />
            {t("accounts.allSettings")}
          </button>
        )}
        <button type="button" className="button button-quiet" onClick={props.onClose}>
          {t("hooks.close")}
        </button>
        {admin && (
          <button
            type="button"
            className="button button-primary icon-label"
            onClick={() => setEditing(true)}
          >
            <Pencil size={14} aria-hidden="true" />
            {t("accounts.edit")}
          </button>
        )}
      </div>
    </Dialog>
  );
}
