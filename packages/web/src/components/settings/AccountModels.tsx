import { accountSpeeds, type InstanceView, STANDARD_SPEED } from "@codeforge/contracts";
import { type FormEvent, type ReactNode, useState } from "react";
import { Badge } from "~/components/ui/badge.tsx";
import { Button } from "~/components/ui/button.tsx";
import { FieldError } from "~/components/ui/field.tsx";
import { Input, NativeSelect } from "~/components/ui/input.tsx";
import { Switch } from "~/components/ui/switch.tsx";
import { cn } from "~/lib/utils.ts";
import { useCan, useClient } from "../../client.tsx";
import { useAction } from "../../commands/registry.ts";
import { errorText, t } from "../../i18n/t.ts";
import { modelSwitches, withDefault } from "./accountModels.ts";
import { InfoTip, SETTINGS_ROW, SettingRow, SettingsCard, SettingsSection } from "./settingRow.tsx";

/** A list longer than this gets a filter box. */
const FILTER_FROM = 8;

/**
 * An account's models, the one place to manage them (decisions 295, 296): which one is the
 * default, a model to add by its id, and a switch each for whether the model pickers offer it.
 * The default stays on, so a picker always has a model; "All off" leaves only the default.
 */
export function AccountModels(props: { instance: InstanceView; refresh?: ReactNode }) {
  const { instance } = props;
  const client = useClient();
  const admin = useCan("admin");
  const [filter, setFilter] = useState("");
  const [adding, setAdding] = useState("");
  const [error, setError] = useState<string | null>(null);
  const { rows, on, total, allOff } = modelSwitches(instance, filter);
  const own = instance.customModels;
  // Adding replaces the CLI's own list, so it is offered where the account has a list of its own
  // or a gateway to run one.
  const canAdd = instance.kind === "claude" && (own.length > 0 || instance.gateway !== null);
  const speeds = accountSpeeds(instance.catalog);
  const cliSpeed = instance.catalog?.models.find((m) => m.isDefault)?.defaultSpeed;
  const update = async (payload: {
    hiddenModels?: string[];
    customModels?: string[];
    speed?: string | null;
  }) => {
    setError(null);
    const result = await client.command("instance.update", { instanceId: instance.id, ...payload });
    if (result.status === "rejected")
      setError(result.error.message || errorText(result.error.code));
  };
  const allOn = () => void update({ hiddenModels: [] });
  const offAll = () => void update({ hiddenModels: allOff });
  useAction("account.allModelsOn", allOn, { enabled: admin && on < total });
  useAction("account.allModelsOff", offAll, { enabled: admin && on > total - allOff.length });
  const add = (e: FormEvent) => {
    e.preventDefault();
    const id = adding.trim();
    if (!id || own.includes(id)) return;
    setAdding("");
    void update({ customModels: [...own, id] });
  };

  return (
    <>
      <SettingsSection
        title={t("accounts.models")}
        actions={
          <>
            {total > 0 && (
              <span className="text-[12px] text-muted-foreground">
                {t("accounts.modelsOn", { on, total })}
              </span>
            )}
            <InfoTip text={t("accounts.modelsHint")} />
            {props.refresh}
            {admin && total > 1 && (
              <>
                <Button type="button" size="sm" onClick={allOn}>
                  {t("accounts.modelsAllOn")}
                </Button>
                <Button type="button" size="sm" onClick={offAll}>
                  {t("accounts.modelsAllOff")}
                </Button>
              </>
            )}
          </>
        }
      >
        {own.length > 0 && (
          <SettingRow title={t("accounts.defaultModel")} hint={t("accounts.defaultModelHint")}>
            <NativeSelect
              size="sm"
              value={own[0]}
              disabled={!admin}
              aria-label={t("accounts.defaultModel")}
              onChange={(e) => void update(withDefault(instance, e.target.value))}
            >
              {own.map((id) => (
                <option key={id} value={id}>
                  {id}
                </option>
              ))}
            </NativeSelect>
          </SettingRow>
        )}
        {speeds.length > 0 && (
          <SettingRow title={t("accounts.speed")} hint={t("accounts.speedHint")}>
            <NativeSelect
              size="sm"
              value={instance.speed ?? ""}
              disabled={!admin}
              aria-label={t("accounts.speed")}
              onChange={(e) => void update({ speed: e.target.value || null })}
            >
              <option value="">
                {t("accounts.speedOwn", {
                  speed: speeds.find((s) => s.id === cliSpeed)?.label ?? t("model.speedStandard"),
                })}
              </option>
              <option value={STANDARD_SPEED}>{t("model.speedStandard")}</option>
              {speeds.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.label}
                </option>
              ))}
            </NativeSelect>
          </SettingRow>
        )}
        {canAdd && admin && (
          <SettingRow title={t("accounts.addModel")} hint={t("accounts.addModelHint")}>
            <form className="inline-flex items-center gap-1.5" onSubmit={add}>
              <Input
                size="sm"
                value={adding}
                spellCheck={false}
                aria-label={t("accounts.addModel")}
                placeholder={t("accounts.addModelPlaceholder")}
                onChange={(e) => setAdding(e.target.value.replace(/\s/g, ""))}
              />
              <Button type="submit" size="sm" disabled={!adding.trim()}>
                {t("accounts.addModelButton")}
              </Button>
            </form>
          </SettingRow>
        )}
        {total > FILTER_FROM && (
          <SettingRow title={t("accounts.modelsFilter")}>
            <Input
              size="sm"
              type="search"
              value={filter}
              aria-label={t("accounts.modelsFilter")}
              onChange={(e) => setFilter(e.target.value)}
            />
          </SettingRow>
        )}
        {total === 0 && <SettingRow title={t("accounts.modelsEmpty")} />}
      </SettingsSection>
      {total > 0 && (
        <SettingsCard className="mt-2.5 max-h-120 overflow-auto">
          {rows.map((row) => (
            <li key={row.id} className={cn(SETTINGS_ROW, "py-2")}>
              <span className="flex items-center font-medium">
                <code>{row.label}</code>
                {row.isDefault && (
                  <Badge style={{ marginLeft: 8 }}>{t("accounts.modelDefault")}</Badge>
                )}
              </span>
              <Switch
                checked={row.on}
                disabled={!admin || row.isDefault}
                aria-label={t("accounts.modelSwitch", { model: row.label })}
                onChange={() => void update({ hiddenModels: row.toggled })}
              />
            </li>
          ))}
          {rows.length === 0 && (
            <li className={cn(SETTINGS_ROW, "text-[12px] text-muted-foreground")}>
              {t("accounts.modelsNone")}
            </li>
          )}
        </SettingsCard>
      )}
      {error && <FieldError>{error}</FieldError>}
    </>
  );
}
