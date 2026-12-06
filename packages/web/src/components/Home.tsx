import { useShell } from "../client.tsx";
import { t } from "../i18n/t.ts";

export function Home() {
  const hasProjects = useShell((s) => Object.keys(s.projects).length > 0);
  return (
    <div className="empty-state">
      <h1>{hasProjects ? t("home.pickTitle") : t("home.welcomeTitle")}</h1>
      <p className="muted">{hasProjects ? t("home.pickBody") : t("home.welcomeBody")}</p>
    </div>
  );
}
