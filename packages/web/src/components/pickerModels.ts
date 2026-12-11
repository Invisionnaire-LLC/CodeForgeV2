import type { InstanceView } from "@codeforge/contracts";

type Model = NonNullable<InstanceView["catalog"]>["models"][number];

/**
 * The models a picker offers for an account: its catalog without the ones switched off on the
 * Accounts page (decision 295). The model already chosen stays, so a choice never vanishes.
 */
export function pickerModels(
  instance: Pick<InstanceView, "catalog" | "hiddenModels"> | undefined,
  chosen: string | null | undefined,
): Model[] {
  const hidden = new Set(instance?.hiddenModels ?? []);
  return (instance?.catalog?.models ?? []).filter((m) => m.id === chosen || !hidden.has(m.id));
}
