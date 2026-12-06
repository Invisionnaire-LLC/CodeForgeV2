import type { AskAnswer, CommandPayload } from "@codeforge/contracts";
import { accept, type DecideContext, type Decision, type NewEvent, reject } from "../commands.ts";
import type { AskRecord, ReadModel } from "../ports.ts";

const sameAnswer = (a: AskAnswer | null, b: AskAnswer) => JSON.stringify(a) === JSON.stringify(b);

function validate(ask: AskRecord, answer: AskAnswer): string | null {
  if ("optionId" in answer) {
    return ask.options.some((o) => o.id === answer.optionId) ? null : "Unknown option.";
  }
  if ("answers" in answer) {
    if (ask.kind !== "question") return "This ask takes an option, not answers.";
    const known = new Set(ask.questions.map((q) => q.question));
    return Object.keys(answer.answers).every((q) => known.has(q)) ? null : "Unknown question.";
  }
  return null;
}

/**
 * Answers an ask. Idempotent: the first answer wins, and repeating the same answer is accepted
 * with no effect. Every ask can be declined. Delivery to the provider is a job.
 */
export function decideAskRespond(
  payload: CommandPayload<"ask.respond">,
  read: ReadModel,
  ctx: DecideContext,
): Decision {
  const ask = read.ask(payload.askId);
  if (!ask) return reject("not_found", "No such ask.");
  if (ask.status !== "open") {
    return sameAnswer(ask.answer, payload.answer)
      ? accept([])
      : reject("ask_not_open", "This was already answered or closed.");
  }
  const invalid = validate(ask, payload.answer);
  if (invalid) return reject("validation_failed", invalid);

  const scope = { threadId: ask.threadId, runId: ask.runId };
  const closed = {
    askId: ask.id,
    threadId: ask.threadId,
    answer: payload.answer,
    resolvedAt: ctx.now,
  };
  const events: NewEvent[] = [
    {
      event:
        "decline" in payload.answer
          ? { type: "ask.declined", payload: closed }
          : { type: "ask.resolved", payload: closed },
      ...scope,
    },
  ];
  const run = read.run(ask.runId);
  const othersOpen = read.openAsks(ask.runId).some((a) => a.id !== ask.id);
  if (run?.status === "waiting" && !othersOpen) {
    events.push({ event: { type: "run.resumed", payload: scope }, ...scope });
  }
  return accept(events, [
    {
      id: ctx.newId("job"),
      type: "ask-respond",
      threadId: ask.threadId,
      payload: { askId: ask.id, runId: ask.runId },
    },
  ]);
}
