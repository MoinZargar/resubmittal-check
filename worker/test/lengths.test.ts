import { expect, it } from "vitest";
import { findLengths, findSize, showLength } from "../src/core/lengths";

it.each([
  [`4'-6"`, [54]], [`72"`, [72]], [`6FT CLOSET`, [72]], [`1-3/8" SOLID CORE`, [1.375]], [`3/8"`, [0.375]],
  [`4’ – 0”`.replace(" – ", "-"), [48]], [`2x4 PONY WALL`, []], [`2'-10"`, [34]], [`8'-0" CEILING`, [96]],
  [`min 5 sq ft`, []], [`6 in`, [6]], [`2.5 ft`, [30]],
])("reads %s", (text, want) => {
  expect(findLengths(text).map((l) => l.inches)).toEqual(want);
});

it("reads sizes", () => {
  expect(findSize(`4'-6" x 4'-0"`)).toEqual([54, 48]);
  expect(findSize(`(72"  X  30")`)).toEqual([72, 30]);
  expect(findSize(`4'-0" MAX HEIGHT`)).toBeNull();
  expect(showLength(54)).toBe(`4'-6"`);
});
