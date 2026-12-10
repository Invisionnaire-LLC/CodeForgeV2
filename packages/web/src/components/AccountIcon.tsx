import type { AccountMark, InstanceView } from "@codeforge/contracts";
import { type CSSProperties, lazy, Suspense } from "react";
import { useShell } from "../client.tsx";
import { ProviderIcon } from "../icons/ProviderIcon.tsx";
import { accountLetters, markShown, textOn } from "./accountMark.ts";
import { kindLabel } from "./settings/kinds.ts";

const Glyph = lazy(() => import("./iconSets.tsx").then((m) => ({ default: m.AccountIconGlyph })));

type Account = Pick<
  InstanceView,
  "id" | "kind" | "label" | "enabled" | "accentColor" | "mark" | "logo"
>;

/**
 * An account's logo with its mark on the lower-right corner (decision 251): letters from its
 * name, or the emoji, icon or image chosen for it, on the account's colour. The mark shows when
 * another account shares the logo, or the account has a colour or mark of its own; `mark` shows
 * a draft, as the Edit form does. The few rules are inline: the stylesheet's budget is full.
 */
export function AccountIcon(props: {
  account: Account;
  size: number;
  mark?: AccountMark | null | undefined;
  /** Show the mark even on an account alone with its logo. */
  always?: boolean;
}) {
  const accounts = useShell((s) => s.instances);
  const { account, size } = props;
  const mark = props.mark === undefined ? account.mark : props.mark;
  const shown = props.always || markShown({ ...account, mark }, accounts);
  const chip = Math.max(10, Math.round(size * 0.72));
  const accent = account.accentColor;
  const style: CSSProperties = {
    position: "absolute",
    right: -Math.round(chip / 3),
    bottom: -Math.round(chip / 3),
    minWidth: chip,
    height: chip,
    padding: mark?.kind === "letters" || !mark ? "0 2px" : 0,
    boxSizing: "border-box",
    borderRadius: chip,
    display: "grid",
    placeItems: "center",
    overflow: "hidden",
    fontSize: Math.round(chip * (mark?.kind === "emoji" ? 0.8 : 0.66)),
    fontWeight: 700,
    lineHeight: 1,
    letterSpacing: 0,
    background: accent ?? "var(--card)",
    color: accent ? textOn(accent) : "var(--text)",
    boxShadow: "0 0 0 1px var(--card-border)",
  };
  return (
    <span
      style={{ position: "relative", display: "inline-flex", flexShrink: 0 }}
      aria-hidden="true"
    >
      <ProviderIcon kind={account.kind} logo={account.logo} size={size} />
      {shown && (
        <span style={style}>
          {mark?.kind === "image" ? (
            <img
              src={`/api/account-icons/${mark.file}`}
              alt=""
              width={chip}
              height={chip}
              style={{ objectFit: "cover", display: "block" }}
            />
          ) : mark?.kind === "icon" ? (
            <Suspense fallback={null}>
              <Glyph name={mark.name} size={chip - 4} />
            </Suspense>
          ) : mark?.kind === "emoji" || mark?.kind === "letters" ? (
            mark.text
          ) : (
            accountLetters(account.label, kindLabel(account.kind))
          )}
        </span>
      )}
    </span>
  );
}
