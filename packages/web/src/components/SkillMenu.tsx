import type { SkillEntry, SkillsListResult } from "@codeforge/contracts";
import { Sparkles } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { useClient } from "../client.tsx";
import { t } from "../i18n/t.ts";
import { CompletionMenu } from "./CompletionMenu.tsx";
import { matchSkills } from "./slash.ts";

/**
 * The skills a `/` word offers (decision 361). They are read afresh each time the menu opens, so
 * a skill added meanwhile is there. `query` is null while no such word is open.
 */
export function useSkills(query: string | null): SkillEntry[] {
  const client = useClient();
  const [skills, setSkills] = useState<SkillEntry[]>([]);
  const open = query !== null;
  useEffect(() => {
    if (!open) return;
    let current = true;
    void client.call("skills.list", {}).then(
      (result) => current && setSkills((result as SkillsListResult).skills),
      () => current && setSkills([]),
    );
    return () => {
      current = false;
    };
  }, [client, open]);
  return useMemo(() => (query === null ? [] : matchSkills(skills, query)), [skills, query]);
}

/** The list of skills over the composer. */
export function SkillMenu(props: {
  skills: readonly SkillEntry[];
  active: number;
  onPick(index: number): void;
  onHover(index: number): void;
}) {
  return (
    <CompletionMenu
      label={t("composer.skills")}
      active={props.active}
      onPick={props.onPick}
      onHover={props.onHover}
      options={props.skills.map((skill) => ({
        key: skill.name,
        icon: <Sparkles size={14} aria-hidden="true" />,
        name: skill.name,
        detail: skill.description,
      }))}
    />
  );
}
