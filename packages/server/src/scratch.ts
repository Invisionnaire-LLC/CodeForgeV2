import { mkdir } from "node:fs/promises";
import path from "node:path";
import type { Engine, ReadModel } from "@codeforge/core";
import type { IdGenerator } from "@codeforge/shared";
import { checkProjectCreate } from "./preflight.ts";

/** Where threads without a project work: a folder each, under this one in the data folder. */
export const scratchRoot = (dataDir: string) => path.join(dataDir, "scratch");

/**
 * Makes the "No project" project if there is none: a project the server owns, rooted in the data
 * folder, whose threads each get a folder of their own. A folder the user already added as a
 * project stays theirs. True when one was made.
 */
export async function ensureScratchProject(deps: {
  dataDir: string;
  read: ReadModel;
  engine: Engine;
  ids: IdGenerator;
  platform: NodeJS.Platform;
}): Promise<boolean> {
  const root = scratchRoot(deps.dataDir);
  await mkdir(root, { recursive: true });
  const checked = await checkProjectCreate({ rootPath: root, name: "No project" }, deps.platform);
  if (deps.read.activeProjectByRootKey(checked.payload.rootKey)) return false;
  const result = deps.engine.submit(deps.ids.next("command"), {
    type: "project.create",
    payload: { ...checked.payload, scratch: true },
  });
  return result.status === "accepted";
}
