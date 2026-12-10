import { Plus, X } from "lucide-react";
import { t } from "../../i18n/t.ts";
import { editVariable, emptyVariable, type VariableRow } from "./accountVariables.ts";
import { InfoTip } from "./settingRow.tsx";

/**
 * Variables set on an account for its CLI (decision 274): a gateway's address and token, model
 * names, a cloud profile. A secret's value is typed once and stays on the server.
 */
export function AccountVariables(props: {
  rows: readonly VariableRow[];
  onChange(rows: VariableRow[]): void;
}) {
  const { rows, onChange } = props;
  const patch = (row: VariableRow, change: Partial<VariableRow>) =>
    onChange(rows.map((r) => (r.key === row.key ? editVariable(r, change) : r)));
  return (
    <div className="field-label">
      <span className="settings-row-title">
        {t("accounts.variables")}
        <InfoTip text={t("accounts.variablesHint")} />
      </span>
      {rows.map((row) => (
        <div key={row.key} className="account-title">
          <input
            className="input"
            aria-label={t("accounts.variableName")}
            placeholder={t("accounts.variableName")}
            value={row.name}
            spellCheck={false}
            onChange={(e) => patch(row, { name: e.target.value })}
          />
          <input
            className="input"
            aria-label={t("accounts.variableValue")}
            type={row.secret ? "password" : "text"}
            autoComplete="off"
            placeholder={row.stored ? t("accounts.variableKept") : t("accounts.variableValue")}
            value={row.value}
            spellCheck={false}
            onChange={(e) => patch(row, { value: e.target.value })}
          />
          <label className="small icon-label">
            <input
              type="checkbox"
              checked={row.secret}
              onChange={(e) => patch(row, { secret: e.target.checked })}
            />
            {t("accounts.variableSecret")}
          </label>
          <button
            type="button"
            className="icon-button"
            aria-label={t("accounts.variableRemove", { name: row.name || "—" })}
            onClick={() => onChange(rows.filter((r) => r.key !== row.key))}
          >
            <X size={14} aria-hidden="true" />
          </button>
        </div>
      ))}
      <button
        type="button"
        className="link-button small icon-label"
        onClick={() => onChange([...rows, emptyVariable()])}
      >
        <Plus size={14} aria-hidden="true" />
        {t("accounts.variableAdd")}
      </button>
    </div>
  );
}
