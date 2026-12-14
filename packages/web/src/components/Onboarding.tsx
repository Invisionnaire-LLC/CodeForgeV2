import { Circle, CircleCheck } from "lucide-react";
import { useState } from "react";
import { Button } from "~/components/ui/button.tsx";
import { PageHeader, PageTitle } from "~/components/ui/page-header.tsx";
import { cn } from "~/lib/utils.ts";
import { useCan, useShell } from "../client.tsx";
import { formatShortcut } from "../commands/keys.ts";
import { bindingOf, useRegistry } from "../commands/registry.ts";
import { t } from "../i18n/t.ts";
import { AddProjectDialog } from "./AddProject.tsx";
import { openSettings } from "./settings/settingsDialog.ts";

function Step(props: { done: boolean; title: string; children: React.ReactNode }) {
  return (
    <li className="flex gap-3 rounded-sm border border-border px-3.5 py-3">
      <span
        className={cn(
          "inline-flex w-[1.2em] pt-0.5 text-[18px]",
          props.done ? "text-success" : "text-muted-foreground",
        )}
        aria-hidden="true"
      >
        {props.done ? <CircleCheck size={16} /> : <Circle size={16} />}
      </span>
      <div>
        <h2 className="text-[15px] mb-1">
          {props.title}
          {props.done && <span className="sr-only"> {t("onboarding.done")}</span>}
        </h2>
        {props.children}
      </div>
    </li>
  );
}

/**
 * First run (S01): add a project and set up a provider. Provider CLIs are found passively; nothing
 * here signs in or starts a tool server.
 */
export function Onboarding() {
  const admin = useCan("admin");
  const hasProject = useShell((s) => Object.keys(s.projects).length > 0);
  const instances = useShell((s) => s.instances);
  const overrides = useRegistry((s) => s.overrides);
  const [adding, setAdding] = useState(false);
  const providers = instances.filter((i) => i.kind !== "replay");
  const ready = providers.some((i) => i.enabled && i.available && i.authState === "ok");
  const palette = bindingOf("palette.open", overrides);
  return (
    <div className="flex w-full min-h-0 flex-col">
      <PageHeader>
        <PageTitle>{t("onboarding.title")}</PageTitle>
      </PageHeader>
      <div className="overflow-auto py-4 px-5 max-w-225">
        <p className="text-muted-foreground">{t("onboarding.intro")}</p>
        <ol className="list-none p-0 my-4 mx-0 flex flex-col gap-4">
          <Step done={hasProject} title={t("onboarding.projectTitle")}>
            <p className="text-[12px] text-muted-foreground">{t("onboarding.projectBody")}</p>
            {admin && (
              <Button type="button" size="sm" onClick={() => setAdding(true)}>
                {t("sidebar.addProject")}
              </Button>
            )}
            {adding && <AddProjectDialog onClose={() => setAdding(false)} />}
          </Step>
          <Step done={ready} title={t("onboarding.providerTitle")}>
            <p className="text-[12px] text-muted-foreground">{t("onboarding.providerBody")}</p>
            <ul className="mt-1.5 mr-0 mb-2.5 ml-0 pl-4.5">
              {providers.map((i) => (
                <li key={i.id}>
                  <strong>{i.label}</strong>{" "}
                  <span className="text-[12px] text-muted-foreground">
                    {!i.available
                      ? (i.detail ?? t("accounts.unavailable"))
                      : i.authState === "ok"
                        ? t("onboarding.signedIn")
                        : t(`accounts.auth.${i.authState}`)}
                  </span>
                </li>
              ))}
            </ul>
            {admin && (
              <Button
                type="button"
                size="sm"
                onClick={() => openSettings({ page: "/settings/accounts" })}
              >
                {t("onboarding.setUp")}
              </Button>
            )}
          </Step>
          <Step done={false} title={t("onboarding.tryTitle")}>
            <p className="text-[12px] text-muted-foreground">{t("onboarding.tryBody")}</p>
          </Step>
        </ol>
        <p className="text-[12px] text-muted-foreground">
          {palette
            ? t("onboarding.paletteTip", { keys: formatShortcut(palette) })
            : t("onboarding.paletteTipUnbound")}
        </p>
      </div>
    </div>
  );
}
