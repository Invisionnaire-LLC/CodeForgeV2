import type { AskAnswer, AskView } from "@codeforge/contracts";
import { CircleHelp, ShieldAlert } from "lucide-react";
import { type FormEvent, useState } from "react";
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
    <p className={`ask-closed muted small ask-${ask.status}`}>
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
      className="ask-card"
      aria-label={ask.kind === "question" ? t("ask.questionTitle") : t("ask.approvalTitle")}
    >
      <header className="ask-head">
        <span className="ask-badge">
          {ask.kind === "question" ? (
            <CircleHelp size={14} aria-hidden="true" />
          ) : (
            <ShieldAlert size={14} aria-hidden="true" />
          )}
          {ask.kind === "question" ? t("ask.questionTitle") : t("ask.approvalTitle")}
        </span>
        {/* A question's own text follows; the provider's prompt for one only says there is one. */}
        {ask.kind !== "question" && <span className="ask-prompt">{ask.prompt}</span>}
      </header>
      {((ask.detail.toolName && ask.kind !== "question") || ask.detail.path) && (
        <p className="ask-facts muted small">
          {ask.detail.toolName && ask.kind !== "question" && (
            <span>{t("ask.tool", { tool: ask.detail.toolName })}</span>
          )}
          {ask.detail.path && <code className="ask-path">{ask.detail.path}</code>}
        </p>
      )}
      {ask.detail.command && <pre className="ask-command">$ {ask.detail.command}</pre>}
      {/* A file's change reads as a diff: added lines green, removed ones red. */}
      {ask.detail.preview &&
        (ask.detail.path ? (
          <DiffPreview text={ask.detail.preview} />
        ) : (
          <pre className="ask-preview">{ask.detail.preview}</pre>
        ))}

      {ask.questions.map((q) => (
        <fieldset key={q.question} className="ask-question">
          <legend>{q.question}</legend>
          {q.options.map((o) => (
            <label key={o.label} className="ask-choice">
              <input
                type={q.multiSelect ? "checkbox" : "radio"}
                name={q.question}
                checked={pickOf(q.question).picked.includes(o.label)}
                onChange={() => change(q.question, (p) => pickOption(p, o.label, q.multiSelect))}
              />
              <span>
                {o.label}
                {o.description && <span className="muted small"> — {o.description}</span>}
              </span>
            </label>
          ))}
          {q.allowOther && (
            <input
              className="input"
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

      {error && (
        <p className="field-error small" role="alert">
          {error}
        </p>
      )}
      {declining ? (
        <form className="ask-decline" onSubmit={decline}>
          <textarea
            className="input"
            rows={2}
            value={feedback}
            placeholder={t("ask.declineFeedback")}
            aria-label={t("ask.declineFeedback")}
            onChange={(e) => setFeedback(e.target.value)}
          />
          <div className="form-actions">
            <button
              type="button"
              className="button button-quiet"
              onClick={() => setDeclining(false)}
            >
              {t("ask.cancel")}
            </button>
            <button type="submit" className="button button-danger" disabled={busy}>
              {t("ask.declineSend")}
            </button>
          </div>
        </form>
      ) : (
        <div className="ask-actions">
          {ask.kind === "question" ? (
            <button
              type="button"
              className="button button-primary"
              disabled={busy || ask.questions.some((q) => !answers[q.question])}
              onClick={() => void respond({ answers })}
            >
              {t("ask.submit")}
            </button>
          ) : (
            ask.options.map((option) => (
              <button
                key={option.id}
                type="button"
                className={`button ${option.tone === "approve" ? "button-primary" : option.tone === "deny" ? "button-danger" : ""}`}
                disabled={busy}
                title={option.description}
                onClick={() => void respond({ optionId: option.id })}
              >
                {option.label}
              </button>
            ))
          )}
          <button
            type="button"
            className="button button-quiet"
            disabled={busy}
            onClick={() => setDeclining(true)}
          >
            {t("ask.decline")}
          </button>
        </div>
      )}
    </section>
  );
}

export function AskCard(props: { ask: AskView }) {
  return props.ask.status === "open" ? <OpenAsk ask={props.ask} /> : <ClosedAsk ask={props.ask} />;
}
