import { expect, test } from "vitest";
import { splitNumberedList, validateSplit } from "../src/core/splitLetter";

test("a plain numbered list needs no LLM", () => {
  expect(splitNumberedList("1. Window B is too small\n\n2) Add a door")).toEqual(["Window B is too small", "Add a door"]);
});
test("any other layout goes to the LLM", () => {
  expect(splitNumberedList("Dear designer,\n1. Window B is too small")).toBeNull();
  expect(splitNumberedList("1. Window B is\ntoo small")).toBeNull();
  expect(splitNumberedList("1. One\n3. Three")).toBeNull();
});
test("a mistake that is not in the letter word for word is refused", () => {
  const letter = "Please fix: Window B is\n  too small. Thanks";
  expect(validateSplit({ mistakes: ["Window B is too small."] }, letter)).toEqual(["Window B is too small."]);
  expect(validateSplit({ mistakes: ["Window B is fixed"] }, letter)).toBeNull();
  expect(validateSplit({}, letter)).toBeNull();
});
