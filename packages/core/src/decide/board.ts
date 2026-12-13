import { boardProblem, type CommandPayload, specsWith } from "@codeforge/contracts";
import { accept, type Decision, reject } from "../commands.ts";
import type { ReadModel } from "../ports.ts";

/** The module board every thread shows, checked against the board rules (decisions 182, 190). */
export function decideBoardSet(payload: CommandPayload<"board.set">, read: ReadModel): Decision {
  const problem = boardProblem(payload.board, specsWith(read.customModules()));
  if (problem) return reject("validation_failed", problem);
  if (JSON.stringify(read.board()) === JSON.stringify(payload.board)) return accept([]);
  return accept([{ event: { type: "board.changed", payload: { board: payload.board } } }]);
}
