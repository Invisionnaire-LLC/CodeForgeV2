import type { InstanceId, ThreadId } from "@codeforge/contracts";
import { cleanTitle, type Engine, type ProviderAdapter, retitlePrompt } from "@codeforge/core";
import type { IdGenerator, Logger } from "@codeforge/shared";
import type { Store } from "../db/store.ts";
import { ServiceError } from "./errors.ts";
import { placeOf } from "./gitService.ts";

interface TitleDeps {
  store: Store;
  engine: Engine;
  ids: IdGenerator;
  adapterFor?: (instanceId: InstanceId) => ProviderAdapter | null;
  logger?: Logger;
}

/**
 * Names a thread again from what was said in it, asked of its own account (decision 349). The user
 * asked for it, so it replaces a title they chose and works with "Name threads with the agent"
 * off. A name given while the agent was thinking stays.
 */
export async function regenerateTitle(deps: TitleDeps, threadId: ThreadId): Promise<null> {
  const { thread, cwd } = placeOf(deps.store, threadId);
  const adapter = deps.adapterFor?.(thread.instanceId);
  if (!adapter?.sideCall) {
    throw new ServiceError("capability_unsupported", "This thread's account cannot write titles.");
  }
  const history = deps.store.read.recentConversation(threadId, 500);
  if (history.length === 0) {
    throw new ServiceError("validation_failed", "Nothing has been said in this thread yet.");
  }
  let reply: string;
  try {
    reply = await adapter.sideCall({
      cwd,
      prompt: retitlePrompt(thread.title, history),
      timeoutMs: 60_000,
    });
  } catch (error) {
    deps.logger?.warn("title generation failed", { threadId, error });
    throw new ServiceError("provider_error", "No title came back.");
  }
  const title = cleanTitle(reply);
  if (!title) throw new ServiceError("provider_error", "No title came back.");
  const current = deps.store.read.thread(threadId)?.title;
  if (current !== thread.title || current === title) return null;
  const result = deps.engine.submit(deps.ids.next("command"), {
    type: "thread.rename",
    payload: { threadId, title },
  });
  if (result.status === "rejected") {
    throw new ServiceError(result.error.code, result.error.message);
  }
  return null;
}
