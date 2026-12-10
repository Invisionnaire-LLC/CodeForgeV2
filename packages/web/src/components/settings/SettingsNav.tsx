import { Link, useNavigate } from "@tanstack/react-router";
import {
  ArrowLeft,
  Keyboard,
  type LucideIcon,
  MessagesSquare,
  MonitorSmartphone,
  Palette,
  SlidersHorizontal,
  Users,
} from "lucide-react";
import { Button } from "~/components/ui/button.tsx";
import { cn } from "~/lib/utils.ts";
import { useCan } from "../../client.tsx";
import type { MessageKey } from "../../i18n/en.ts";
import { t } from "../../i18n/t.ts";
import { SIDEBAR_FRAME } from "../Sidebar.tsx";

type SettingsPath =
  | "/settings/general"
  | "/settings/threads"
  | "/settings/accounts"
  | "/settings/devices"
  | "/settings/appearance"
  | "/settings/keybindings";

const SECTIONS: readonly {
  to: SettingsPath;
  label: MessageKey;
  icon: LucideIcon;
  admin: boolean;
}[] = [
  { to: "/settings/general", label: "settings.general", icon: SlidersHorizontal, admin: false },
  { to: "/settings/threads", label: "settings.threads", icon: MessagesSquare, admin: false },
  { to: "/settings/accounts", label: "accounts.title", icon: Users, admin: true },
  { to: "/settings/devices", label: "devices.title", icon: MonitorSmartphone, admin: true },
  { to: "/settings/appearance", label: "theme.title", icon: Palette, admin: false },
  { to: "/settings/keybindings", label: "keybindings.title", icon: Keyboard, admin: false },
];

/**
 * Settings get a page of their own (decision 184): this list takes the project sidebar's place,
 * and Back returns to the page open before settings.
 */
export function SettingsNav(props: { back: string }) {
  const admin = useCan("admin");
  const navigate = useNavigate();
  return (
    <nav
      className={cn("flex min-h-0 flex-col overflow-hidden px-2 py-2.5", SIDEBAR_FRAME)}
      aria-label={t("settings.title")}
    >
      <Button
        type="button"
        variant="link"
        size="sm"
        className="mt-0 mr-0 mb-2.5 ml-0.5 inline-flex items-center gap-1.5 self-start"
        onClick={() => void navigate({ to: props.back })}
      >
        <ArrowLeft size={14} aria-hidden="true" />
        {t("settings.back")}
      </Button>
      <h2 className="px-2 pt-0 pb-1.5 font-medium text-[12px] text-muted-foreground">
        {t("settings.title")}
      </h2>
      <ul className="m-0 list-none p-0">
        {SECTIONS.filter((s) => admin || !s.admin).map((section) => (
          <li key={section.to}>
            <Link
              to={section.to}
              className="flex items-center gap-2 rounded-sm px-2 py-1.5 text-[13px] text-foreground no-underline"
              activeProps={{ className: "bg-secondary font-semibold", "aria-current": "page" }}
              inactiveProps={{ className: "hover:bg-accent" }}
            >
              <section.icon size={15} aria-hidden="true" />
              {t(section.label)}
            </Link>
          </li>
        ))}
      </ul>
    </nav>
  );
}
