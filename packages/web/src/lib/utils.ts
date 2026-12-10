import { type CxOptions, cx } from "class-variance-authority";
import { twMerge } from "tailwind-merge";

/** Joins class names; when two Tailwind classes set the same thing, the later one wins. */
export function cn(...inputs: CxOptions) {
  return twMerge(cx(inputs));
}
