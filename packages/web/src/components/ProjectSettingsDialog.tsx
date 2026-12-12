import type {
  ModelDefault,
  ProjectThreadDefaults,
  ProjectView,
  RuntimeMode,
  StartIn,
} from "@codeforge/contracts";
import { Server } from "lucide-react";
import { useState } from "react";
import { Button } from "~/components/ui/button.tsx";
import { Dialog, DialogTitle } from "~/components/ui/dialog.tsx";
import { FieldActions, FieldError } from "~/components/ui/field.tsx";
import { useCan, useClient } from "../client.tsx";
import { errorText, t } from "../i18n/t.ts";
import { ModelDefaultPicker } from "./ModelDefaultPicker.tsx";
import { Picker } from "./Picker.tsx";
import { projectLabel } from "./projectLabel.ts";
import { useServerSettings } from "./settings/serverSettings.ts";
import { MODE_OPTIONS, SettingRow, SettingsCard, START_OPTIONS } from "./settings/settingRow.tsx";

const NONE: ProjectThreadDefaults = { model: null, effort: null, runtimeMode: null, startIn: null };

/**
 * A project's own defaults for new threads (decision 246), each "use the server's" until set.
 * Every change is saved as it is made.
 */
export function ProjectSettingsDialog(props: { project: ProjectView; onClose(): void }) {
  const client = useClient();
  const admin = useCan("admin");
  const { settings } = useServerSettings();
  const { project } = props;
  const own = project.threadDefaults ?? NONE;
  const [error, setError] = useState<string | null>(null);

  const save = async (
    instanceId: ModelDefault["instanceId"] | null,
    next: ProjectThreadDefaults,
  ) => {
    const result = await client.command("project.setThreadDefaults", {
      projectId: project.id,
      instanceId,
      threadDefaults: next,
    });
    setError(result.status === "rejected" ? errorText(result.error.code) : null);
  };
  const model: ModelDefault | null = project.defaultInstanceId
    ? { instanceId: project.defaultInstanceId, model: own.model, effort: own.effort }
    : null;
  const serverMode = MODE_OPTIONS.find((o) => o.value === settings?.newThreadRuntimeMode);
  const serverStart = START_OPTIONS.find((o) => o.value === settings?.newThreadStartIn);
  const serverChoice = (choice: string | undefined) =>
    choice ? t("project.useServerValue", { value: choice }) : t("project.useServer");
  const serverIcon = <Server size={14} aria-hidden="true" />;

  return (
    <Dialog onClose={props.onClose} size="wide">
      <DialogTitle>{t("project.settingsTitle", { project: projectLabel(project) })}</DialogTitle>
      {error && <FieldError>{error}</FieldError>}
      <SettingsCard>
        <SettingRow title={t("threads.defaultModel")} hint={t("project.defaultModelHint")}>
          <ModelDefaultPicker
            value={model}
            noneLabel={t("project.useServer")}
            disabled={!admin}
            onChange={(next) =>
              void save(next?.instanceId ?? null, {
                ...own,
                model: next?.model ?? null,
                effort: next?.effort ?? null,
              })
            }
          />
        </SettingRow>
        <SettingRow title={t("threads.mode")} hint={t("project.modeHint")}>
          <Picker
            label={t("threads.mode")}
            value={own.runtimeMode ?? ""}
            disabled={!admin}
            options={[
              {
                value: "",
                label: serverChoice(serverMode && t(serverMode.label)),
                icon: serverIcon,
              },
              ...MODE_OPTIONS.map(({ value, label, Icon }) => ({
                value,
                label: t(label),
                icon: <Icon size={14} aria-hidden="true" />,
              })),
            ]}
            onChange={(mode) =>
              void save(project.defaultInstanceId, {
                ...own,
                runtimeMode: (mode || null) as RuntimeMode | null,
              })
            }
          />
        </SettingRow>
        {/* A thread without a project always gets a folder of its own. */}
        {!project.scratch && (
          <SettingRow title={t("threads.startIn")} hint={t("project.startInHint")}>
            <Picker
              label={t("threads.startIn")}
              value={own.startIn ?? ""}
              disabled={!admin}
              options={[
                {
                  value: "",
                  label: serverChoice(serverStart && t(serverStart.label)),
                  icon: serverIcon,
                },
                ...START_OPTIONS.map(({ value, label, Icon }) => ({
                  value,
                  label: t(label),
                  icon: <Icon size={14} aria-hidden="true" />,
                })),
              ]}
              onChange={(where) =>
                void save(project.defaultInstanceId, {
                  ...own,
                  startIn: (where || null) as StartIn | null,
                })
              }
            />
          </SettingRow>
        )}
      </SettingsCard>
      <FieldActions>
        <Button type="button" variant="primary" onClick={props.onClose}>
          {t("project.settingsDone")}
        </Button>
      </FieldActions>
    </Dialog>
  );
}
