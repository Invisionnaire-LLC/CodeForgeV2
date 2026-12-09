interface Account {
  id: string;
  kind: string;
  enabled: boolean;
  available: boolean;
}

/**
 * The account a new thread starts on when none is picked for it, in the order the server resolves
 * it (`core/src/decide/newThread.ts`): the project's default, the server's, the open thread's,
 * then the server's own choice of Claude, Codex or any. Only an account that is on and available
 * counts. The sidebar's account menu checks it (decision 249).
 */
export function defaultAccount(input: {
  project: string | null | undefined;
  server: string | null | undefined;
  open: string | null | undefined;
  instances: readonly Account[];
}): string | null {
  const usable = input.instances.filter((i) => i.enabled && i.available);
  const has = (id: string | null | undefined) =>
    id && usable.some((i) => i.id === id) ? id : null;
  return (
    has(input.project) ??
    has(input.server) ??
    has(input.open) ??
    (usable.find((i) => i.kind === "claude") ?? usable.find((i) => i.kind === "codex") ?? usable[0])
      ?.id ??
    null
  );
}
