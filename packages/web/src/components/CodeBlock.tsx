import { ServiceCallError } from "@codeforge/client-runtime";
import { Check, Copy, Play } from "lucide-react";
import {
  createContext,
  type ReactNode,
  useContext,
  useEffect,
  useMemo,
  useState,
  useSyncExternalStore,
} from "react";
import { Button } from "~/components/ui/button.tsx";
import { errorText, t } from "../i18n/t.ts";
import { copyText } from "./copyText.ts";
import {
  type CodeTree,
  highlight,
  highlighterLoaded,
  languageFor,
  loadHighlighter,
  onHighlighter,
} from "./highlight.ts";
import { runnableCommand } from "./shellRun.ts";

/**
 * Runs a command in a new terminal of the thread, whose output goes to the agent when it ends
 * (decision 308). The thread page provides it when the device may open terminals; markdown drawn
 * anywhere else has no Run button.
 */
export const ShellRunner = createContext<((command: string) => Promise<unknown>) | null>(null);

type TreeNode = CodeTree["children"][number];

/** The highlighter's spans as elements. Only class names and text are read from the tree. */
function spans(nodes: readonly TreeNode[]): ReactNode[] {
  return nodes.map((node, index) => {
    if (node.type === "text") return node.value;
    if (node.type !== "element") return null;
    const classes = node.properties.className;
    return (
      // biome-ignore lint/suspicious/noArrayIndexKey: the spans of one parse never reorder
      <span key={index} className={Array.isArray(classes) ? classes.join(" ") : undefined}>
        {spans(node.children as TreeNode[])}
      </span>
    );
  });
}

/** Copies one block's code, and says for two seconds whether it worked. */
function CopyCode(props: { text: string }) {
  const [state, setState] = useState<"idle" | "copied" | "failed">("idle");
  const copy = async () => {
    setState((await copyText(props.text)) ? "copied" : "failed");
    window.setTimeout(() => setState("idle"), 2000);
  };
  const label =
    state === "copied"
      ? t("run.copied")
      : state === "failed"
        ? t("run.copyFailed")
        : t("code.copy");
  return (
    <Button
      type="button"
      variant="ghost"
      size="icon-sm"
      className="text-primary hover:not-disabled:text-primary"
      aria-label={label}
      title={label}
      onClick={() => void copy()}
    >
      {state === "copied" ? (
        <Check size={13} aria-hidden="true" />
      ) : (
        <Copy size={13} aria-hidden="true" />
      )}
    </Button>
  );
}

/**
 * Runs a one-line shell block in a new terminal of the thread, in its folder, and brings the
 * terminal forward (decisions 305, 308). A failure says why in the button's tooltip for five seconds.
 */
function RunCode(props: { command: string }) {
  const runner = useContext(ShellRunner);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState<string | null>(null);
  useEffect(() => {
    if (failed === null) return;
    const timer = window.setTimeout(() => setFailed(null), 5000);
    return () => window.clearTimeout(timer);
  }, [failed]);
  if (!runner) return null;
  const run = async () => {
    setBusy(true);
    setFailed(null);
    try {
      await runner(props.command);
    } catch (e) {
      setFailed(e instanceof ServiceCallError ? errorText(e.code) : String(e));
    } finally {
      setBusy(false);
    }
  };
  const label = failed === null ? t("code.run") : t("code.runFailed", { reason: failed });
  return (
    <Button
      type="button"
      variant="ghost"
      size="icon-sm"
      className={
        failed === null
          ? "text-success hover:not-disabled:text-success"
          : "text-destructive hover:not-disabled:text-destructive"
      }
      aria-label={label}
      title={label}
      disabled={busy}
      data-failed={failed === null ? undefined : ""}
      onClick={() => void run()}
    >
      <Play size={13} aria-hidden="true" />
    </Button>
  );
}

/**
 * A fenced code block, under a strip with its language and a copy button (decision 302), and a Run
 * button when it is one line of shell (decision 305). It is
 * drawn plain at once and in its language's colours when the highlighter has loaded (decision
 * 235).
 */
export function CodeBlock(props: { language: string; text: string; settled?: boolean }) {
  const language = languageFor(props.language);
  const loaded = useSyncExternalStore(onHighlighter, highlighterLoaded, highlighterLoaded);
  useEffect(() => {
    if (language) void loadHighlighter();
  }, [language]);
  // biome-ignore lint/correctness/useExhaustiveDependencies: `loaded` re-runs it when the highlighter arrives
  const tree = useMemo(
    () => (language ? highlight(language, props.text) : null),
    [language, props.text, loaded],
  );
  // A block still being written may not be the whole command yet: it gets no Run button.
  const command = props.settled === false ? null : runnableCommand(props.language, props.text);
  return (
    <div className="code-block" data-runnable={command === null ? undefined : ""}>
      <div className="code-block-header">
        <span>{props.language}</span>
        <span className="code-block-actions">
          {command !== null && <RunCode command={command} />}
          <CopyCode text={props.text} />
        </span>
      </div>
      <pre>
        <code>{tree ? spans(tree.children) : props.text}</code>
      </pre>
    </div>
  );
}
