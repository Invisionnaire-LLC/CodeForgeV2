import type { CustomModuleView } from "@codeforge/contracts";
import { customKind } from "@codeforge/contracts";
import { useState } from "react";
import { create } from "zustand";
import { Button } from "~/components/ui/button.tsx";
import { Dialog, DialogTitle } from "~/components/ui/dialog.tsx";
import { FieldError } from "~/components/ui/field.tsx";
import { Input } from "~/components/ui/input.tsx";
import { useCan, useClient, useShell } from "../client.tsx";
import { errorText, t } from "../i18n/t.ts";
import { ModuleIcon } from "./modules.tsx";

/** Whether the list of modules made in CodeForge is open, from Arrange or the palette. */
export const useYourModules = create<{ open: boolean; set(open: boolean): void }>((set) => ({
  open: false,
  set: (open) => set({ open }),
}));

/**
 * The modules agents made in CodeForge (decision 319): rename one, or delete it, which takes it
 * off the board on every device and drops what it kept. Agents make and change them.
 */
export function YourModules() {
  const open = useYourModules((s) => s.open);
  const close = useYourModules((s) => s.set);
  const modules = useShell((s) => s.modules);
  if (!open) return null;
  return (
    <Dialog onClose={() => close(false)}>
      <DialogTitle>{t("module.yoursTitle")}</DialogTitle>
      {modules.length === 0 && (
        <p className="text-[13px] text-muted-foreground">{t("module.noneYet")}</p>
      )}
      <ul className="m-0 flex list-none flex-col gap-2 p-0">
        {modules.map((module) => (
          <ModuleRow key={module.id} module={module} />
        ))}
      </ul>
      <div className="mt-4 flex justify-end">
        <Button type="button" size="sm" onClick={() => close(false)}>
          {t("module.close")}
        </Button>
      </div>
    </Dialog>
  );
}

function ModuleRow(props: { module: CustomModuleView }) {
  const { module } = props;
  const client = useClient();
  const canRename = useCan("run");
  const canDelete = useCan("admin");
  const [name, setName] = useState(module.name);
  const [problem, setProblem] = useState<string | null>(null);

  const rename = () => {
    const next = name.trim();
    if (next === "" || next === module.name) {
      setName(module.name);
      return;
    }
    void client.command("module.rename", { moduleId: module.id, name: next }).then((result) => {
      setProblem(result.status === "rejected" ? errorText(result.error.code) : null);
      if (result.status === "rejected") setName(module.name);
    });
  };
  const remove = () => {
    if (!window.confirm(t("module.deleteConfirm", { name: module.name }))) return;
    void client.command("module.remove", { moduleId: module.id }).then((result) => {
      if (result.status === "rejected") setProblem(errorText(result.error.code));
    });
  };

  return (
    <li className="flex flex-col gap-1">
      <div className="flex items-center gap-2">
        <ModuleIcon kind={customKind(module.id)} />
        {canRename ? (
          <Input
            size="sm"
            aria-label={t("module.rename")}
            value={name}
            maxLength={60}
            onChange={(e) => setName(e.target.value)}
            onBlur={rename}
            onKeyDown={(e) => {
              if (e.key === "Enter") e.currentTarget.blur();
            }}
          />
        ) : (
          <span className="flex-1 text-[13px]">{module.name}</span>
        )}
        {canDelete && (
          <Button type="button" size="sm" onClick={remove}>
            {t("module.delete")}
          </Button>
        )}
      </div>
      {problem && <FieldError role="alert">{problem}</FieldError>}
    </li>
  );
}
