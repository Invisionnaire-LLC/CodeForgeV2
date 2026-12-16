import { memo } from "react";
import ReactMarkdown, { type Components, defaultUrlTransform } from "react-markdown";
import remarkBreaks from "remark-breaks";
import remarkGfm from "remark-gfm";
import { CodeBlock } from "./CodeBlock.tsx";
import { citationsAsLinks } from "./codexCitations.ts";
import { Diagram } from "./Diagram.tsx";
import { FileChip } from "./FileChip.tsx";
import { codeFileTarget, fileTarget } from "./fileLinks.ts";
import { InLink, ReplyImage } from "./ReplyImage.tsx";
import { ReplyTable } from "./ReplyTable.tsx";
import { splitBlocks } from "./streamText.ts";

// Agents write one item per line and expect line breaks to survive.
const plugins = [remarkGfm, remarkBreaks];

type Pre = NonNullable<Parameters<Extract<Components["pre"], (...args: never[]) => unknown>>[0]>;

/** A fenced block's language and text, from the `<pre><code class="language-…">` markdown makes. */
function fenced(node: Pre["node"]): { language: string; text: string } | null {
  const code = node?.children[0];
  if (code?.type !== "element" || code.tagName !== "code") return null;
  const classes = Array.isArray(code.properties.className) ? code.properties.className : [];
  const language = classes.map(String).find((name) => name.startsWith("language-"));
  const text = code.children.map((child) => (child.type === "text" ? child.value : "")).join("");
  return { language: language?.slice("language-".length) ?? "", text };
}

// Agent output is untrusted: links leave the app in a new tab without opener access. A link to
// a file opens that file instead (decision 303).
const link: Components["a"] = ({ href, children: content }) => {
  const children = <InLink value={true}>{content}</InLink>;
  const file = href ? fileTarget(href) : null;
  if (file) return <FileChip target={file}>{children}</FileChip>;
  return (
    <a href={href} target="_blank" rel="noopener noreferrer">
      {children}
    </a>
  );
};

// Inline code that is all a path, such as `src/app.ts:42`, opens that file too. A fenced block
// never comes here: `pre` draws it from the tree.
const code: Components["code"] = ({ children }) => {
  const file = typeof children === "string" ? codeFileTarget(children) : null;
  if (file)
    return (
      <FileChip target={file} code>
        {children}
      </FileChip>
    );
  return <code>{children}</code>;
};

/**
 * How markdown's elements are drawn. A block still being written is `settled: false`: its
 * mermaid source is shown as code, since half a diagram is an error (decision 236).
 */
const componentsFor = (settled: boolean): Components => ({
  a: link,
  code,
  // A table wider than the reply scrolls sideways on its own instead of widening the page.
  table: ({ node, children }) => <ReplyTable node={node}>{children}</ReplyTable>,
  img: ({ src, alt }) => <ReplyImage src={typeof src === "string" ? src : ""} alt={alt ?? ""} />,
  pre: ({ node, children }) => {
    const code = fenced(node);
    if (!code) return <pre>{children}</pre>;
    if (settled && code.language.toLowerCase() === "mermaid") return <Diagram source={code.text} />;
    return <CodeBlock language={code.language} text={code.text} settled={settled} />;
  },
});
const SETTLED = componentsFor(true);
const WRITING = componentsFor(false);

/**
 * An image's address is kept as written (a Windows path or a `file:` URL is not a web address)
 * because `ReplyImage` decides what it is and never uses it as a source itself; so is a link to
 * a file, which `FileChip` opens in the editor and never follows. Every other address goes
 * through the usual filter.
 */
const urlTransform = (url: string, key: string, node: { tagName: string }) =>
  (key === "src" && node.tagName === "img") || (key === "href" && fileTarget(url))
    ? url
    : defaultUrlTransform(url);

/** One parse of one piece of markdown; memoized so unchanged text skips parsing. */
const Block = memo(function Block(props: { text: string; settled: boolean }) {
  return (
    <ReactMarkdown
      remarkPlugins={plugins}
      components={props.settled ? SETTLED : WRITING}
      urlTransform={urlTransform}
      skipHtml
    >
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
  const text = citationsAsLinks(props.text, props.streaming);
  const blocks = props.streaming ? splitBlocks(text) : [text];
  // Blocks only ever change at the end, so a block's place is its identity.
  return blocks.map((block, index) => (
    <Block
      // biome-ignore lint/suspicious/noArrayIndexKey: a streamed block keeps its index for good
      key={index}
      text={block}
      settled={!props.streaming || index < blocks.length - 1}
    />
  ));
});
