import type {
  CatalogModel,
  InstanceView,
  ModelCatalog,
  ModelSelection,
  ModelSpeed,
} from "./entities.ts";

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

/** Every speed above standard some model of the account has, each once. */
export function accountSpeeds(catalog: Pick<ModelCatalog, "models"> | null | undefined) {
  const speeds = new Map<string, ModelSpeed>();
  for (const model of catalog?.models ?? []) {
    for (const speed of model.speeds ?? []) if (!speeds.has(speed.id)) speeds.set(speed.id, speed);
  }
  return [...speeds.values()];
}

/**
 * The speed to ask the provider for (decision 332): the thread's own, else the account's, each
 * only where the model offers it. Null leaves it to the CLI's own setting.
 */
export function speedFor(
  selection: Pick<ModelSelection, "model" | "speed">,
  account: Pick<InstanceView, "catalog" | "speed"> | null | undefined,
): string | null {
  const model = selectedModel(account?.catalog, selection.model);
  for (const speed of [selection.speed, account?.speed]) {
    if (speed && offersSpeed(model, speed)) return speed;
  }
  return null;
}
