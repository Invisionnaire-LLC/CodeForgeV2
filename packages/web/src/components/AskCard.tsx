import type { AskAnswer, AskView } from "@codeforge/contracts";
import { Bot, CircleHelp, ShieldAlert } from "lucide-react";
import { type FormEvent, useState } from "react";
import { Button } from "~/components/ui/button.tsx";
import { CodeFrame } from "~/components/ui/code.tsx";
import { FieldActions, FieldError } from "~/components/ui/field.tsx";
import { Input, Textarea } from "~/components/ui/input.tsx";
import { useClient } from "../client.tsx";
import { errorText, t } from "../i18n/t.ts";
import { type AskPick, answerText, NO_PICK, pickOption, typeOther } from "./askAnswers.ts";
import { DiffPreview } from "./Items.tsx";

function describeAnswer(ask: AskView): string {
  const answer = ask.answer;
  if (!answer) return "";
  if ("optionId" in answer)
    return ask.options.find((o) => o.id === answer.optionId)?.label ?? answer.optionId;
  if ("answers" in answer) return Object.values(answer.answers).join("; ");
  return answer.decline.feedback ?? "";
}

function ClosedAsk(props: { ask: AskView }) {
  const { ask } = props;
  const text =
    ask.status === "answered"
      ? t("ask.answered", { answer: describeAnswer(ask) })
      : ask.status === "declined"
        ? describeAnswer(ask)
          ? t("ask.declinedWith", { feedback: describeAnswer(ask) })
          : t("ask.declined")
        : ask.status === "withdrawn"
          ? t("ask.withdrawn")
          : t("ask.dismissed");
  return (
    <p className="mx-0 mt-1 mb-2 border-l-2 border-border pl-2.5 text-[12px] text-muted-foreground">
      {ask.prompt} — {text}
    </p>
  );
}

/** Approvals show exactly what will run and the provider's own options; every ask can be declined. */
function OpenAsk(props: { ask: AskView }) {
  const client = useClient();
  const { ask } = props;
  const [declining, setDeclining] = useState(false);
  const [feedback, setFeedback] = useState("");
  const [picks, setPicks] = useState<Record<string, AskPick>>({});
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function respond(answer: AskAnswer) {
    setBusy(true);
    setError(null);
    const result = await client.command("ask.respond", { askId: ask.id, answer });
    setBusy(false);
    if (result.status === "rejected") setError(errorText(result.error.code));
  }

  const decline = (event: FormEvent) => {
    event.preventDefault();
    void respond({ decline: feedback.trim() ? { feedback: feedback.trim() } : {} });
  };

  const pickOf = (question: string) => picks[question] ?? NO_PICK;
  const change = (question: string, next: (pick: AskPick) => AskPick) =>
    setPicks((current) => ({ ...current, [question]: next(current[question] ?? NO_PICK) }));
  const answers = Object.fromEntries(
    ask.questions.map((q) => [q.question, answerText(pickOf(q.question))]),
  );

  return (
    <section
      className="mx-0 my-3 rounded-[16px] border border-border bg-popover px-4 py-3.5 [&_[data-slot=code-frame]]:bg-card"
      aria-label={ask.kind === "question" ? t("ask.questionTitle") : t("ask.approvalTitle")}
    >
      <header className="flex flex-col gap-1 mb-1.5">
        <span className="inline-flex items-center gap-1.5 text-[12px] font-semibold text-warning">
          {ask.kind === "question" ? (
            <CircleHelp size={14} aria-hidden="true" />
          ) : (
            <ShieldAlert size={14} aria-hidden="true" />
          )}
          {ask.kind === "question" ? t("ask.questionTitle") : t("ask.approvalTitle")}
        </span>
        {ask.detail.agent && (
          <span className="inline-flex min-w-0 items-center gap-1.5 text-[12px] text-muted-foreground">
            <Bot size={13} className="flex-none" aria-hidden="true" />
            <span className="truncate">{t("ask.byAgent", { agent: ask.detail.agent })}</span>
          </span>
        )}
        {/* A question's own text follows; the provider's prompt for one only says there is one. */}
        {ask.kind !== "question" && <span className="font-semibold">{ask.prompt}</span>}
      </header>
      {((ask.detail.toolName && ask.kind !== "question") || ask.detail.path) && (
        <p className="text-muted-foreground text-[12px] flex flex-wrap items-center gap-2 mt-0 mr-0 mb-1 ml-0">
          {ask.detail.toolName && ask.kind !== "question" && (
            <span>{t("ask.tool", { tool: ask.detail.toolName })}</span>
          )}
          {ask.detail.path && (
            <code className="[font:12px_var(--font-code)] text-foreground">{ask.detail.path}</code>
          )}
        </p>
      )}
      {ask.detail.command && <CodeFrame>$ {ask.detail.command}</CodeFrame>}
      {/* A file's change reads as a diff: added lines green, removed ones red. */}
      {ask.detail.preview &&
        (ask.detail.path ? (
          <DiffPreview text={ask.detail.preview} />
        ) : (
          <CodeFrame>{ask.detail.preview}</CodeFrame>
        ))}

      {ask.questions.map((q) => (
        <fieldset key={q.question} className="mx-0 my-2 border-0 p-0">
          <legend className="mb-1 font-semibold">{q.question}</legend>
          {q.options.map((o) => (
            <label key={o.label} className="flex gap-2 items-baseline py-[3px] px-0">
              <input
                type={q.multiSelect ? "checkbox" : "radio"}
                name={q.question}
                checked={pickOf(q.question).picked.includes(o.label)}
                onChange={() => change(q.question, (p) => pickOption(p, o.label, q.multiSelect))}
              />
              <span>
                {o.label}
                {o.description && (
                  <span className="text-muted-foreground text-[12px]"> — {o.description}</span>
                )}
              </span>
            </label>
          ))}
          {q.allowOther && (
            <Input
              placeholder={t("ask.other")}
              aria-label={`${q.question} — ${t("ask.other")}`}
              value={pickOf(q.question).other}
              onChange={(e) => {
                const text = e.target.value;
                change(q.question, (p) => typeOther(p, text, q.multiSelect));
              }}
            />
          )}
        </fieldset>
      ))}

      {error && <FieldError role="alert">{error}</FieldError>}
      {declining ? (
        <form className="mt-2.5" onSubmit={decline}>
          <Textarea
            rows={2}
            value={feedback}
            placeholder={t("ask.declineFeedback")}
            aria-label={t("ask.declineFeedback")}
            onChange={(e) => setFeedback(e.target.value)}
          />
          <FieldActions>
            <Button type="button" variant="filled" onClick={() => setDeclining(false)}>
              {t("ask.cancel")}
            </Button>
            <Button type="submit" variant="destructive" disabled={busy}>
              {t("ask.declineSend")}
            </Button>
          </FieldActions>
        </form>
      ) : (
        <div className="flex flex-wrap gap-1.5 mt-3">
          {ask.kind === "question" ? (
            <Button
              type="button"
              variant="primary"
              disabled={busy || ask.questions.some((q) => !answers[q.question])}
              onClick={() => void respond({ answers })}
            >
              {t("ask.submit")}
            </Button>
          ) : (
            ask.options.map((option) => (
              <Button
                key={option.id}
                type="button"
                variant={
                  option.tone === "approve"
                    ? "primary"
                    : option.tone === "deny"
                      ? "destructive"
                      : "filled"
                }
                disabled={busy}
                title={option.description}
                onClick={() => void respond({ optionId: option.id })}
              >
                {option.label}
              </Button>
            ))
          )}
          <Button type="button" variant="filled" disabled={busy} onClick={() => setDeclining(true)}>
            {t("ask.decline")}
          </Button>
        </div>
      )}
    </section>
  );
}

export function AskCard(props: { ask: AskView }) {
  return props.ask.status === "open" ? <OpenAsk ask={props.ask} /> : <ClosedAsk ask={props.ask} />;
}
