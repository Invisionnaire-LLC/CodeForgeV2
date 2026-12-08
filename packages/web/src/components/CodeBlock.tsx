import { type ReactNode, useEffect, useMemo, useSyncExternalStore } from "react";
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

/**
 * A fenced code block. It is drawn plain at once and in its language's colours when the
 * highlighter has loaded (decision 235).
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
    <pre>
      <code>{tree ? spans(tree.children) : props.text}</code>
    </pre>
  );
}
