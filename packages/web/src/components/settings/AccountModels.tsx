import type { InstanceView } from "@codeforge/contracts";
import { type FormEvent, type ReactNode, useState } from "react";
import { useCan, useClient } from "../../client.tsx";
import { useAction } from "../../commands/registry.ts";
import { errorText, t } from "../../i18n/t.ts";
import { modelSwitches, withDefault } from "./accountModels.ts";
import { InfoTip, SettingRow, SettingsSection, Switch } from "./settingRow.tsx";

/** A list longer than this gets a filter box. */
const FILTER_FROM = 8;

/**
 * An account's models, the one place to manage them (decisions 277, 278): which one is the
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
  const update = async (payload: { hiddenModels?: string[]; customModels?: string[] }) => {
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
              <span className="small muted">{t("accounts.modelsOn", { on, total })}</span>
            )}
            <InfoTip text={t("accounts.modelsHint")} />
            {props.refresh}
            {admin && total > 1 && (
              <>
                <button type="button" className="button button-small" onClick={allOn}>
                  {t("accounts.modelsAllOn")}
                </button>
                <button type="button" className="button button-small" onClick={offAll}>
                  {t("accounts.modelsAllOff")}
                </button>
              </>
            )}
          </>
        }
      >
        {own.length > 0 && (
          <SettingRow title={t("accounts.defaultModel")} hint={t("accounts.defaultModelHint")}>
            <select
              className="input input-small"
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
            </select>
          </SettingRow>
        )}
        {canAdd && admin && (
          <SettingRow title={t("accounts.addModel")} hint={t("accounts.addModelHint")}>
            <form className="icon-label" onSubmit={add}>
              <input
                className="input input-small"
                value={adding}
                spellCheck={false}
                aria-label={t("accounts.addModel")}
                placeholder={t("accounts.addModelPlaceholder")}
                onChange={(e) => setAdding(e.target.value.replace(/\s/g, ""))}
              />
              <button type="submit" className="button button-small" disabled={!adding.trim()}>
                {t("accounts.addModelButton")}
              </button>
            </form>
          </SettingRow>
        )}
        {total > FILTER_FROM && (
          <SettingRow title={t("accounts.modelsFilter")}>
            <input
              className="input input-small"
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
        <ul className="settings-card" style={{ marginTop: 10, maxHeight: 480, overflow: "auto" }}>
          {rows.map((row) => (
            <li key={row.id} className="settings-row" style={{ padding: "8px 16px" }}>
              <span className="settings-row-title">
                <code>{row.label}</code>
                {row.isDefault && (
                  <span className="chip" style={{ marginLeft: 8 }}>
                    {t("accounts.modelDefault")}
                  </span>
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
            <li className="settings-row small muted">{t("accounts.modelsNone")}</li>
          )}
        </ul>
      )}
      {error && <p className="field-error small">{error}</p>}
    </>
  );
}
