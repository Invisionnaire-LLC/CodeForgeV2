import type { CatalogModel, ModelCatalog } from "@codeforge/contracts";

/**
 * The bundled model manifest (05, model catalog): what the app knows offline. A provider's own
 * list replaces it once read (Codex `model/list`, Claude's start-up list; decision 342). Bump `updatedAt` on every
 * edit; a newer remote copy may override the bundle only when its `updatedAt` is greater.
 */
const EFFORTS = ["low", "medium", "high", "xhigh", "max"];

const CATALOG_MANIFEST = {
  updatedAt: Date.UTC(2026, 11, 7),
  kinds: {
    // Claude Code accepts these aliases and resolves them to the current model of each family.
    claude: [
      // Effort applies live; the CLI lowers a level the model does not take (max runs as high).
      { id: "opus", label: "Opus", isDefault: false, efforts: EFFORTS, defaultEffort: null },
      { id: "sonnet", label: "Sonnet", isDefault: false, efforts: EFFORTS, defaultEffort: null },
      { id: "haiku", label: "Haiku", isDefault: false, efforts: [], defaultEffort: null },
    ],
    // Read from the installed CLI instead; nothing bundled.
    codex: [],
  } satisfies Record<string, CatalogModel[]>,
};

export function bundledCatalog(kind: keyof typeof CATALOG_MANIFEST.kinds): ModelCatalog {
  return {
    models: CATALOG_MANIFEST.kinds[kind],
    agentModes: [],
    defaultAgentMode: null,
    source: "bundled",
    updatedAt: CATALOG_MANIFEST.updatedAt,
  };
}
