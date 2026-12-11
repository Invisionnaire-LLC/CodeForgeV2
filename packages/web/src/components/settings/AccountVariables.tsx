import { Plus, X } from "lucide-react";
import { Button } from "~/components/ui/button.tsx";
import { FieldLabel } from "~/components/ui/field.tsx";
import { Input } from "~/components/ui/input.tsx";
import { ItemTitle } from "~/components/ui/item.tsx";
import { t } from "../../i18n/t.ts";
import { editVariable, emptyVariable, type VariableRow } from "./accountVariables.ts";
import { InfoTip } from "./settingRow.tsx";

/**
 * Variables set on an account for its CLI (decision 292): a gateway's address and token, model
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
    <FieldLabel as="div">
      <span className="flex items-center font-medium">
        {t("accounts.variables")}
        <InfoTip text={t("accounts.variablesHint")} />
      </span>
      {rows.map((row) => (
        <ItemTitle key={row.key}>
          <Input
            aria-label={t("accounts.variableName")}
            placeholder={t("accounts.variableName")}
            value={row.name}
            spellCheck={false}
            onChange={(e) => patch(row, { name: e.target.value })}
          />
          <Input
            aria-label={t("accounts.variableValue")}
            type={row.secret ? "password" : "text"}
            autoComplete="off"
            placeholder={row.stored ? t("accounts.variableKept") : t("accounts.variableValue")}
            value={row.value}
            spellCheck={false}
            onChange={(e) => patch(row, { value: e.target.value })}
          />
          <label className="text-[12px] inline-flex items-center gap-1.5">
            <input
              type="checkbox"
              checked={row.secret}
              onChange={(e) => patch(row, { secret: e.target.checked })}
            />
            {t("accounts.variableSecret")}
          </label>
          <Button
            type="button"
            variant="ghost"
            size="icon"
            aria-label={t("accounts.variableRemove", { name: row.name || "—" })}
            onClick={() => onChange(rows.filter((r) => r.key !== row.key))}
          >
            <X size={14} aria-hidden="true" />
          </Button>
        </ItemTitle>
      ))}
      <Button
        type="button"
        variant="link"
        size="sm"
        className="inline-flex items-center gap-1.5"
        onClick={() => onChange([...rows, emptyVariable()])}
      >
        <Plus size={14} aria-hidden="true" />
        {t("accounts.variableAdd")}
      </Button>
    </FieldLabel>
  );
}
