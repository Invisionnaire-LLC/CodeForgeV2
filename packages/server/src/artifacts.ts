import { type ArtifactId, ArtifactPayload, type ArtifactView } from "@codeforge/contracts";

/** A thread item that is a version of an artifact, as the database keeps it. */
export interface ArtifactItem {
  payload: string;
  at: number;
  rolledBack: boolean;
}

function payloadOf(item: ArtifactItem): ArtifactPayload | null {
  try {
    const parsed = ArtifactPayload.safeParse(JSON.parse(item.payload));
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
}

/**
 * The thread's artifacts in the order they were first made, each named as its latest version is
 * (decision 360). Versions from turns that were rolled back are left out, and an artifact made in
 * one is gone with it.
 */
export function artifactsOf(items: readonly ArtifactItem[]): ArtifactView[] {
  const byId = new Map<ArtifactId, ArtifactView>();
  for (const item of items) {
    const payload = item.rolledBack ? null : payloadOf(item);
    if (!payload) continue;
    const { artifact: id, title, format, version, page } = payload;
    const view = byId.get(id) ?? { id, title, format, versions: [] };
    byId.set(id, { ...view, title, format });
    view.versions.push({ version, page, at: item.at });
  }
  return [...byId.values()];
}

/** One past every version ever made, rolled back ones too, so a number never means two things. */
export function nextVersion(items: readonly ArtifactItem[], id: ArtifactId): number {
  const made = items.map(payloadOf).filter((p) => p?.artifact === id);
  return Math.max(0, ...made.map((p) => p?.version ?? 0)) + 1;
}
