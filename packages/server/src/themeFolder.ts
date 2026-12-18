import { type FSWatcher, watch } from "node:fs";
import { mkdir, readdir, readFile, rm, stat, writeFile } from "node:fs/promises";
import path from "node:path";
import type { ThemeView } from "@codeforge/contracts";
import type { Engine } from "@codeforge/core";
import type { IdGenerator, Logger } from "@codeforge/shared";
import { readThemeFile, THEME_FILE_LIMIT } from "./themeFile.ts";
import type { ThemeFonts, ThemeImages } from "./themeFonts.ts";
import { THEME_FOLDER_README } from "./themeGuide.ts";

const PROBLEM = ".problem.txt";

export interface ThemeFolderDeps {
  /** `<data folder>/themes`. */
  dir: string;
  engine: Pick<Engine, "submit">;
  ids: IdGenerator;
  themes(): readonly ThemeView[];
  /** Where the fonts themes carry are kept (decision 371). */
  fonts: ThemeFonts;
  /** Where the images themes carry are kept (decision 375). */
  images?: ThemeImages;
  logger: Logger;
  /** How long to wait for writes to settle before reading; tests make it short. */
  settleMs?: number;
}

/**
 * The themes folder (decision 369): any app or agent that can write a file installs a theme by
 * putting it here. Each `.json` file is read when the server starts and whenever the folder
 * changes; one that differs from the installed theme of its id is installed. A file that cannot
 * be read gets a `<file>.problem.txt` beside it saying why.
 */
export function createThemeFolder(deps: ThemeFolderDeps) {
  let watcher: FSWatcher | null = null;
  let timer: ReturnType<typeof setTimeout> | null = null;
  let running: Promise<void> = Promise.resolve();

  const readOne = async (name: string) => {
    const file = path.join(deps.dir, name);
    const note = `${file}${PROBLEM}`;
    const info = await stat(file).catch(() => null);
    if (!info?.isFile()) return;
    const parsed =
      info.size > THEME_FILE_LIMIT
        ? ({ ok: false, problem: "The file is over 40 MB." } as const)
        : await readThemeFile(await readFile(file, "utf8"), {
            store: deps.fonts,
            ...(deps.images ? { images: deps.images } : {}),
            folder: deps.dir,
          });
    if (!parsed.ok) {
      await writeFile(note, `${parsed.problem}\nSee README.md in this folder for the format.\n`);
      return;
    }
    await rm(note, { force: true });
    const installed = deps.themes().find((t) => t.id === parsed.theme.id);
    if (installed && JSON.stringify(installed) === JSON.stringify(parsed.theme)) return;
    const result = deps.engine.submit(deps.ids.next("command"), {
      type: "theme.install",
      payload: { theme: parsed.theme },
    });
    if (result.status === "rejected") {
      await writeFile(note, `${result.error.message}\n`);
      return;
    }
    deps.logger.info("theme installed from the themes folder", { file: name });
  };

  const scan = async () => {
    const names = await readdir(deps.dir).catch(() => [] as string[]);
    for (const name of names.filter((n) => n.toLowerCase().endsWith(".json")).sort()) {
      await readOne(name).catch((error: unknown) => {
        deps.logger.warn("theme file not read", { file: name, error });
      });
    }
  };

  /** One scan at a time; a change during a scan is read by the next one. */
  const rescan = () => {
    running = running.then(scan);
    return running;
  };

  return {
    dir: deps.dir,
    async start() {
      await mkdir(deps.dir, { recursive: true });
      await writeFile(path.join(deps.dir, "README.md"), THEME_FOLDER_README);
      await rescan();
      try {
        watcher = watch(deps.dir, (_event, name) => {
          if (name && !String(name).toLowerCase().endsWith(".json")) return;
          if (timer) clearTimeout(timer);
          timer = setTimeout(() => void rescan(), deps.settleMs ?? 250);
        });
        watcher.on("error", (error) => deps.logger.warn("themes folder not watched", { error }));
      } catch (error) {
        deps.logger.warn("themes folder not watched", { error });
      }
    },
    rescan,
    async close() {
      watcher?.close();
      if (timer) clearTimeout(timer);
      await running;
    },
  };
}
