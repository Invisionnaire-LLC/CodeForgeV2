import { Link } from "@tanstack/react-router";
import { Circle, CircleCheck } from "lucide-react";
import { useState } from "react";
import { Button, buttonVariants } from "~/components/ui/button.tsx";
import { useCan, useShell } from "../client.tsx";
import { formatShortcut } from "../commands/keys.ts";
import { bindingOf, useRegistry } from "../commands/registry.ts";
import { t } from "../i18n/t.ts";
import { AddProjectDialog } from "./AddProject.tsx";

function Step(props: { done: boolean; title: string; children: React.ReactNode }) {
  return (
    <li className={`onboarding-step${props.done ? " onboarding-done" : ""}`}>
      <span className="onboarding-mark" aria-hidden="true">
        {props.done ? <CircleCheck size={16} /> : <Circle size={16} />}
      </span>
      <div>
        <h2 className="onboarding-title">
          {props.title}
          {props.done && <span className="visually-hidden"> {t("onboarding.done")}</span>}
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
    <div className="settings-page onboarding">
      <header className="thread-header">
        <h1 className="thread-heading">{t("onboarding.title")}</h1>
      </header>
      <div className="settings-body">
        <p className="muted">{t("onboarding.intro")}</p>
        <ol className="onboarding-steps">
          <Step done={hasProject} title={t("onboarding.projectTitle")}>
            <p className="small muted">{t("onboarding.projectBody")}</p>
            {admin && (
              <Button type="button" size="sm" onClick={() => setAdding(true)}>
                {t("sidebar.addProject")}
              </Button>
            )}
            {adding && <AddProjectDialog onClose={() => setAdding(false)} />}
          </Step>
          <Step done={ready} title={t("onboarding.providerTitle")}>
            <p className="small muted">{t("onboarding.providerBody")}</p>
            <ul className="onboarding-providers">
              {providers.map((i) => (
                <li key={i.id}>
                  <strong>{i.label}</strong>{" "}
                  <span className="small muted">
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
              <Link to="/settings/accounts" className={buttonVariants({ size: "sm" })}>
                {t("onboarding.setUp")}
              </Link>
            )}
          </Step>
          <Step done={false} title={t("onboarding.tryTitle")}>
            <p className="small muted">{t("onboarding.tryBody")}</p>
          </Step>
        </ol>
        <p className="small muted">
          {palette
            ? t("onboarding.paletteTip", { keys: formatShortcut(palette) })
            : t("onboarding.paletteTipUnbound")}
        </p>
      </div>
    </div>
  );
}
