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

/** What a module's page may ask the app for. `image` and `limits` came with decision 323. */
export const MODULE_READS = [
  "thread",
  "changes",
  "files",
  "file",
  "pullRequest",
  "usage",
  "image",
  "limits",
] as const;
export const ModuleRead = z.enum(MODULE_READS);
export type ModuleRead = z.infer<typeof ModuleRead>;

/**
 * What a module may do beyond reading (decision 323): follow the agent live (`feed`), act in the
 * thread (`act`), write files in its folder (`write`), run commands there (`run`) and reach the
 * network (`network`). The user can switch each off per module.
 */
export const MODULE_POWERS = ["feed", "act", "write", "run", "network"] as const;
export const ModulePower = z.enum(MODULE_POWERS);
export type ModulePower = z.infer<typeof ModulePower>;

const unique = <T>(list: readonly T[]) => new Set(list).size === list.length;
const Powers = z
  .array(ModulePower)
  .check(z.maxLength(MODULE_POWERS.length), z.refine(unique, "powers are listed twice"));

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
  reads: z
    .array(ModuleRead)
    .check(z.maxLength(MODULE_READS.length), z.refine(unique, "reads are listed twice")),
  /** What the agent asked the module to be able to do (decision 323). */
  powers: z._default(Powers, []),
  /** The powers the user switched off; the agent saving again does not change them. */
  off: z._default(Powers, []),
  /** The thread whose agent made it, while that thread is kept. */
  threadId: z.nullable(ThreadId),
  createdAt: z.number(),
  updatedAt: z.number(),
});
export type CustomModuleView = z.infer<typeof CustomModuleView>;

/**
 * Powers that act on the user's machine or in the thread: an agent asking for one does not turn
 * it on, the user does, in Your modules (decision 323). Otherwise an agent, perhaps misled by
 * something it read, could make a module that runs or approves what its thread's mode asks first.
 */
export const USER_GRANTED_POWERS: readonly ModulePower[] = ["act", "write", "run"];

/**
 * The powers that are off once the agent saves the module: what the user switched off stays off,
 * and a power that needs the user's grant starts off when it is new to the module or the page is
 * new, since the user granted it to the code they had, not to what the agent puts in its place.
 */
export function offAfterSave(
  saved: Pick<CustomModuleView, "powers" | "off" | "page"> | null,
  next: Pick<CustomModuleView, "powers" | "page">,
): ModulePower[] {
  const granted = (p: ModulePower) => saved?.page === next.page && saved.powers.includes(p);
  return next.powers.filter(
    (p) => saved?.off.includes(p) || (USER_GRANTED_POWERS.includes(p) && !granted(p)),
  );
}

/** Whether the module may use a power now: asked for, and not switched off. */
export function hasPower(module: Pick<CustomModuleView, "powers" | "off">, power: ModulePower) {
  return module.powers.includes(power) && !module.off.includes(power);
}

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
