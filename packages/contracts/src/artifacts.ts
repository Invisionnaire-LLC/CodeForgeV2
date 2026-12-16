import { z } from "zod/mini";
import { ArtifactId, ThreadId } from "./ids.ts";

/**
 * What an artifact's text is (decision 360): a whole web page, a Markdown document, or a
 * spreadsheet as CSV whose cells may hold formulas.
 */
export const ArtifactFormat = z.enum(["html", "markdown", "csv"]);
export type ArtifactFormat = z.infer<typeof ArtifactFormat>;

/**
 * What a thread's `page` item says when it is a version of an artifact. Every version is an item
 * of its own, so the thread's items are the whole record; a page without an id is one that
 * `show_page` drew in the thread (decision 238).
 */
export const ArtifactPayload = z.object({
  artifact: ArtifactId,
  version: z.int().check(z.gte(1)),
  format: ArtifactFormat,
  title: z.string(),
  /** The stored content's hash. */
  page: z.string().check(z.regex(/^[0-9a-f]{64}$/)),
});
export type ArtifactPayload = z.infer<typeof ArtifactPayload>;

/** One artifact of a thread, with the versions still standing, oldest first. */
export interface ArtifactView {
  id: ArtifactId;
  title: string;
  format: ArtifactFormat;
  versions: { version: number; page: string; at: number }[];
}

export const ArtifactListParams = z.object({ threadId: ThreadId });
export interface ArtifactList {
  artifacts: ArtifactView[];
}

export const ArtifactReadParams = z.object({
  threadId: ThreadId,
  artifact: ArtifactId,
  version: z.int().check(z.gte(1)),
});
export interface ArtifactText {
  text: string;
}
