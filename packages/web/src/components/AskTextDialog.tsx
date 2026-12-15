import { useEffect, useRef, useState } from "react";
import { Button } from "~/components/ui/button.tsx";
import { Dialog, DialogTitle } from "~/components/ui/dialog.tsx";
import { FieldActions, FieldLabel } from "~/components/ui/field.tsx";
import { Input } from "~/components/ui/input.tsx";
import { t } from "../i18n/t.ts";
import type { TextQuestion } from "./askText.ts";

/** The window `askText` opens. Enter saves, Esc cancels. */
export function AskTextDialog(props: {
  question: TextQuestion;
  onAnswer(text: string | null): void;
}) {
  const { question, onAnswer } = props;
  const [text, setText] = useState(question.value);
  const input = useRef<HTMLInputElement>(null);
  // After the dialog has opened, which is when the field can take the focus.
  useEffect(() => input.current?.select(), []);
  return (
    <Dialog onClose={() => onAnswer(null)}>
      <DialogTitle>{question.title}</DialogTitle>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          onAnswer(text);
        }}
      >
        <FieldLabel>
          {question.label}
          <Input
            ref={input}
            aria-label={question.label ? undefined : question.title}
            value={text}
            onChange={(e) => setText(e.target.value)}
          />
        </FieldLabel>
        <FieldActions>
          <Button type="button" variant="quiet" onClick={() => onAnswer(null)}>
            {t("ask.cancel")}
          </Button>
          <Button type="submit" variant="primary" disabled={!text.trim()}>
            {t("threads.save")}
          </Button>
        </FieldActions>
      </form>
    </Dialog>
  );
}
