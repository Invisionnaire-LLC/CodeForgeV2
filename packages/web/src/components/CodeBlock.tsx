import { Check, Copy } from "lucide-react";
import { type ReactNode, useEffect, useMemo, useState, useSyncExternalStore } from "react";
import { Button } from "~/components/ui/button.tsx";
import { t } from "../i18n/t.ts";
import { copyText } from "./copyText.ts";
import {
  type CodeTree,
  highlight,
  highlighterLoaded,
  languageFor,
  loadHighlighter,
  onHighlighter,
} from "./highlight.ts";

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
 * A fenced code block, under a strip with its language and a copy button (decision 302). It is
 * drawn plain at once and in its language's colours when the highlighter has loaded (decision
 * 235).
 */
export function CodeBlock(props: { language: string; text: string }) {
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
  return (
    <div className="code-block">
      <div className="code-block-header">
        <span>{props.language}</span>
        <CopyCode text={props.text} />
      </div>
      <pre>
        <code>{tree ? spans(tree.children) : props.text}</code>
      </pre>
    </div>
  );
}
