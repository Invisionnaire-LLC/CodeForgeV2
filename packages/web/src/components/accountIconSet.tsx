import type { AccountIconName } from "@codeforge/contracts";
import {
  Briefcase,
  Bug,
  Building2,
  Cloud,
  Code,
  Coffee,
  Flame,
  FlaskConical,
  Gamepad2,
  Globe,
  GraduationCap,
  Heart,
  House,
  Leaf,
  type LucideIcon,
  Moon,
  Music,
  Rocket,
  Shield,
  Star,
  Sun,
  Terminal,
  User,
  Users,
  Zap,
} from "lucide-react";

/** The icons an account's mark may be (decision 251); loaded only where one is shown or chosen. */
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
