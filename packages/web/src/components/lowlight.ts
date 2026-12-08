// lowlight's entry also exports every grammar it knows (290 KB gzipped). Importing the one name
// here lets the bundler drop them, so the lazy chunk is the highlighter alone.
export { createLowlight } from "lowlight";
