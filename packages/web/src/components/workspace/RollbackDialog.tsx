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

/** Refusals that stop a rewind of the conversation; the others only stop restoring files. */
const CONVERSATION_BLOCKS = new Set(["thread_busy", "capability_unsupported"]);

/**
 * Rollback with a preview of exactly what changes (S31, S33). Without conversation rollback the
 * dialog offers "restore files only" and says the agent still remembers (S32).
 *
 * With `edit` (the run's message) it is "edit this message" (decision 378): back to before the
 * run, the files only when asked and possible, and the message goes back into the message box.
 */
export function RollbackDialog(props: {
  ui: WorkspaceUi;
  run: RunView;
  edit?: string | null;
  onClose(): void;
}) {
  const client = useClient();
  const { ui, run } = props;
  const edit = props.edit ?? null;
  const instanceId = useShell((s) => s.threads[ui.threadId]?.instanceId);
  const canRollback = useShell(
    (s) => s.instances.find((i) => i.id === instanceId)?.capabilities.rollback === "conversation",
  );
  const [position, setPosition] = useState<"before" | "after">("before");
  const [discard, setDiscard] = useState(false);
  const [withFiles, setWithFiles] = useState(true);
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  const preview = useCall<CheckpointPreview>(
    "checkpoint.preview",
    { threadId: ui.threadId, targetRunId: run.id, position },
    `${run.id}:${position}`,
  );
  const p = preview.data;
  // Editing rewinds the conversation even when the files cannot be restored (no git, say).
  const filesPossible =
    p !== null && p.checkpointId !== null && p.written.length + p.deleted.length > 0;
  const restoreFiles = edit === null || (withFiles && filesPossible);
  const blocked =
    p?.blocked &&
    (edit === null
      ? p.blocked.code !== "capability_unsupported"
      : restoreFiles || CONVERSATION_BLOCKS.has(p.blocked.code))
      ? p.blocked
      : null;
  const needsDiscard = restoreFiles && (p?.dirty.length ?? 0) > 0;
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
          restoreFiles,
        });
    setBusy(false);
    if (result?.status === "rejected") {
      setFailure(errorText(result.error.code));
      return;
    }
    if (edit !== null) ui.replaceDraft(edit);
    props.onClose();
  }

  return (
    <Dialog onClose={props.onClose}>
      <DialogTitle>{edit === null ? t("rollback.title") : t("edit.title")}</DialogTitle>
      <fieldset
        hidden={edit !== null}
        className="border-0 p-0 mt-0 mr-0 mb-3 ml-0 flex flex-col gap-1"
      >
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
      {p && edit !== null && canRollback && (
        <div className="text-[12px] [&_p]:mx-0 [&_p]:my-1.5">
          <p>{t("edit.runs", { count: p.runsHidden })}</p>
          <p>{t("edit.draft")}</p>
          {filesPossible ? (
            <label className="inline-flex items-center gap-1.5">
              <input
                type="checkbox"
                checked={withFiles}
                onChange={(e) => setWithFiles(e.target.checked)}
              />
              {t("edit.files")}
            </label>
          ) : (
            <p>{t("edit.filesStay")}</p>
          )}
        </div>
      )}
      {p && (edit === null || restoreFiles || !canRollback || blocked) && (
        <div className="text-[12px] [&_p]:mx-0 [&_p]:my-1.5">
          {canRollback && edit === null && (
            <p>
              {p.runsHidden > 0
                ? t("rollback.runs", { count: p.runsHidden })
                : t("rollback.noRuns")}
            </p>
          )}
          {restoreFiles && p.written.length === 0 && p.deleted.length === 0 && (
            <p>{t("rollback.nothing")}</p>
          )}
          {restoreFiles && p.written.length > 0 && (
            <p>{t("rollback.written", { files: list(p.written) })}</p>
          )}
          {restoreFiles && p.deleted.length > 0 && (
            <p>{t("rollback.deleted", { files: list(p.deleted) })}</p>
          )}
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
            {busy
              ? t("rollback.started")
              : edit === null
                ? t("rollback.confirm")
                : t("edit.confirm")}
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
