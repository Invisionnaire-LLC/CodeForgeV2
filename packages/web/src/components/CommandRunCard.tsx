import type { CommandRun } from "@codeforge/contracts";
import { SquareTerminal } from "lucide-react";
import { Badge } from "~/components/ui/badge.tsx";
import { t } from "../i18n/t.ts";

/** Output this short shows at once; longer output opens on click. */
const OPEN_LINES = 8;

/**
 * The user's message a reply's Run button sent when its command ended (decision 308): the
 * command, how it ended and its output, in place of the tags the agent reads.
 */
export function CommandRunCard(props: { run: CommandRun }) {
  const { command, exitCode, output } = props.run;
  const lines = output === "" ? 0 : output.split("\n").length;
  const ended =
    exitCode === null ? (
      <Badge variant="warning">{t("commandRun.stopped")}</Badge>
    ) : (
      <Badge variant={exitCode === 0 ? "success" : "destructive"}>
        {t("commandRun.exit", { code: exitCode })}
      </Badge>
    );
  return (
    <div className="ml-auto mb-3.5 w-full max-w-[80%] rounded-[14px] bg-message px-3.5 py-2.5">
      <div className="flex items-center gap-2 text-[12px] text-muted-foreground">
        <SquareTerminal size={14} aria-hidden="true" className="text-success" />
        <span>{t("commandRun.label")}</span>
        <span className="ml-auto">{ended}</span>
      </div>
      <code className="mt-1.5 block whitespace-pre-wrap [overflow-wrap:anywhere] font-mono text-[13px]">
        <span className="select-none text-muted-foreground">$ </span>
        {command}
      </code>
      {lines === 0 ? (
        <p className="m-0 mt-1.5 text-[12px] text-muted-foreground">{t("commandRun.noOutput")}</p>
      ) : (
        <details className="mt-1.5" open={lines <= OPEN_LINES}>
          <summary className="cursor-pointer text-[12px] text-muted-foreground hover:text-foreground">
            {t("commandRun.lines", { count: lines })}
          </summary>
          <pre className="m-0 mt-1.5 max-h-80 overflow-auto rounded-[8px] bg-background p-2.5 font-mono text-[12px] leading-[1.5]">
            {output}
          </pre>
        </details>
      )}
    </div>
  );
}
