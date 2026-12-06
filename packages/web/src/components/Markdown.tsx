import { memo } from "react";
import ReactMarkdown, { type Components } from "react-markdown";
import remarkBreaks from "remark-breaks";
import remarkGfm from "remark-gfm";

// Agents write one item per line and expect line breaks to survive.
const plugins = [remarkGfm, remarkBreaks];

const components: Components = {
  // Agent output is untrusted: links leave the app in a new tab without opener access.
  a: ({ href, children }) => (
    <a href={href} target="_blank" rel="noopener noreferrer">
      {children}
    </a>
  ),
};

/** Renders agent markdown. Raw HTML is never rendered; memoized so unchanged text skips parsing. */
export const Markdown = memo(function Markdown(props: { text: string }) {
  return (
    <ReactMarkdown remarkPlugins={plugins} components={components} skipHtml>
      {props.text}
    </ReactMarkdown>
  );
});
