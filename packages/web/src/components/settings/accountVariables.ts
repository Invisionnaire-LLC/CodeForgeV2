import type { AccountEnvEntry } from "@codeforge/contracts";

/**
 * A variable as the account form edits it (decision 292). `stored` marks a secret whose value is
 * kept on the server: an empty value then means "keep it", and the server never sends it back.
 */
export interface VariableRow {
  key: number;
  name: string;
  value: string;
  secret: boolean;
  stored: boolean;
}

let next = 0;
const key = () => {
  next += 1;
  return next;
};

/** Rows from what the server lists; a secret comes without its value. */
export const variableRows = (entries: readonly AccountEnvEntry[]): VariableRow[] =>
  entries.map((e) => ({
    key: key(),
    name: e.name,
    value: e.value ?? "",
    secret: e.secret,
    stored: e.secret && e.value === null,
  }));

export const emptyVariable = (): VariableRow => ({
  key: key(),
  name: "",
  value: "",
  secret: false,
  stored: false,
});

/**
 * What to send: blank rows left out; a stored secret left empty is sent as null so the server keeps
 * it. Renaming a stored secret, or making it plain, needs its value typed again.
 */
export const variableEntries = (rows: readonly VariableRow[]): AccountEnvEntry[] =>
  rows
    .filter((r) => r.name.trim() || r.value)
    .map((r) => ({
      name: r.name.trim(),
      value: r.stored && r.secret && r.value === "" ? null : r.value,
      secret: r.secret,
    }));

/** A row after an edit: a changed name or a secret made plain no longer refers to the stored value. */
export function editVariable(row: VariableRow, patch: Partial<VariableRow>): VariableRow {
  const renamed = patch.name !== undefined && patch.name !== row.name;
  const unsecret = patch.secret === false && row.secret;
  return { ...row, ...patch, stored: row.stored && !renamed && !unsecret };
}
