import { z } from "zod/mini";
import { CustomModuleId, ThreadId } from "./ids.ts";

/**
 * A board module an agent made in the app: an HTML page shown in a tile, with a name, an icon, a
 * size and the things it may read (decision 319). On the board its kind is `custom:<id>`.
 */
export const MODULE_ICONS = [
  "box",
  "chart",
  "list",
  "notes",
  "timer",
  "calendar",
  "pull-request",
  "gauge",
  "star",
  "zap",
  "globe",
  "table",
] as const;
export const ModuleIconName = z.enum(MODULE_ICONS);
export type ModuleIconName = z.infer<typeof ModuleIconName>;

/** What a module's page may ask the app for. */
export const MODULE_READS = ["thread", "changes", "files", "file", "pullRequest", "usage"] as const;
export const ModuleRead = z.enum(MODULE_READS);
export type ModuleRead = z.infer<typeof ModuleRead>;

export const MAX_MODULES = 50;
export const MODULE_NAME_LIMIT = 60;
export const MODULE_DEFAULT_SIZE = { w: 3, h: 6 } as const;
export const MODULE_DEFAULT_MIN = { w: 2, h: 2 } as const;
/** A module's own key–value data, keys and values together, in bytes. */
export const MODULE_DATA_LIMIT = 256 * 1024;

const Cells = z.int().check(z.gte(1), z.lte(12));
const ModuleSize = z.object({ w: Cells, h: Cells });

export const CustomModuleView = z.object({
  id: CustomModuleId,
  name: z.string().check(z.trim(), z.minLength(1), z.maxLength(MODULE_NAME_LIMIT)),
  icon: ModuleIconName,
  size: ModuleSize,
  min: ModuleSize,
  /** The page's sha256 in the page store. */
  page: z.string().check(z.regex(/^[0-9a-f]{64}$/)),
  reads: z.array(ModuleRead).check(
    z.maxLength(MODULE_READS.length),
    z.refine((reads) => new Set(reads).size === reads.length, "reads are listed twice"),
  ),
  /** The thread whose agent made it, while that thread is kept. */
  threadId: z.nullable(ThreadId),
  createdAt: z.number(),
  updatedAt: z.number(),
});
export type CustomModuleView = z.infer<typeof CustomModuleView>;

export type CustomKind = `custom:${string}`;

export function customKind(id: CustomModuleId): CustomKind {
  return `custom:${id}`;
}

/** The module id a board kind names, or null when it is not a custom module's kind. */
export function customIdOf(kind: string): CustomModuleId | null {
  if (!kind.startsWith("custom:")) return null;
  const parsed = CustomModuleId.safeParse(kind.slice("custom:".length));
  return parsed.success ? parsed.data : null;
}
