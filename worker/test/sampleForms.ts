import type { Form } from "../src/core/types";

/** Written by hand for the 12 sample mistakes. Shows the form the LLM must produce. */
export const sampleForms: Record<number, Form> = {
  1: { target: "window B", check_type: "number", rule: { conditions: [{ field: "area", min: 5, unit: "sq ft" }] } },
  2: { target: "window D", check_type: "number", rule: { conditions: [{ field: "width", min: 30, unit: "in" }] } },
  3: { target: "door 2", check_type: "number", rule: { conditions: [{ field: "width", min: 32, unit: "in" }] } },
  4: { target: "door 1", check_type: "number", rule: { conditions: [{ field: "width", min: 3, unit: "ft" }] } },
  5: { target: "window C", check_type: "present", rule: { item: "tempered" } },
  6: { target: "bedroom", check_type: "number", rule: { conditions: [{ field: "ceiling_height", min: 90, unit: "in" }] } },
  7: { target: "bedroom", check_type: "present", rule: { item: "smoke detector" } },
  8: {
    target: "attic access", check_type: "number",
    rule: { conditions: [
      { field: "width", min: 22, unit: "in" },
      { field: "length", min: 30, unit: "in" },
      { field: "headroom", min: 30, unit: "in" },
    ] },
  },
  9: { target: "hallway", check_type: "number", rule: { conditions: [{ field: "width", unit: "ft" }] } },
  10: { target: "bathroom", check_type: "number", rule: { conditions: [{ field: "width", min: 6, unit: "ft" }] } },
  11: { target: "pony wall", check_type: "number", rule: { conditions: [{ field: "height", max: 4, unit: "ft" }] } },
  12: { target: "roof design", check_type: "other", rule: {} },
};
