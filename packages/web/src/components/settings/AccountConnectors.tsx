import type { InstanceView } from "@codeforge/contracts";
import { useState } from "react";
import { Badge } from "~/components/ui/badge.tsx";
import { Button } from "~/components/ui/button.tsx";
import { FieldError, FieldToggle } from "~/components/ui/field.tsx";
import { ItemGroup, ItemTitle } from "~/components/ui/item.tsx";
import { cn } from "~/lib/utils.ts";
import { useCan, useClient } from "../../client.tsx";
import { useAction } from "../../commands/registry.ts";
import { errorText, t } from "../../i18n/t.ts";
import { connectorRows } from "./connectors.ts";

const TONE = {
  connected: "success",
  "needs-auth": "warning",
  failed: "warning",
  pending: "default",
  off: "default",
} as const;

/**
 * A Claude account's claude.ai connectors, each with its own switch, and one to turn all of them
 * off (decision 272). They are on unless turned off here; signing in stays on claude.ai.
 */
export function AccountConnectors(props: { instance: InstanceView }) {
  const { instance } = props;
  const client = useClient();
  const admin = useCan("admin");
  const [error, setError] = useState<string | null>(null);
  const rows = connectorRows(instance);
  const allOff = instance.connectorsOff.all;
  const set = async (payload: { all?: boolean; connector?: { name: string; off: boolean } }) => {
    setError(null);
    const result = await client.command("instance.setConnectors", {
      instanceId: instance.id,
      ...payload,
    });
    if (result.status === "rejected") setError(errorText(result.error.code));
  };
  const toggleAll = () => void set({ all: !allOff });
  useAction("account.toggleConnectors", toggleAll, { enabled: admin && rows.length > 0 });

  return (
    <section className="border border-border rounded-sm py-3 px-3.5 my-3 mx-0">
      <ItemTitle>
        <h3 className="text-[14px] mt-0 mr-0 mb-2.5 ml-0">{t("connectors.title")}</h3>
        {admin && rows.length > 0 && (
          <Button type="button" size="sm" onClick={toggleAll}>
            {allOff ? t("connectors.allOn") : t("connectors.allOff")}
          </Button>
        )}
      </ItemTitle>
      {rows.length === 0 ? (
        <p className="text-[12px] text-muted-foreground">{t("connectors.empty")}</p>
      ) : (
        <>
          <p className="text-[12px] text-muted-foreground">{t("connectors.hint")}</p>
          <ItemGroup>
            {rows.map((row) => (
              <li
                key={row.name}
                className={cn("flex items-center gap-2.5", allOff && "text-muted-foreground")}
              >
                <FieldToggle className="mr-auto">
                  <input
                    type="checkbox"
                    checked={row.on}
                    disabled={!admin || allOff}
                    aria-label={t("connectors.switch", { connector: row.label })}
                    onChange={(e) =>
                      void set({ connector: { name: row.name, off: !e.target.checked } })
                    }
                  />
                  <span>{row.label}</span>
                </FieldToggle>
                {row.state === "needs-auth" && (
                  <span className="text-[12px] text-muted-foreground">
                    {t("connectors.signIn")}
                  </span>
                )}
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
