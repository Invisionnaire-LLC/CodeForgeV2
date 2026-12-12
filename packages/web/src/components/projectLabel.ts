import type { ProjectView } from "@codeforge/contracts";
import { t } from "../i18n/t.ts";

/** A project's name as shown: the server's "No project" project is named in the reader's language. */
export const projectLabel = (project: Pick<ProjectView, "name" | "scratch">): string =>
  project.scratch ? t("sidebar.noProject") : project.name;

/** What the button that starts a thread in the project says. */
export const newThreadLabel = (project: Pick<ProjectView, "name" | "scratch">): string =>
  project.scratch
    ? t("sidebar.newThreadNoProject")
    : t("sidebar.newThread", { project: project.name });
