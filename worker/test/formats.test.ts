import { describe, expect, it } from "vitest";
import { checkMistake } from "../src/core/check";
import type { Condition, Drawing, Form } from "../src/core/types";

type Word = [text: string, x: number, y: number];
/** A made-up page. Every letter is 6 wide and 10 high. */
const page = (words: Word[]): Drawing => [
  { page: 1, items: words.map(([text, x, y]) => ({ text, box: [x, y, x + text.length * 6, y + 10] })) } as unknown as Drawing[number],
];
const number = (target: string, ...conditions: Condition[]): Form => ({ target, check_type: "number", rule: { conditions } });
const atLeast = (field: Condition["field"], min: number): Condition => ({ field, min, unit: "in" });
const ask = (form: Form, sentence: string, doc: Drawing) => checkMistake(form, sentence, doc, doc).answer;

/** WIDTH and HEIGHT are two columns. HEAD HEIGHT is a third one, and must not be used as the height. */
const table = page([
  ["WINDOW SCHEDULE", 80, 100],
  ["WINDOW SIZE", 130, 130], ["HEAD", 260, 130],
  ["WINDOW", 60, 136], ["WIDTH", 130, 146], ["HEIGHT", 190, 146], ["HEIGHT", 260, 146], ["LOCATION", 340, 136], ["REMARKS", 520, 136],
  ["A", 75, 170], ["3'-", 130, 170], ['0"', 149, 168], [`2'-0"`, 190, 170], [`6'-8"`, 260, 170], ["KITCHEN WINDOW", 330, 170], ["TEMPERED", 520, 170],
  ["B", 75, 190], [`2'-0"`, 130, 190], [`5'-0"`, 190, 190], [`6'-8"`, 260, 190], ["BEDROOM WINDOW", 330, 190],
  ["C", 75, 210], [`4'-0"`, 130, 210], [`5'-0"`, 190, 210], [`6'-8"`, 260, 210], ["BEDROOM WINDOW", 330, 210], ["NOT TEMPERED", 510, 210],
]);

describe("tables with separate width and height columns", () => {
  it.each([
    ["window A", "Window A must be at least 36 inches wide.", atLeast("width", 36), "fixed"],
    ["window A", "Window A must be at least 6'-0\" high.", atLeast("height", 72), "not_fixed"],
    ["kitchen", "The kitchen window must be at least 3'-0\" wide.", atLeast("width", 36), "fixed"],
    ["window", "The width of the window marked B shall be 36\" minimum.", atLeast("width", 36), "not_fixed"],
    // Two bedroom windows with different widths.
    ["bedroom", "The bedroom window must be at least 2'-0\" wide.", atLeast("width", 24), "not_sure"],
    // These are about something else than the size of the window.
    ["kitchen window", "The kitchen window sill must be at least 24 inches high.", atLeast("height", 24), "not_sure"],
    ["window A", "Window A must be at least 24 inches from the corner.", atLeast("width", 24), "not_sure"],
    ["window A", "Windows A and window B must be at least 24 inches wide.", atLeast("width", 24), "not_sure"],
    ["window", "The window must be at least 24 inches wide.", atLeast("width", 24), "not_sure"],
    // "a" is not window A, and 24 is not window 24.
    ["window", "Give the window a minimum width of 24 inches.", atLeast("width", 24), "not_sure"],
    ["bathroom", "Make the bathroom window 24 inches wide minimum.", atLeast("width", 24), "not_sure"],
  ])("%s: %s", (target, sentence, condition, want) => {
    expect(ask(number(target, condition), sentence, table)).toBe(want);
  });

  it.each([["A", "fixed"], ["B", "not_fixed"], ["C", "not_sure"]])("reads TEMPERED in the remarks of window %s", (mark, want) => {
    expect(ask({ target: `window ${mark}`, check_type: "present", rule: { item: "tempered" } }, `Window ${mark} must be tempered.`, table)).toBe(want);
  });
});

describe("ceilings", () => {
  const plan = page([
    ["BEDROOM #1", 100, 100], [`9'-0"x10'-0"`, 94, 112], [`8'-1" CLG`, 103, 124],
    ["BEDROOM #2", 300, 100], [`7'-1" CLG.`, 300, 112],
    ["HALL", 500, 100], ["CEILING HEIGHT: 8'-0\"", 450, 112],
  ]);
  it.each([
    ["bedroom", "The ceiling in bedroom #1 must be at least 8'-0\".", "fixed"],
    ["bedroom", "Bedroom #2 ceiling must be at least 8'-0\".", "not_fixed"],
    ["bedroom", "The bedroom ceiling must be at least 7'-0\".", "not_sure"],
    ["bedroom", "Ceilings in bedroom 1 and bedroom 2 must be at least 7'-0\".", "not_sure"],
    ["hallway", "The hallway ceiling must be at least 8'-0\".", "fixed"],
  ])("%s: %s", (target, sentence, want) => {
    const feet = Number(/(\d)'/.exec(sentence)![1]);
    expect(ask(number(target, atLeast("ceiling_height", feet * 12)), sentence, plan)).toBe(want);
  });
});

describe("sizes written as codes", () => {
  const rooms: Word[] = [["PORCH", 100, 500], ["KITCHEN", 100, 100], ["BATH", 500, 100]];
  const plan = page([...rooms, ["3068", 130, 480], ["2668", 480, 300], ["3034 SINGL.", 100, 60], ["2028 CSMNT.", 500, 60], ["2036 North Broadway", 120, 500]]);
  const front = number("door", atLeast("width", 36));
  it("uses the door clearly closest to the porch as the front door", () => {
    expect(ask(front, "The front door must be at least 36 inches wide.", plan)).toBe("fixed");
  });
  it("does not guess the front door when two doors are near the porch", () => {
    const two = page([...rooms, ["3068", 130, 480], ["2668", 60, 480], ["3034 SINGL.", 100, 60], ["2028 CSMNT.", 500, 60]]);
    expect(ask(front, "The front door must be at least 36 inches wide.", two)).toBe("not_sure");
  });
  it("does not guess when a window lies between two rooms", () => {
    const between = page([...rooms, ["3068", 130, 480], ["2668", 480, 300], ["3034 SINGL.", 290, 100], ["2028 CSMNT.", 500, 60]]);
    expect(ask(number("kitchen", atLeast("width", 36)), "The kitchen window must be at least 36 inches wide.", between)).toBe("not_sure");
  });
});
