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
import { useCan } from "../../client.tsx";
import type { MessageKey } from "../../i18n/en.ts";
import { t } from "../../i18n/t.ts";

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
    <nav className="sidebar settings-nav" aria-label={t("settings.title")}>
      <Button
        type="button"
        variant="link"
        size="sm"
        className="icon-label settings-back"
        onClick={() => void navigate({ to: props.back })}
      >
        <ArrowLeft size={14} aria-hidden="true" />
        {t("settings.back")}
      </Button>
      <h2 className="sidebar-title settings-nav-title">{t("settings.title")}</h2>
      <ul className="settings-nav-list">
        {SECTIONS.filter((s) => admin || !s.admin).map((section) => (
          <li key={section.to}>
            <Link
              to={section.to}
              className="settings-nav-link"
              activeProps={{ className: "settings-nav-link is-active", "aria-current": "page" }}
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
