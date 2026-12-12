import { type InstanceView, localMcpKey } from "@codeforge/contracts";
import { useState } from "react";
import { Badge } from "~/components/ui/badge.tsx";
import { FieldError, FieldToggle } from "~/components/ui/field.tsx";
import { ItemGroup } from "~/components/ui/item.tsx";
import { useCan, useClient, useShell } from "../../client.tsx";
import { errorText, t } from "../../i18n/t.ts";
import { type LocalMcpRow, localMcpRows } from "./localMcp.ts";

const TONE = {
  connected: "success",
  "needs-auth": "warning",
  failed: "warning",
  pending: "default",
  off: "default",
} as const;

/**
 * The MCP servers set up on this computer for Claude Code and the Claude desktop app, each with
 * its own switch (decision 280). They are off until turned on here; CodeForge never edits them.
 */
export function AccountLocalMcp(props: { instance: InstanceView }) {
  const { instance } = props;
  const client = useClient();
  const admin = useCan("admin");
  const [error, setError] = useState<string | null>(null);
  const rows = localMcpRows(instance);
  const projects = useShell((s) => s.projects);
  const set = async (row: LocalMcpRow, on: boolean) => {
    setError(null);
    const result = await client.command("instance.setLocalMcp", {
      instanceId: instance.id,
      name: row.name,
      ...(row.projectId ? { projectId: row.projectId } : {}),
      ...(row.approval ? { approval: row.approval } : {}),
      on,
    });
    if (result.status === "rejected") setError(errorText(result.error.code));
  };

  return (
    <section className="mx-0 my-3 rounded-sm border border-border px-3.5 py-3">
      <h3 className="mt-0 mr-0 mb-2.5 ml-0 text-[14px]">{t("localMcp.title")}</h3>
      {rows.length === 0 ? (
        <p className="text-[12px] text-muted-foreground">{t("localMcp.empty")}</p>
      ) : (
        <>
          <p className="text-[12px] text-muted-foreground">{t("localMcp.hint")}</p>
          <ItemGroup>
            {rows.map((row) => (
              <li key={localMcpKey(row)} className="flex items-center gap-2.5">
                <FieldToggle className="mr-auto">
                  <input
                    type="checkbox"
                    checked={row.on}
                    disabled={!admin}
                    aria-label={t("localMcp.switch", { server: row.label })}
                    onChange={(e) => void set(row, e.target.checked)}
                  />
                  <span>{row.label}</span>
                </FieldToggle>
                <span className="text-[12px] text-muted-foreground">
                  {[
                    row.plugin
                      ? t("localMcp.plugin", { plugin: row.plugin })
                      : row.source === "plugin"
                        ? null
                        : t(`localMcp.source.${row.source}`),
                    t(`localMcp.transport.${row.transport}`),
                    // Only this project's threads use it (decision 311).
                    row.projectId ? (projects[row.projectId]?.name ?? null) : null,
                  ]
                    .filter(Boolean)
                    .join(" · ")}
                </span>
                <Badge variant={TONE[row.state]}>{t(`connectors.state.${row.state}`)}</Badge>
              </li>
            ))}
          </ItemGroup>
        </>
      )}
      {error && <FieldError>{error}</FieldError>}
    </section>
  );
}
