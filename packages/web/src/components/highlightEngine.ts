// The code highlighter and every grammar it is given: one lazy chunk, fetched by the first code
// block that names a language (decision 235). lowlight's own entry also exports all 190 grammars
// it knows (290 KB gzipped); naming `createLowlight` alone lets the bundler drop them.
import bashGrammar from "highlight.js/lib/languages/bash";
import cGrammar from "highlight.js/lib/languages/c";
import cppGrammar from "highlight.js/lib/languages/cpp";
import csharpGrammar from "highlight.js/lib/languages/csharp";
import cssGrammar from "highlight.js/lib/languages/css";
import diffGrammar from "highlight.js/lib/languages/diff";
import dockerfileGrammar from "highlight.js/lib/languages/dockerfile";
import goGrammar from "highlight.js/lib/languages/go";
import graphqlGrammar from "highlight.js/lib/languages/graphql";
import iniGrammar from "highlight.js/lib/languages/ini";
import javaGrammar from "highlight.js/lib/languages/java";
import javascriptGrammar from "highlight.js/lib/languages/javascript";
import jsonGrammar from "highlight.js/lib/languages/json";
import kotlinGrammar from "highlight.js/lib/languages/kotlin";
import luaGrammar from "highlight.js/lib/languages/lua";
import markdownGrammar from "highlight.js/lib/languages/markdown";
import phpGrammar from "highlight.js/lib/languages/php";
import pythonGrammar from "highlight.js/lib/languages/python";
import rubyGrammar from "highlight.js/lib/languages/ruby";
import rustGrammar from "highlight.js/lib/languages/rust";
import sqlGrammar from "highlight.js/lib/languages/sql";
import swiftGrammar from "highlight.js/lib/languages/swift";
import typescriptGrammar from "highlight.js/lib/languages/typescript";
import xmlGrammar from "highlight.js/lib/languages/xml";
import yamlGrammar from "highlight.js/lib/languages/yaml";
import { createLowlight } from "lowlight";

/** The grammars by the name `languageFor` gives. */
export const GRAMMARS = {
  bash: bashGrammar,
  c: cGrammar,
  cpp: cppGrammar,
  csharp: csharpGrammar,
  css: cssGrammar,
  diff: diffGrammar,
  dockerfile: dockerfileGrammar,
  go: goGrammar,
  graphql: graphqlGrammar,
  ini: iniGrammar,
  java: javaGrammar,
  javascript: javascriptGrammar,
  json: jsonGrammar,
  kotlin: kotlinGrammar,
  lua: luaGrammar,
  markdown: markdownGrammar,
  php: phpGrammar,
  python: pythonGrammar,
  ruby: rubyGrammar,
  rust: rustGrammar,
  sql: sqlGrammar,
  swift: swiftGrammar,
  typescript: typescriptGrammar,
  xml: xmlGrammar,
  yaml: yamlGrammar,
};

export { createLowlight };
