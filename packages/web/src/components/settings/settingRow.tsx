import type { RuntimeMode, StartIn } from "@codeforge/contracts";
import { FolderGit2, FolderOpen, PencilLine, ShieldCheck, Zap } from "lucide-react";
import type { ReactNode } from "react";
import { Item, ItemTitle } from "~/components/ui/item.tsx";

// Shared by the Threads page, which loads on demand, and Project settings, which does not.

export const MODE_OPTIONS = [
  { value: "supervised", label: "mode.supervised", Icon: ShieldCheck },
  { value: "auto-edit", label: "mode.auto-edit", Icon: PencilLine },
  { value: "full-access", label: "mode.full-access", Icon: Zap },
] as const satisfies readonly { value: RuntimeMode; label: string; Icon: unknown }[];

export const START_OPTIONS = [
  { value: "project", label: "threads.startIn.project", Icon: FolderOpen },
  { value: "worktree", label: "threads.startIn.worktree", Icon: FolderGit2 },
] as const satisfies readonly { value: StartIn; label: string; Icon: unknown }[];

/** A setting's name and what it does, beside its control. */
export function SettingRow(props: { title: string; hint: string; children: ReactNode }) {
  return (
    <Item>
      <span>
        <ItemTitle as="span">{props.title}</ItemTitle>
        <span className="text-[12px] text-muted-foreground block mt-0.5">{props.hint}</span>
      </span>
      {props.children}
    </Item>
  );
}
