import { X } from "lucide-react";
import { type ComponentType, useEffect, useRef } from "react";
import { Button } from "~/components/ui/button.tsx";
import { useModalDialog } from "~/components/ui/dialog.tsx";
import { t } from "../../i18n/t.ts";
import { AccountPage } from "./AccountPage.tsx";
import { AccountsPage } from "./AccountsPage.tsx";
import { AppearancePage } from "./AppearancePage.tsx";
import { DevicesPage } from "./DevicesPage.tsx";
import { GeneralPage } from "./GeneralPage.tsx";
import { KeybindingsPage } from "./KeybindingsPage.tsx";
import { SettingsNav } from "./SettingsNav.tsx";
import type { SettingsTarget } from "./settingsDialog.ts";
import type { SettingsPath } from "./settingsIndex.ts";
import { ThreadsPage } from "./ThreadsPage.tsx";

// Opened from the sidebar; it is made of the same rows, so it shares this chunk (decision 349).
export { ProjectSettingsDialog } from "../ProjectSettingsDialog.tsx";

// Settings and Schedules load on demand from this chunk, so they are one file of the desktop
// package, whose file budget counts the web client's files (decisions 258, 270).
export { SchedulesPage } from "../SchedulesPage.tsx";

const PAGES: Record<SettingsPath, ComponentType> = {
  "/settings/general": GeneralPage,
  "/settings/appearance": AppearancePage,
  "/settings/keybindings": KeybindingsPage,
  "/settings/accounts": AccountsPage,
  "/settings/threads": ThreadsPage,
  "/settings/devices": DevicesPage,
};

/**
 * Settings, in a window over the page you were on (decision 324): the menu and its search on the
 * left, the open page on the right. Esc, the close button or a press outside closes it.
 */
export function SettingsDialog(props: { at: SettingsTarget; onClose(): void }) {
  const ref = useRef<HTMLDialogElement>(null);
  const { onClose } = props;
  useModalDialog(ref, onClose);
  useEffect(() => {
    const dialog = ref.current;
    if (!dialog) return;
    // A press on the page behind lands on the dialog itself: its backdrop covers the page.
    let outside = false;
    const press = (event: Event) => {
      outside = event.target === dialog;
    };
    const click = (event: Event) => {
      if (outside && event.target === dialog) onClose();
    };
    dialog.addEventListener("pointerdown", press);
    dialog.addEventListener("click", click);
    return () => {
      dialog.removeEventListener("pointerdown", press);
      dialog.removeEventListener("click", click);
    };
  }, [onClose]);
  const { page, account } = props.at;
  const Page = PAGES[page];
  return (
    <dialog
      ref={ref}
      className="h-[min(780px,100vh_-_48px)] max-h-none w-[min(1080px,100vw_-_48px)] max-w-none overflow-hidden rounded-[16px] border border-border bg-card p-0 text-foreground [box-shadow:0_24px_48px_-12px_rgb(0_0_0/40%)] open:flex backdrop:bg-black/35 narrow:h-[calc(100vh_-_24px)] narrow:w-[calc(100vw_-_24px)] narrow:open:flex-col"
      aria-label={t("settings.title")}
    >
      <SettingsNav at={props.at} />
      <div className="relative flex min-h-0 min-w-0 flex-1">
        {page === "/settings/accounts" && account ? (
          <AccountPage key={account} instanceId={account} />
        ) : (
          <Page key={page} />
        )}
        <Button
          type="button"
          variant="ghost"
          size="icon"
          className="absolute top-2.5 right-2.5"
          title={t("window.close")}
          aria-label={t("window.close")}
          onClick={onClose}
        >
          <X size={16} aria-hidden="true" />
        </Button>
      </div>
    </dialog>
  );
}
