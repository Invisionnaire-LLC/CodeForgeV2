import type { InstanceView } from "@codeforge/contracts";
import { useState } from "react";
import { useCan, useClient } from "../../client.tsx";
import { useAction } from "../../commands/registry.ts";
import { errorText, t } from "../../i18n/t.ts";
import { modelSwitches } from "./accountModels.ts";

/** A list longer than this gets a filter box. */
const FILTER_FROM = 8;

/**
 * An account's models, each with a switch for whether the model pickers offer it (decision 277).
 * The default stays on, so a picker always has a model; "All off" leaves only the default.
 */
export function AccountModels(props: { instance: InstanceView }) {
  const { instance } = props;
  const client = useClient();
  const admin = useCan("admin");
  const [filter, setFilter] = useState("");
  const [error, setError] = useState<string | null>(null);
  const { rows, on, total, allOff } = modelSwitches(instance, filter);
  const save = async (hiddenModels: string[]) => {
    setError(null);
    const result = await client.command("instance.update", {
      instanceId: instance.id,
      hiddenModels,
    });
    if (result.status === "rejected") setError(errorText(result.error.code));
  };
  const allOn = () => void save([]);
  const offAll = () => void save(allOff);
  useAction("account.allModelsOn", allOn, { enabled: admin && on < total });
  useAction("account.allModelsOff", offAll, { enabled: admin && on > total - allOff.length });

  return (
    <section className="card-section">
      <div className="account-title">
        <h3 className="section-title account-all">{t("accounts.models")}</h3>
        {total > 0 && <span className="small muted">{t("accounts.modelsOn", { on, total })}</span>}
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
      </div>
      {total === 0 ? (
        <p className="small muted">{t("accounts.modelsEmpty")}</p>
      ) : (
        <>
          <p className="small muted">{t("accounts.modelsHint")}</p>
          {total > FILTER_FROM && (
            <input
              className="input"
              type="search"
              value={filter}
              placeholder={t("accounts.modelsFilter")}
              aria-label={t("accounts.modelsFilter")}
              onChange={(e) => setFilter(e.target.value)}
            />
          )}
          <ul className="account-list" style={{ maxHeight: 420, overflow: "auto" }}>
            {rows.map((row) => (
              <li key={row.id} className="account-title">
                <label className="setting-toggle account-all">
                  <input
                    type="checkbox"
                    checked={row.on}
                    disabled={!admin || row.isDefault}
                    aria-label={t("accounts.modelSwitch", { model: row.label })}
                    onChange={() => void save(row.toggled)}
                  />
                  <code>{row.label}</code>
                </label>
                {row.isDefault && <span className="chip">{t("accounts.modelDefault")}</span>}
              </li>
            ))}
            {rows.length === 0 && <li className="small muted">{t("accounts.modelsNone")}</li>}
          </ul>
        </>
      )}
      {error && <p className="field-error small">{error}</p>}
    </section>
  );
}
