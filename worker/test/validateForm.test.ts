import { expect, it } from "vitest";
import { validateForm } from "../src/core/validateForm";

const form = (c: object) => ({ target: "window B", check_type: "number", conditions: [c] });

it("keeps a number that is in the sentence, in any unit", () => {
  expect(validateForm(form({ field: "width", min: 30, unit: "in" }), `at least 2'-6" wide`)!.rule.conditions![0]!.min).toBe(30);
  expect(validateForm(form({ field: "width", min: 2.5, unit: "ft" }), `at least 2'-6" wide`)!.rule.conditions![0]!.min).toBe(2.5);
});
it("removes a number the LLM made up", () => {
  expect(validateForm(form({ field: "area", min: 5.7, unit: "sq ft" }), "Window B is too small")!.rule.conditions![0]!.min).toBeUndefined();
});
it("removes a limit in the wrong direction", () => {
  expect(validateForm(form({ field: "height", min: 4, unit: "ft" }), `at most 4'-0" high`)!.rule.conditions![0]!.min).toBeUndefined();
});
it("rejects a wrong shape", () => {
  expect(validateForm({ target: "x", check_type: "magic" }, "x")).toBeNull();
  expect(validateForm("fixed", "x")).toBeNull();
});
