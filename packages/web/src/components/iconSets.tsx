import type { AccountIconName } from "@codeforge/contracts";
import {
  Bot,
  Brain,
  Briefcase,
  Bug,
  Building2,
  ClipboardList,
  Cloud,
  Code,
  Coffee,
  Cpu,
  Eye,
  FilePen,
  FileText,
  Flame,
  FlaskConical,
  FolderSearch,
  Gamepad2,
  Globe,
  GraduationCap,
  Hammer,
  Heart,
  House,
  ImageIcon,
  Layers,
  Leaf,
  Lightbulb,
  ListTodo,
  type LucideIcon,
  MessageCircleQuestion,
  Moon,
  Music,
  Plug,
  Rocket,
  Search,
  Shield,
  Sparkles,
  SquareTerminal,
  Star,
  Sun,
  Terminal,
  TextSearch,
  User,
  Users,
  Wrench,
  Zap,
} from "lucide-react";
import type { RowIconName } from "./rowIcons.ts";

/**
 * The icons an account's mark may be (decision 251) and the timeline rows' icons (decision 257),
 * loaded only where one is shown or chosen.
 */
const ACCOUNT_ICON_SET: Record<AccountIconName, LucideIcon> = {
  briefcase: Briefcase,
  house: House,
  user: User,
  users: Users,
  building: Building2,
  "graduation-cap": GraduationCap,
  flask: FlaskConical,
  rocket: Rocket,
  star: Star,
  heart: Heart,
  zap: Zap,
  flame: Flame,
  leaf: Leaf,
  sun: Sun,
  moon: Moon,
  cloud: Cloud,
  code: Code,
  terminal: Terminal,
  bug: Bug,
  shield: Shield,
  globe: Globe,
  gamepad: Gamepad2,
  music: Music,
  coffee: Coffee,
};

export function AccountIconGlyph(props: { name: AccountIconName; size: number }) {
  const Glyph = ACCOUNT_ICON_SET[props.name];
  return <Glyph size={props.size} strokeWidth={2.5} aria-hidden="true" />;
}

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
 * One of the timeline rows' icons (decision 257). In this chunk with the account icons, so the
 * two sets are one file of the desktop package, not two (its file budget counts them).
 */
export function RowGlyph(props: { name: RowIconName; size: number; className?: string }) {
  const Glyph = GLYPHS[props.name];
  return <Glyph size={props.size} className={props.className} aria-hidden="true" />;
}
