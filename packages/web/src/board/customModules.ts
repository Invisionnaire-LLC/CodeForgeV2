import {
  type CustomModuleView,
  coreSpecOf,
  customIdOf,
  type ModuleSpec,
  type SpecOf,
  specsWith,
} from "@codeforge/contracts";

/**
 * The one place the web board learns of custom modules (decision 319): the server's list, set by
 * `useBoard` as the shell state changes. Board edits are pure functions that read sizes from here.
 */
let list: readonly CustomModuleView[] = [];
let lookup: SpecOf = coreSpecOf;

export function setCustomModules(next: readonly CustomModuleView[]): void {
  if (next === list) return;
  list = next;
  lookup = specsWith(next);
}

/** A kind's sizes, core or custom; null for one this client does not know. */
export function specOf(kind: string): ModuleSpec | null {
  return lookup(kind);
}

export function customModuleOf(kind: string): CustomModuleView | null {
  const id = customIdOf(kind);
  return id ? (list.find((m) => m.id === id) ?? null) : null;
}

export function customModules(): readonly CustomModuleView[] {
  return list;
}
