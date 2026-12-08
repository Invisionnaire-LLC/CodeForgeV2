import { memo } from "react";
import ReactMarkdown, { type Components } from "react-markdown";
import remarkBreaks from "remark-breaks";
import remarkGfm from "remark-gfm";
import { splitBlocks } from "./streamText.ts";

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

/** One parse of one piece of markdown; memoized so unchanged text skips parsing. */
const Block = memo(function Block(props: { text: string }) {
  return (
    <ReactMarkdown remarkPlugins={plugins} components={components} skipHtml>
      {props.text}
    </ReactMarkdown>
  );
});

/**
 * Renders agent markdown. Raw HTML is never rendered. Text that is still `streaming` is parsed
 * a block at a time, so each new chunk re-parses the last block and not the whole reply
 * (decision 230); once it is done it is parsed whole.
 */
export const Markdown = memo(function Markdown(props: { text: string; streaming?: boolean }) {
  const blocks = props.streaming ? splitBlocks(props.text) : [props.text];
  // Blocks only ever change at the end, so a block's place is its identity.
  // biome-ignore lint/suspicious/noArrayIndexKey: a streamed block keeps its index for good
  return blocks.map((block, index) => <Block key={index} text={block} />);
});
