import { ServiceCallError } from "@codeforge/client-runtime";
import type {
  GitHooks,
  GitStatus,
  PullRequestStatus,
  SuggestedCommitMessage,
} from "@codeforge/contracts";
import { CircleCheck, CircleDashed, CircleX } from "lucide-react";
import { type FormEvent, useRef, useState } from "react";
import { useStore } from "zustand";
import { Badge, badgeVariants } from "~/components/ui/badge.tsx";
import { Button } from "~/components/ui/button.tsx";
import { CodeFrame } from "~/components/ui/code.tsx";
import { Dialog, DialogTitle } from "~/components/ui/dialog.tsx";
import { FieldActions, FieldError, FieldLabel } from "~/components/ui/field.tsx";
import { Textarea } from "~/components/ui/input.tsx";
import { cn } from "~/lib/utils.ts";
import { useClient } from "../../client.tsx";
import { useAction } from "../../commands/registry.ts";
import { errorText, t } from "../../i18n/t.ts";
import { BranchMenu } from "./BranchMenu.tsx";
import { canPush } from "./canPush.ts";
import type { WorkspaceUi } from "./context.tsx";
import { useCall } from "./useCall.ts";

/** Repository hooks and their approval by exact content (S39). */
export function HooksDialog(props: { ui: WorkspaceUi; onClose(): void }) {
  const client = useClient();
  const [version, setVersion] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const { data } = useCall<GitHooks>(
    "git.hooks",
    { threadId: props.ui.threadId },
    `hooks:${version}`,
  );
  const approve = async () => {
    if (!data) return;
    try {
      await client.call("git.approveHooks", { threadId: props.ui.threadId, digest: data.digest });
      setVersion((v) => v + 1);
    } catch (e) {
      setError(errorText(e instanceof ServiceCallError ? e.code : "internal"));
    }
  };
  return (
    <Dialog onClose={props.onClose} size="wide">
      <DialogTitle>{t("hooks.title")}</DialogTitle>
      <p className="text-[12px]">{t("hooks.body")}</p>
      {data?.hooks.length === 0 && (
        <p className="text-muted-foreground text-[12px]">{t("hooks.none")}</p>
      )}
      {data?.hooks.map((hook) => (
        <details key={hook.name} open>
          <summary className="mx-0 mt-2 mb-1 cursor-pointer">
            <code>{hook.name}</code>
          </summary>
          <CodeFrame>{hook.content}</CodeFrame>
        </details>
      ))}
      {data?.approved && data.hooks.length > 0 && (
        <p className="text-[12px]">{t("hooks.approved")}</p>
      )}
      {error && <FieldError>{error}</FieldError>}
      <FieldActions>
        <Button type="button" variant="quiet" onClick={props.onClose}>
          {t("hooks.close")}
        </Button>
        {data && !data.approved && data.hooks.length > 0 && (
          <Button type="button" variant="primary" onClick={() => void approve()}>
            {t("hooks.approve")}
          </Button>
        )}
      </FieldActions>
    </Dialog>
  );
}

function TextPrompt(props: {
  title: string;
  label: string;
  submit: string;
  onSubmit(text: string): Promise<string | null>;
  onClose(): void;
  /** Fills the box with a suggestion (a commit message, 05 rule 20). */
  suggest?: () => Promise<{ text: string; note: string } | { error: string }>;
}) {
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [suggesting, setSuggesting] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const suggest = async () => {
    if (!props.suggest) return;
    setSuggesting(true);
    setError(null);
    const result = await props.suggest();
    setSuggesting(false);
    if ("error" in result) setError(result.error);
    else {
      setText(result.text);
      setNote(result.note);
    }
  };
  const submit = async (event: FormEvent) => {
    event.preventDefault();
    setBusy(true);
    const problem = await props.onSubmit(text.trim());
    setBusy(false);
    if (problem) setError(problem);
    else props.onClose();
  };
  return (
    <Dialog onClose={props.onClose}>
      <DialogTitle>{props.title}</DialogTitle>
      <form onSubmit={(e) => void submit(e)}>
        <FieldLabel>
          {props.label}
          <Textarea
            rows={props.suggest ? 6 : 3}
            value={text}
            onChange={(e) => setText(e.target.value)}
          />
        </FieldLabel>
        {note && <p className="text-muted-foreground text-[12px]">{note}</p>}
        {error && <FieldError>{error}</FieldError>}
        <FieldActions>
          {props.suggest && (
            <Button
              type="button"
              variant="quiet"
              disabled={suggesting || busy}
              onClick={() => void suggest()}
            >
              {suggesting ? t("git.suggesting") : t("git.suggest")}
            </Button>
          )}
          <Button type="button" variant="quiet" onClick={props.onClose}>
            {t("rollback.cancel")}
          </Button>
          <Button type="submit" variant="primary" disabled={busy}>
            {busy ? t("git.working") : props.submit}
          </Button>
        </FieldActions>
      </form>
    </Dialog>
  );
}

/**
 * Branch, change counts and git actions (S35), over the diffs in the Changes module (decision
 * 231). Nothing in a folder that is not a repository: the diffs below say so themselves.
 */
export function GitControls(props: { ui: WorkspaceUi }) {
  const client = useClient();
  const { ui } = props;
  const workspaceVersion = useStore(ui.store, (s) => s.workspaceVersion);
  const status = useCall<GitStatus>(
    "git.status",
    { threadId: ui.threadId },
    `${workspaceVersion}:${ui.gitVersion}`,
  ).data;
  const pr = useCall<PullRequestStatus>(
    "git.pullRequestStatus",
    { threadId: ui.threadId },
    status?.remote ? `pr:${ui.gitVersion}` : null,
  ).data;
  const [dialog, setDialog] = useState<"commit" | "pr" | null>(null);
  /** The branch to switch to once the commit box's commit is made (decision 279). */
  const [switchAfter, setSwitchAfter] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const pending = status ? status.staged + status.unstaged + status.untracked : 0;
  useAction(
    "git.commit",
    () => {
      setSwitchAfter(null);
      setDialog("commit");
    },
    {
      enabled: status?.repo === true && pending > 0 && !busy,
    },
  );
  useAction("git.push", () => void pushRef.current(), {
    enabled: !!status && canPush(status) && !busy,
  });
  const canOpenPr = pr?.host !== "cli_missing" && pr?.host !== "unsupported";
  useAction("git.pr", () => setDialog("pr"), {
    enabled: status?.repo === true && !!status.remote && !pr?.pr && canOpenPr,
  });
  // GitLab calls them merge requests.
  const mr = pr?.kind === "gitlab";
  const pushRef = useRef(async () => {});

  if (!status?.repo) return null;
  const changed = status.staged + status.unstaged + status.untracked;
  const run = async (method: string, params: object) => {
    try {
      await client.call(method, { threadId: ui.threadId, ...params });
      return null;
    } catch (e) {
      return e instanceof ServiceCallError ? `${errorText(e.code)} ${e.message}` : String(e);
    } finally {
      ui.bumpGit();
    }
  };
  const push = async () => {
    setBusy(true);
    setMessage(await run("git.push", {}));
    setBusy(false);
  };
  pushRef.current = push;

  return (
    <div className="flex flex-none flex-wrap items-center gap-1.5 border-b border-border px-3 py-2">
      <BranchMenu
        ui={ui}
        branch={status.branch}
        upstream={status.upstream}
        changed={changed}
        hasRemote={!!status.remote}
        onCommitFirst={(branch) => {
          setSwitchAfter(branch);
          setDialog("commit");
        }}
      />
      {changed > 0 && <Badge variant="warning">{t("git.changes", { count: changed })}</Badge>}
      {status.ahead > 0 && <Badge>{t("git.ahead", { count: status.ahead })}</Badge>}
      {status.behind > 0 && <Badge>{t("git.behind", { count: status.behind })}</Badge>}
      {pr?.pr && (
        <a
          className={cn(
            badgeVariants(),
            "inline-flex items-center gap-1.5 text-primary no-underline",
          )}
          href={pr.pr.url}
          target="_blank"
          rel="noreferrer"
          title={t("git.prChecks", pr.pr.checks)}
        >
          {t(mr ? "git.mrOpen" : "git.prOpen", { number: pr.pr.number })}
          {pr.pr.checks.failed > 0 ? (
            <CircleX size={13} aria-hidden="true" />
          ) : pr.pr.checks.pending > 0 ? (
            <CircleDashed size={13} aria-hidden="true" />
          ) : (
            <CircleCheck size={13} aria-hidden="true" />
          )}
        </a>
      )}
      <Button
        type="button"
        variant="filled"
        size="sm"
        disabled={changed === 0 || busy}
        onClick={() => {
          setSwitchAfter(null);
          setDialog("commit");
        }}
      >
        {t("git.commit")}
      </Button>
      {status.remote && (
        <Button
          type="button"
          variant="filled"
          size="sm"
          disabled={busy || !canPush(status)}
          onClick={() => void push()}
        >
          {busy ? t("git.working") : t("git.push")}
        </Button>
      )}
      {status.remote && !pr?.pr && (
        <Button
          type="button"
          variant="filled"
          size="sm"
          disabled={busy || !canOpenPr}
          title={
            pr?.host === "unsupported"
              ? t("git.hostUnsupported")
              : pr?.host === "cli_missing"
                ? t(mr ? "git.glabMissing" : "git.ghMissing")
                : pr?.host === "auth_required"
                  ? t(mr ? "git.glabSignIn" : "git.ghSignIn")
                  : undefined
          }
          onClick={() => setDialog("pr")}
        >
          {t(mr ? "git.mr" : "git.pr")}
        </Button>
      )}
      {message && (
        <FieldError as="span" role="alert">
          {message}
        </FieldError>
      )}
      {dialog === "commit" && (
        <TextPrompt
          title={
            switchAfter
              ? t("branches.commitThenSwitch", { branch: switchAfter })
              : t("git.commitTitle")
          }
          label={t("git.commitMessage")}
          submit={switchAfter ? t("branches.commitAndSwitch") : t("git.commitSubmit")}
          onSubmit={async (text) => {
            const failed = await run("git.commit", text ? { message: text } : {});
            if (failed || !switchAfter) return failed;
            // The commit is made, so a switch that fails says so here, not in the commit box.
            setMessage(await run("git.switchBranch", { branch: switchAfter }));
            return null;
          }}
          onClose={() => {
            setDialog(null);
            setSwitchAfter(null);
          }}
          suggest={async () => {
            try {
              const r = (await client.call("git.suggestCommitMessage", {
                threadId: ui.threadId,
              })) as SuggestedCommitMessage;
              return {
                text: r.message,
                note: r.generated ? t("git.suggestedByAgent") : t("git.suggestedFromFiles"),
              };
            } catch (e) {
              return {
                error:
                  e instanceof ServiceCallError ? `${errorText(e.code)} ${e.message}` : String(e),
              };
            }
          }}
        />
      )}
      {dialog === "pr" && (
        <TextPrompt
          title={t(mr ? "git.mr" : "git.pr")}
          label={t(mr ? "git.mrTitle" : "git.prTitle")}
          submit={t(mr ? "git.mr" : "git.pr")}
          onSubmit={(text) => run("git.createPullRequest", text ? { title: text } : {})}
          onClose={() => setDialog(null)}
        />
      )}
    </div>
  );
}
