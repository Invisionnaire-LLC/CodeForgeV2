import { useShell } from "../client.tsx";
import { t } from "../i18n/t.ts";
import { Onboarding } from "./Onboarding.tsx";

export function Home() {
  const hasProjects = useShell((s) => Object.keys(s.projects).length > 0);
  const loaded = useShell((s) => s.loaded);
  // A fresh install starts here (S01).
  if (loaded && !hasProjects) return <Onboarding />;
  return (
    <div className="m-auto max-w-110 p-6 text-center">
      <h1 className="mb-2 text-[20px]">
        {hasProjects ? t("home.pickTitle") : t("home.welcomeTitle")}
      </h1>
      <p className="text-muted-foreground">
        {hasProjects ? t("home.pickBody") : t("home.welcomeBody")}
      </p>
    </div>
  );
}
