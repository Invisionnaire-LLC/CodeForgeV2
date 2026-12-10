import type { ComponentProps } from "react";
import { cn } from "~/lib/utils.ts";

/** The element a field part is drawn as, where the markup around it needs another. */
type As<T extends string> = { as?: T | undefined };

/**
 * A field's name, wrapping its control: a control inside sits under the name with a little
 * room, and a `.small` hint under the control.
 */
function FieldLabel({
  as = "label",
  className,
  ...props
}: ComponentProps<"label"> & As<"label" | "div" | "legend">) {
  // Typed as one element: the props are the label's, which a div or legend takes as well.
  const Tag = as as "div";
  return (
    <Tag
      data-slot="field-label"
      className={cn(
        "mb-1 block text-[12px] font-semibold [&>.small]:mt-1 [&>.small]:block [&>.small]:font-normal [&>:is([data-slot=input],[data-slot=native-select],[data-slot=textarea])]:mt-1.5",
        className,
      )}
      {...(props as ComponentProps<"div">)}
    />
  );
}

const note = "mx-0 mt-1 mb-0 text-[12px]";

/** A line of help under a field. */
function FieldDescription({
  as: Tag = "p",
  className,
  ...props
}: ComponentProps<"p"> & As<"p" | "span" | "div">) {
  return (
    <Tag
      data-slot="field-description"
      className={cn(note, "text-muted-foreground", className)}
      {...props}
    />
  );
}

/** What is wrong with a field or a form. */
function FieldError({
  as: Tag = "p",
  className,
  ...props
}: ComponentProps<"p"> & As<"p" | "span" | "div">) {
  return (
    <Tag data-slot="field-error" className={cn(note, "text-destructive", className)} {...props} />
  );
}

/**
 * Stacked fields (the account, schedule and action forms): the gap spaces them, so their labels
 * and lines keep no margin of their own.
 */
function FieldGroup({
  as = "div",
  className,
  ...props
}: ComponentProps<"form"> & As<"div" | "form">) {
  const Tag = as as "div";
  return (
    <Tag
      data-slot="field-group"
      className={cn(
        // Checkboxes that follow one another sit a little closer.
        "flex flex-col gap-3.5 [&_[data-slot=field-label]]:m-0 [&>[data-slot=field-toggle]+[data-slot=field-toggle]]:-mt-1.5 [&>p]:m-0",
        className,
      )}
      {...(props as ComponentProps<"div">)}
    />
  );
}

/** A checkbox and the words for it, as one label (shadcn's horizontal `Field`). */
function FieldToggle({ className, ...props }: ComponentProps<"label">) {
  return (
    // biome-ignore lint/a11y/noLabelWithoutControl: the checkbox it labels comes in as a child
    <label
      data-slot="field-toggle"
      className={cn("flex cursor-pointer items-start gap-2.5 [&_input]:mt-[3px]", className)}
      {...props}
    />
  );
}

/** A form's buttons, at its end. */
function FieldActions({ className, ...props }: ComponentProps<"div">) {
  return (
    <div
      data-slot="field-actions"
      className={cn("mt-2 flex justify-end gap-1.5", className)}
      {...props}
    />
  );
}

export { FieldActions, FieldDescription, FieldError, FieldGroup, FieldLabel, FieldToggle };
