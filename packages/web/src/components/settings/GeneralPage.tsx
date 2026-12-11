import { ServiceCallError } from "@codeforge/client-runtime";
import type { EnvironmentSettings } from "@codeforge/contracts";
import { useEffect, useState } from "react";
import { FieldError, FieldToggle } from "~/components/ui/field.tsx";
import { Item, ItemGroup, ItemTitle } from "~/components/ui/item.tsx";
import { PageHeader, PageTitle } from "~/components/ui/page-header.tsx";
import { useCan, useClient, useConnection } from "../../client.tsx";
import { errorText, t } from "../../i18n/t.ts";

/** Server-wide switches the user may change from here (14, settings keys). */
const TOGGLES = [
  {
    key: "titleGeneration",
    label: "settings.titleGeneration",
    hint: "settings.titleGenerationHint",
  },
  {
    key: "commitMessageGeneration",
    label: "settings.commitMessageGeneration",
    hint: "settings.commitMessageGenerationHint",
  },
] as const;

export function GeneralPage() {
  const client = useClient();
  const admin = useCan("admin");
  const live = useConnection((s) => s.status === "live");
  const [settings, setSettings] = useState<EnvironmentSettings | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    if (!live) return;
    client.call("settings.get", {}).then(
      (r) => setSettings(r as EnvironmentSettings),
      (e: unknown) => setError(errorText(e instanceof ServiceCallError ? e.code : "internal")),
    );
  }, [client, live]);
  const change = async (key: (typeof TOGGLES)[number]["key"], value: boolean) => {
    setError(null);
    try {
      setSettings(
        (await client.call("settings.set", { values: { [key]: value } })) as EnvironmentSettings,
      );
    } catch (e) {
      setError(errorText(e instanceof ServiceCallError ? e.code : "internal"));
    }
  };
  return (
    <div className="flex flex-col w-full min-h-0">
      <PageHeader>
        <PageTitle>{t("settings.general")}</PageTitle>
      </PageHeader>
      <div className="overflow-auto py-4 px-5 max-w-225">
        {error && <FieldError>{error}</FieldError>}
        {settings && (
          <ItemGroup>
            {TOGGLES.map((toggle) => (
              <Item key={toggle.key}>
                <FieldToggle>
                  <input
                    type="checkbox"
                    checked={settings[toggle.key]}
                    disabled={!admin}
                    onChange={(e) => void change(toggle.key, e.target.checked)}
                  />
                  <span>
                    <ItemTitle as="span">{t(toggle.label)}</ItemTitle>
                    <span className="text-[12px] text-muted-foreground block mt-0.5">
                      {t(toggle.hint)}
                    </span>
                  </span>
                </FieldToggle>
              </Item>
            ))}
          </ItemGroup>
        )}
      </div>
    </div>
  );
}
