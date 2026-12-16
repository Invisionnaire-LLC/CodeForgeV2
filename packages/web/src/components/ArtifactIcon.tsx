import type { ArtifactFormat } from "@codeforge/contracts";
import { FileText, PanelsTopLeft, Table } from "lucide-react";
import { t } from "../i18n/t.ts";

const ICONS = { html: PanelsTopLeft, markdown: FileText, csv: Table } as const;

export function ArtifactIcon(props: { format: ArtifactFormat; size: number }) {
  const Icon = ICONS[props.format];
  return <Icon size={props.size} className="flex-none text-primary" aria-hidden="true" />;
}

export function formatName(format: ArtifactFormat): string {
  if (format === "markdown") return t("artifact.document");
  return format === "csv" ? t("artifact.sheet") : t("artifact.page");
}
