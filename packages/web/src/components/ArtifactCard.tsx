import type { ItemView } from "@codeforge/contracts";
import { artifactOf, useArtifacts } from "../board/artifacts.ts";
import { t } from "../i18n/t.ts";
import { ArtifactIcon, formatName } from "./ArtifactIcon.tsx";

/** One version of an artifact in the conversation: a card that opens it beside the chat. */
export function ArtifactCard(props: { item: ItemView }) {
  const open = useArtifacts((s) => s.open);
  const artifact = artifactOf(props.item);
  if (!artifact) return null;
  return (
    <button
      type="button"
      className="my-2 flex w-full cursor-pointer items-center gap-3 rounded-sm border border-border bg-card px-3 py-2.5 text-left text-foreground hover:border-primary"
      onClick={() => open(props.item.threadId, artifact)}
    >
      <ArtifactIcon format={artifact.format} size={18} />
      <span className="min-w-0 flex-1">
        <span className="block truncate text-[13.5px] font-medium">
          {artifact.title || t("page.untitled")}
        </span>
        <span className="block text-[12px] text-muted-foreground">
          {t("artifact.about", {
            kind: formatName(artifact.format),
            version: artifact.version ?? 1,
          })}
        </span>
      </span>
      <span className="text-[12.5px] text-primary">{t("artifact.open")}</span>
    </button>
  );
}
