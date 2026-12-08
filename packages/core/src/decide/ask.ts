import type { AskAnswer, CommandPayload, RunView } from "@codeforge/contracts";
import { accept, type DecideContext, type Decision, type NewEvent, reject } from "../commands.ts";
import type { AskRecord, NewJob, ReadModel } from "../ports.ts";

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
  const events: NewEvent[] = [closing(ask, payload.answer, ctx)];
  const run = read.run(ask.runId);
  const othersOpen = read.openAsks(ask.runId).some((a) => a.id !== ask.id);
  if (run?.status === "waiting" && !othersOpen) {
    events.push({ event: { type: "run.resumed", payload: scope }, ...scope });
  }
  return accept(events, [delivery(ask, ctx)]);
}

/** The event that closes an ask with an answer. */
function closing(ask: AskRecord, answer: AskAnswer, ctx: DecideContext): NewEvent {
  const closed = { askId: ask.id, threadId: ask.threadId, answer, resolvedAt: ctx.now };
  return {
    event:
      "decline" in answer
        ? { type: "ask.declined", payload: closed }
        : { type: "ask.resolved", payload: closed },
    threadId: ask.threadId,
    runId: ask.runId,
  };
}

/** The job that takes a recorded answer to the provider that asked. */
function delivery(ask: AskRecord, ctx: DecideContext): NewJob {
  return {
    id: ctx.newId("job"),
    type: "ask-respond",
    threadId: ask.threadId,
    payload: { askId: ask.id, runId: ask.runId },
  };
}

/**
 * Entering full access approves what is waiting for approval (decision 222): the user said
 * "everything is allowed" with the request in front of them. Each approval gets the option its
 * agent offers for approving once. A question is not an approval, and an ask with no such option
 * (a tool server's request, say) is not one to approve: both stay for the user.
 */
export function approveOpenAsks(
  run: RunView,
  read: ReadModel,
  ctx: DecideContext,
): { events: NewEvent[]; jobs: NewJob[] } {
  const open = read.openAsks(run.id);
  const picks = open.flatMap((ask) => {
    const option = ask.kind === "approval" ? ask.options.find((o) => o.tone === "approve") : null;
    return option ? [{ ask, answer: { optionId: option.id } }] : [];
  });
  const events = picks.map(({ ask, answer }) => closing(ask, answer, ctx));
  if (picks.length > 0 && picks.length === open.length && run.status === "waiting") {
    const scope = { threadId: run.threadId, runId: run.id };
    events.push({ event: { type: "run.resumed", payload: scope }, ...scope });
  }
  return { events, jobs: picks.map(({ ask }) => delivery(ask, ctx)) };
}
