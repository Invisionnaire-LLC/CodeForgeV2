import type { InstanceView, ModelDefault } from "@codeforge/contracts";
import { Cpu, Gauge, Users } from "lucide-react";
import { useShell } from "../client.tsx";
import { t } from "../i18n/t.ts";
import { AccountIcon } from "./AccountIcon.tsx";
import { Picker } from "./Picker.tsx";
import { pickerModels } from "./pickerModels.ts";

/**
 * An account, then its model and effort (decision 246): the model list is the account's own, so
 * a default never names a model its account cannot run. "None" is the first choice.
 */
export function ModelDefaultPicker(props: {
  value: ModelDefault | null;
  onChange(next: ModelDefault | null): void;
  noneLabel: string;
  disabled?: boolean;
}) {
  const instances = useShell((s) => s.instances);
  const { value } = props;
  const instance = value ? instances.find((i) => i.id === value.instanceId) : undefined;
  const models = pickerModels(instance, value?.model);
  const model = models.find((m) => m.id === value?.model);
  const shown = (i: InstanceView) => i.id === value?.instanceId || i.enabled;

  const modelIcon = <Cpu size={14} aria-hidden="true" />;
  const effortIcon = <Gauge size={14} aria-hidden="true" />;
  return (
    <span className="inline-flex items-center gap-1.5">
      <Picker
        label={t("account.label")}
        value={value?.instanceId ?? ""}
        disabled={props.disabled}
        options={[
          { value: "", label: props.noneLabel, icon: <Users size={14} aria-hidden="true" /> },
          ...instances.filter(shown).map((i) => ({
            value: i.id,
            label: i.label,
            icon: <AccountIcon account={i} size={14} />,
          })),
        ]}
        onChange={(id) =>
          props.onChange(
            id ? { instanceId: id as ModelDefault["instanceId"], model: null, effort: null } : null,
          )
        }
      />
      {value && models.length > 0 && (
        <Picker
          label={t("model.label")}
          value={value.model ?? ""}
          disabled={props.disabled}
          options={[
            { value: "", label: t("model.default"), icon: modelIcon },
            ...models.map((m) => ({
              value: m.id,
              label: m.label,
              icon: modelIcon,
              hint: m.isDefault ? t("model.isDefault") : undefined,
            })),
          ]}
          onChange={(id) => props.onChange({ ...value, model: id || null, effort: null })}
        />
      )}
      {value && model && model.efforts.length > 0 && (
        <Picker
          label={t("model.effort")}
          value={value.effort ?? ""}
          disabled={props.disabled}
          options={[
            {
              value: "",
              label: model.defaultEffort
                ? t("model.effortDefault", { effort: model.defaultEffort })
                : t("model.default"),
              icon: effortIcon,
            },
            ...model.efforts.map((effort) => ({ value: effort, label: effort, icon: effortIcon })),
          ]}
          onChange={(effort) => props.onChange({ ...value, effort: effort || null })}
        />
      )}
    </span>
  );
}
