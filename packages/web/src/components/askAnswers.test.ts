import { describe, expect, it } from "vitest";
import { answerText, NO_PICK, pickOption, typeOther } from "./askAnswers.ts";

describe("what the user picked for a question (decision 243)", () => {
  const comma = "Flag off, admins only (Recommended)";

  it("keeps an option whose label has a comma picked", () => {
    const pick = pickOption(NO_PICK, comma, false);
    expect(pick.picked).toEqual([comma]);
    expect(answerText(pick)).toBe(comma);
  });

  it("replaces the pick when the question takes one answer", () => {
    const pick = pickOption(pickOption(NO_PICK, comma, false), "Everyone, no flag", false);
    expect(pick.picked).toEqual(["Everyone, no flag"]);
  });

  it("adds and removes options when the question takes several", () => {
    const two = pickOption(pickOption(NO_PICK, comma, true), "Later", true);
    expect(two.picked).toEqual([comma, "Later"]);
    expect(answerText(two)).toBe(`${comma}, Later`);
    expect(pickOption(two, comma, true).picked).toEqual(["Later"]);
  });

  it("one answer is the option or the typed text, whichever came last", () => {
    const typed = typeOther(pickOption(NO_PICK, comma, false), "behind a preview flag", false);
    expect(typed.picked).toEqual([]);
    expect(answerText(typed)).toBe("behind a preview flag");
    const picked = pickOption(typed, comma, false);
    expect(picked.other).toBe("");
    expect(answerText(picked)).toBe(comma);
  });

  it("several answers keep the typed text beside the options", () => {
    const pick = typeOther(pickOption(NO_PICK, "Later", true), " and tests ", true);
    expect(pick.picked).toEqual(["Later"]);
    expect(answerText(pick)).toBe("Later, and tests");
  });

  it("is empty until something is picked or typed", () => {
    expect(answerText(NO_PICK)).toBe("");
    expect(answerText(typeOther(NO_PICK, "   ", false))).toBe("");
  });
});
