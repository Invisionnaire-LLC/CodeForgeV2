import type { InstanceView } from "@codeforge/contracts";

export interface ModelSwitch {
  id: string;
  label: string;
  isDefault: boolean;
  on: boolean;
  /** The account's switched-off list after flipping this one. */
  toggled: string[];
}

/**
 * The switches of an account's models (decision 277), in catalog order, filtered by `filter`
 * (any part of the id or label, case ignored). `allOff` switches off all but the default.
 * Ids switched off that the catalog no longer lists are kept, so a model that comes back
 * stays off.
 */
export function modelSwitches(
  instance: Pick<InstanceView, "catalog" | "hiddenModels">,
  filter: string,
): { rows: ModelSwitch[]; on: number; total: number; allOff: string[] } {
  const models = instance.catalog?.models ?? [];
  const hidden = new Set(instance.hiddenModels);
  const query = filter.trim().toLowerCase();
  const rows = models
    .filter((m) => !query || `${m.id} ${m.label}`.toLowerCase().includes(query))
    .map((m) => {
      const on = m.isDefault || !hidden.has(m.id);
      return {
        id: m.id,
        label: m.label,
        isDefault: m.isDefault,
        on,
        toggled: on
          ? [...instance.hiddenModels, m.id]
          : instance.hiddenModels.filter((id) => id !== m.id),
      };
    });
  const listed = new Set(models.map((m) => m.id));
  const allOff = [
    ...instance.hiddenModels.filter((id) => !listed.has(id)),
    ...models.filter((m) => !m.isDefault).map((m) => m.id),
  ];
  return {
    rows,
    on: models.filter((m) => m.isDefault || !hidden.has(m.id)).length,
    total: models.length,
    allOff,
  };
}
