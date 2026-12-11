import { acpAgentId } from "@codeforge/contracts";
import { useNavigate } from "@tanstack/react-router";
import { Pencil, Settings } from "lucide-react";
import { useState } from "react";
import { Badge } from "~/components/ui/badge.tsx";
import { Button } from "~/components/ui/button.tsx";
import { Dialog, DialogTitle } from "~/components/ui/dialog.tsx";
import { FieldActions } from "~/components/ui/field.tsx";
import { ItemFacts } from "~/components/ui/item.tsx";
import { useCan, useShell } from "../../client.tsx";
import { t } from "../../i18n/t.ts";
import { ProviderIcon } from "../../icons/ProviderIcon.tsx";
import { currentLimits, LimitMeters } from "../UsageLimits.tsx";
import { AccountConnectors } from "./AccountConnectors.tsx";
import { AccountLocalMcp } from "./AccountLocalMcp.tsx";
import {
  AccountForm,
  IdentityFact,
  launchLine,
  statusText,
  TONE_VARIANT,
} from "./AccountsPage.tsx";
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
      <Dialog onClose={props.onClose}>
        <DialogTitle>{t("accounts.title")}</DialogTitle>
        <p className="text-[12px] text-muted-foreground">{t("accounts.gone")}</p>
        <FieldActions>
          <Button type="button" variant="primary" onClick={props.onClose}>
            {t("hooks.close")}
          </Button>
        </FieldActions>
      </Dialog>
    );
  }
  if (editing) {
    return (
      <Dialog onClose={props.onClose}>
        <DialogTitle>{t("accounts.editTitle", { account: instance.label })}</DialogTitle>
        <AccountForm
          instance={instance}
          onDone={() => setEditing(false)}
          onCancel={() => setEditing(false)}
        />
      </Dialog>
    );
  }
  const acp = acpAgentId(instance.kind) !== null;
  const cli = instance.kind !== "replay";
  return (
    <Dialog onClose={props.onClose}>
      <DialogTitle>{instance.label}</DialogTitle>
      <ItemFacts className="gap-y-2 gap-x-4 mt-1 mr-0 mb-3.5 ml-0 items-center">
        <dt>{t("accounts.kind")}</dt>
        <dd className="inline-flex items-center gap-1.5">
          <ProviderIcon kind={instance.kind} size={16} />
          {kindLabel(instance.kind)}
        </dd>
        <dt>{t("accounts.status")}</dt>
        <dd>
          <Badge variant={TONE_VARIANT[accountStatus(instance).tone]}>{statusText(instance)}</Badge>
        </dd>
        {cli && !acp && (
          <>
            <IdentityFact instance={instance} />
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
      </ItemFacts>
      {instance.kind === "claude" && <AccountConnectors instance={instance} />}
      {instance.kind === "claude" && <AccountLocalMcp instance={instance} />}
      <FieldActions>
        {admin && (
          <Button
            type="button"
            variant="quiet"
            className="inline-flex items-center gap-1.5 mr-auto"
            onClick={() => {
              props.onClose();
              void navigate({
                to: "/settings/accounts/$instanceId",
                params: { instanceId: instance.id },
              });
            }}
          >
            <Settings size={14} aria-hidden="true" />
            {t("accounts.allSettings")}
          </Button>
        )}
        <Button type="button" variant="quiet" onClick={props.onClose}>
          {t("hooks.close")}
        </Button>
        {admin && (
          <Button
            type="button"
            variant="primary"
            className="inline-flex items-center gap-1.5"
            onClick={() => setEditing(true)}
          >
            <Pencil size={14} aria-hidden="true" />
            {t("accounts.edit")}
          </Button>
        )}
      </FieldActions>
    </Dialog>
  );
}
