import {
  Bot,
  Brain,
  ClipboardList,
  Code,
  Cpu,
  Eye,
  FilePen,
  FileText,
  FolderSearch,
  Globe,
  Hammer,
  ImageIcon,
  Layers,
  Lightbulb,
  ListTodo,
  type LucideIcon,
  MessageCircleQuestion,
  Plug,
  Search,
  Sparkles,
  SquareTerminal,
  Terminal,
  TextSearch,
  Wrench,
  Zap,
} from "lucide-react";
import type { RowIconName } from "./rowIcons.ts";

const GLYPHS: Readonly<Record<RowIconName, LucideIcon>> = {
  terminal: Terminal,
  squareTerminal: SquareTerminal,
  lightbulb: Lightbulb,
  brain: Brain,
  bot: Bot,
  filePen: FilePen,
  fileText: FileText,
  eye: Eye,
  textSearch: TextSearch,
  folderSearch: FolderSearch,
  search: Search,
  globe: Globe,
  listTodo: ListTodo,
  clipboardList: ClipboardList,
  question: MessageCircleQuestion,
  sparkles: Sparkles,
  plug: Plug,
  image: ImageIcon,
  wrench: Wrench,
  hammer: Hammer,
  zap: Zap,
  code: Code,
  cpu: Cpu,
  layers: Layers,
};

/**
 * One of the timeline rows' icons (decision 257). Loaded apart from the first script, as the
 * account icons are (decision 251).
 */
export function RowGlyph(props: { name: RowIconName; size: number; className?: string }) {
  const Glyph = GLYPHS[props.name];
  return <Glyph size={props.size} className={props.className} aria-hidden="true" />;
}
