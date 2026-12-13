import type { CustomModuleView, ModulePower } from "@codeforge/contracts";
import { customKind, hasPower } from "@codeforge/contracts";
import { useId, useState } from "react";
import { create } from "zustand";
import { Button } from "~/components/ui/button.tsx";
import { Dialog, DialogTitle } from "~/components/ui/dialog.tsx";
import { FieldError } from "~/components/ui/field.tsx";
import { Input } from "~/components/ui/input.tsx";
import { Switch } from "~/components/ui/switch.tsx";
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
      {module.powers.length > 0 && (
        <div className="flex flex-wrap gap-x-4 gap-y-1 pl-6">
          {module.powers.map((power) => (
            <PowerSwitch
              key={power}
              module={module}
              power={power}
              disabled={!canDelete}
              onProblem={setProblem}
            />
          ))}
        </div>
      )}
      {problem && <FieldError role="alert">{problem}</FieldError>}
    </li>
  );
}

const POWER_LABELS = {
  feed: "module.power.feed",
  act: "module.power.act",
  write: "module.power.write",
  run: "module.power.run",
  network: "module.power.network",
} as const satisfies Record<ModulePower, string>;

/** One of the powers the agent gave the module; switching it off is the user's (decision 323). */
function PowerSwitch(props: {
  module: CustomModuleView;
  power: ModulePower;
  disabled: boolean;
  onProblem(problem: string | null): void;
}) {
  const { module, power } = props;
  const client = useClient();
  const on = hasPower(module, power);
  const id = useId();
  const toggle = () =>
    void client
      .command("module.setPower", { moduleId: module.id, power, on: !on })
      .then((result) => {
        props.onProblem(result.status === "rejected" ? errorText(result.error.code) : null);
      });
  return (
    <span className="flex items-center gap-1.5 text-[12px] text-muted-foreground">
      <Switch id={id} checked={on} disabled={props.disabled} onChange={toggle} />
      <label htmlFor={id}>{t(POWER_LABELS[power])}</label>
    </span>
  );
}
