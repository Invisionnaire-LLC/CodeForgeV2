import type { CatalogModel, ModelCatalog } from "./entities.ts";

/** The ordinary speed, which every model with a choice of speeds has (decision 331). */
export const STANDARD_SPEED = "standard";

/** The model a selection runs on: the one it names, or the account's default. */
export function selectedModel(
  catalog: Pick<ModelCatalog, "models"> | null | undefined,
  model: string | null,
): CatalogModel | undefined {
  return catalog?.models.find((m) => (model === null ? m.isDefault : m.id === model));
}

/** Whether a model can be set to a speed. Standard is a choice only where there is another. */
export function offersSpeed(model: Pick<CatalogModel, "speeds"> | undefined, speed: string) {
  const speeds = model?.speeds ?? [];
  return speeds.length > 0 && (speed === STANDARD_SPEED || speeds.some((s) => s.id === speed));
}
