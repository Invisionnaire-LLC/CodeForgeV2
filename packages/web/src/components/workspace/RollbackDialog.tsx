import type { CheckpointPreview, RunView } from "@codeforge/contracts";
import { useState } from "react";
import { Alert } from "~/components/ui/alert.tsx";
import { Button } from "~/components/ui/button.tsx";
import { Dialog, DialogTitle } from "~/components/ui/dialog.tsx";
import { FieldActions, FieldError } from "~/components/ui/field.tsx";
import { useClient, useShell } from "../../client.tsx";
import { errorText, t } from "../../i18n/t.ts";
import type { WorkspaceUi } from "./context.tsx";
import { useCall } from "./useCall.ts";

const list = (files: readonly string[]) =>
  files.length > 12
    ? `${files.slice(0, 12).join(", ")} … (+${files.length - 12})`
    : files.join(", ");

/**
 * Rollback with a preview of exactly what changes (S31, S33). Without conversation rollback the
 * dialog offers "restore files only" and says the agent still remembers (S32).
 */
export function RollbackDialog(props: { ui: WorkspaceUi; run: RunView; onClose(): void }) {
  const client = useClient();
  const { ui, run } = props;
  const instanceId = useShell((s) => s.threads[ui.threadId]?.instanceId);
  const canRollback = useShell(
    (s) => s.instances.find((i) => i.id === instanceId)?.capabilities.rollback === "conversation",
  );
  const [position, setPosition] = useState<"before" | "after">("before");
  const [discard, setDiscard] = useState(false);
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  const preview = useCall<CheckpointPreview>(
    "checkpoint.preview",
    { threadId: ui.threadId, targetRunId: run.id, position },
    `${run.id}:${position}`,
  );
  const p = preview.data;
  const blocked = p?.blocked && p.blocked.code !== "capability_unsupported" ? p.blocked : null;
  const needsDiscard = (p?.dirty.length ?? 0) > 0;
  const ready = p !== null && !blocked && (!needsDiscard || discard) && !busy;

  async function confirm(filesOnly: boolean) {
    if (!p) return;
    setBusy(true);
    setFailure(null);
    const result = filesOnly
      ? p.checkpointId
        ? await client.command("checkpoint.restoreFiles", {
            threadId: ui.threadId,
            checkpointId: p.checkpointId,
            discardLocalChanges: discard,
          })
        : null
      : await client.command("checkpoint.rollback", {
          threadId: ui.threadId,
          targetRunId: run.id,
          position,
          discardLocalChanges: discard,
        });
    setBusy(false);
    if (result?.status === "rejected") {
      setFailure(errorText(result.error.code));
      return;
    }
    props.onClose();
  }

  return (
    <Dialog onClose={props.onClose}>
      <DialogTitle>{t("rollback.title")}</DialogTitle>
      <fieldset className="border-0 p-0 mt-0 mr-0 mb-3 ml-0 flex flex-col gap-1">
        {(["before", "after"] as const).map((value) => (
          <label key={value} className="inline-flex items-center gap-1.5">
            <input
              type="radio"
              name="position"
              checked={position === value}
              onChange={() => setPosition(value)}
            />
            {t(`rollback.${value}`)}
          </label>
        ))}
      </fieldset>
      {preview.loading && (
        <p className="text-muted-foreground text-[12px]">{t("rollback.loading")}</p>
      )}
      {preview.error && <FieldError>{errorText(preview.error.code)}</FieldError>}
      {p && (
        <div className="text-[12px] [&_p]:mx-0 [&_p]:my-1.5">
          {canRollback && (
            <p>
              {p.runsHidden > 0
                ? t("rollback.runs", { count: p.runsHidden })
                : t("rollback.noRuns")}
            </p>
          )}
          {p.written.length === 0 && p.deleted.length === 0 && <p>{t("rollback.nothing")}</p>}
          {p.written.length > 0 && <p>{t("rollback.written", { files: list(p.written) })}</p>}
          {p.deleted.length > 0 && <p>{t("rollback.deleted", { files: list(p.deleted) })}</p>}
          {needsDiscard && (
            <Alert variant="warning" className="flex-col items-start gap-1.5">
              <span>{t("rollback.dirty")}</span>
              <code className="text-[12px]">{list(p.dirty)}</code>
              <label className="inline-flex items-center gap-1.5">
                <input
                  type="checkbox"
                  checked={discard}
                  onChange={(e) => setDiscard(e.target.checked)}
                />
                {t("rollback.dirtyConfirm")}
              </label>
            </Alert>
          )}
          {!canRollback && (
            <Alert as="p" variant="warning">
              {t("rollback.noConversation")}
            </Alert>
          )}
          {blocked && (
            <FieldError>{t("rollback.blocked", { reason: errorText(blocked.code) })}</FieldError>
          )}
        </div>
      )}
      {failure && <FieldError>{failure}</FieldError>}
      <FieldActions>
        <Button type="button" variant="quiet" onClick={props.onClose}>
          {t("rollback.cancel")}
        </Button>
        {canRollback ? (
          <Button
            type="button"
            variant="destructive"
            disabled={!ready}
            onClick={() => void confirm(false)}
          >
            {busy ? t("rollback.started") : t("rollback.confirm")}
          </Button>
        ) : (
          <Button
            type="button"
            variant="destructive"
            disabled={!ready || !p?.checkpointId}
            onClick={() => void confirm(true)}
          >
            {t("rollback.restoreOnly")}
          </Button>
        )}
      </FieldActions>
    </Dialog>
  );
}
