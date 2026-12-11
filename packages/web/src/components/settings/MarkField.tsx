import { uploadAccountIcon } from "@codeforge/client-runtime";
import {
  ACCOUNT_ICONS,
  type AccountIconName,
  AccountMark,
  type InstanceView,
} from "@codeforge/contracts";
import { lazy, Suspense, useState } from "react";
import { Button } from "~/components/ui/button.tsx";
import { FieldError, FieldLabel } from "~/components/ui/field.tsx";
import { Input } from "~/components/ui/input.tsx";
import { tabTriggerVariants } from "~/components/ui/tabs.tsx";
import { cn } from "~/lib/utils.ts";
import { desktop, deviceToken } from "../../client.tsx";
import { errorText, t } from "../../i18n/t.ts";
import { AccountIcon } from "../AccountIcon.tsx";
import { accountLetters } from "../accountMark.ts";
import { kindLabel } from "./kinds.ts";
import { InfoTip } from "./settingRow.tsx";

const Glyph = lazy(() => import("../iconSets.tsx").then((m) => ({ default: m.AccountIconGlyph })));

type Kind = AccountMark["kind"];
const KINDS: readonly Kind[] = ["letters", "emoji", "icon", "image"];
/** A mark being edited: a valid one, none (letters from the name), or text that is not one. */
export type MarkDraft = AccountMark | null | "invalid";

/** A square crop of the picture, 64 × 64, as PNG: small enough to keep and to send. */
async function shrink(file: File): Promise<Blob> {
  const bitmap = await createImageBitmap(file);
  const canvas = document.createElement("canvas");
  canvas.width = 64;
  canvas.height = 64;
  const side = Math.min(bitmap.width, bitmap.height);
  canvas
    .getContext("2d")
    ?.drawImage(
      bitmap,
      (bitmap.width - side) / 2,
      (bitmap.height - side) / 2,
      side,
      side,
      0,
      0,
      64,
      64,
    );
  return await new Promise((resolve, reject) =>
    canvas.toBlob((blob) => (blob ? resolve(blob) : reject(new Error("no image"))), "image/png"),
  );
}

/**
 * What sits on the corner of the account's logo (decision 251): letters (empty uses the name's),
 * an emoji, an icon from the set, or an image, which is stored on the server when picked.
 */
export function MarkField(props: {
  account: Pick<
    InstanceView,
    "id" | "kind" | "label" | "enabled" | "accentColor" | "mark" | "logo"
  >;
  value: MarkDraft;
  onChange(next: MarkDraft): void;
}) {
  const { account, value } = props;
  const current = value === "invalid" ? null : value;
  const [kind, setKind] = useState<Kind>(current?.kind ?? "letters");
  const [text, setText] = useState(
    current?.kind === "letters" || current?.kind === "emoji" ? current.text : "",
  );
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const auto = accountLetters(account.label, kindLabel(account.kind));

  const typed = (k: Kind, next: string) => {
    setText(next);
    const trimmed = next.trim();
    if (!trimmed) return props.onChange(null);
    const parsed = AccountMark.safeParse(
      k === "letters" ? { kind: k, text: trimmed.toUpperCase() } : { kind: k, text: trimmed },
    );
    props.onChange(parsed.success ? parsed.data : "invalid");
  };
  const pickImage = async (file: File | undefined) => {
    if (!file) return;
    setBusy(true);
    setProblem(null);
    try {
      const token = desktop ? await desktop.getToken() : deviceToken.get();
      const saved = await uploadAccountIcon(window.location.origin, token, await shrink(file));
      if (saved.ok) props.onChange({ kind: "image", file: saved.file });
      else setProblem(errorText(saved.code));
    } catch {
      setProblem(t("accounts.markImageFailed"));
    }
    setBusy(false);
  };

  return (
    <FieldLabel as="div">
      <span className="flex items-center font-medium">
        {t("accounts.mark")}
        <InfoTip text={t(`accounts.markHint.${kind}`, { letters: auto })} />
      </span>
      <span className="mt-1.5 flex items-center gap-2.5">
        <AccountIcon account={account} mark={current} size={24} always />
        {/* biome-ignore lint/a11y/useSemanticElements: a row of toggle buttons, not a fieldset */}
        <span
          className="flex gap-0.5 overflow-x-auto [scrollbar-width:none]"
          role="group"
          aria-label={t("accounts.mark")}
        >
          {KINDS.map((k) => (
            <button
              key={k}
              type="button"
              className={tabTriggerVariants({ active: k === kind })}
              aria-pressed={k === kind}
              onClick={() => {
                setKind(k);
                setText("");
                setProblem(null);
                props.onChange(null);
              }}
            >
              {t(`accounts.mark.${k}`)}
            </button>
          ))}
        </span>
      </span>
      {(kind === "letters" || kind === "emoji") && (
        <Input
          aria-label={t(`accounts.mark.${kind}`)}
          value={text}
          maxLength={kind === "letters" ? 2 : 16}
          placeholder={kind === "letters" ? auto : "💼"}
          onChange={(e) => typed(kind, e.target.value)}
        />
      )}
      {kind === "icon" && (
        // biome-ignore lint/a11y/useSemanticElements: a grid of toggle buttons, not a form's fieldset
        <span
          role="group"
          aria-label={t("accounts.mark.icon")}
          style={{ display: "flex", flexWrap: "wrap", gap: 4 }}
        >
          {ACCOUNT_ICONS.map((name: AccountIconName) => {
            const chosen = current?.kind === "icon" && current.name === name;
            return (
              <Button
                key={name}
                type="button"
                aria-pressed={chosen}
                aria-label={t(`accountIcon.${name}`)}
                title={t(`accountIcon.${name}`)}
                variant="ghost"
                size="icon"
                className={cn(chosen && "bg-secondary text-foreground")}
                onClick={() => props.onChange({ kind: "icon", name })}
              >
                <Suspense fallback={null}>
                  <Glyph name={name} size={16} />
                </Suspense>
              </Button>
            );
          })}
        </span>
      )}
      {kind === "image" && (
        <Input
          type="file"
          aria-label={t("accounts.mark.image")}
          accept="image/png,image/jpeg,image/webp,image/gif"
          disabled={busy}
          onChange={(e) => void pickImage(e.target.files?.[0])}
        />
      )}
      {(value === "invalid" || problem) && (
        <FieldError as="span">{problem ?? t("accounts.markInvalid")}</FieldError>
      )}
    </FieldLabel>
  );
}
