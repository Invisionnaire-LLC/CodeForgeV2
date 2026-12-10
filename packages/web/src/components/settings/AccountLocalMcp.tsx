import type { InstanceView } from "@codeforge/contracts";
import { useState } from "react";
import { useCan, useClient } from "../../client.tsx";
import { errorText, t } from "../../i18n/t.ts";
import { localMcpRows } from "./localMcp.ts";

const TONE = {
  connected: "account-ok",
  "needs-auth": "account-warn",
  failed: "account-warn",
  pending: "",
  off: "",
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
  const set = async (name: string, on: boolean) => {
    setError(null);
    const result = await client.command("instance.setLocalMcp", {
      instanceId: instance.id,
      name,
      on,
    });
    if (result.status === "rejected") setError(errorText(result.error.code));
  };

  return (
    <section className="card-section">
      <h3 className="section-title">{t("localMcp.title")}</h3>
      {rows.length === 0 ? (
        <p className="small muted">{t("localMcp.empty")}</p>
      ) : (
        <>
          <p className="small muted">{t("localMcp.hint")}</p>
          <ul className="account-list">
            {rows.map((row) => (
              <li key={row.name} className="account-title">
                <label className="setting-toggle account-all">
                  <input
                    type="checkbox"
                    checked={row.on}
                    disabled={!admin}
                    aria-label={t("localMcp.switch", { server: row.name })}
                    onChange={(e) => void set(row.name, e.target.checked)}
                  />
                  <span>{row.name}</span>
                </label>
                <span className="small muted">
                  {t(`localMcp.source.${row.source}`)} · {t(`localMcp.transport.${row.transport}`)}
                </span>
                <span className={`chip account-status ${TONE[row.state]}`}>
                  {t(`connectors.state.${row.state}`)}
                </span>
              </li>
            ))}
          </ul>
        </>
      )}
      {error && <p className="field-error small">{error}</p>}
    </section>
  );
}
