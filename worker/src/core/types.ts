import type { PageText, TextItem } from "./readPdf";

export type CheckType = "number" | "distance" | "present" | "text" | "count" | "other";
export type Answer = "fixed" | "partly_fixed" | "not_fixed" | "not_sure";
export type Field = "area" | "width" | "height" | "length" | "ceiling_height" | "headroom";

/** One thing the officer asks for. No min and no max means the letter gave no number. */
export interface Condition {
  field: Field;
  min?: number;
  max?: number;
  unit: "ft" | "in" | "sq ft";
}

/** What the LLM makes from one sentence. It never contains an answer. */
export interface Form {
  target: string;
  check_type: CheckType;
  rule: { conditions?: Condition[]; item?: string };
}

export interface Place {
  page: number;
  box: TextItem["box"];
}

/** A value read from one drawing. */
export interface Reading extends Place {
  value: number;
  shown: string;
  /** True when only a label was read and the drawn line was not measured. */
  labelOnly?: boolean;
}

export interface Proof extends Place {
  value: string;
}

export interface Result {
  answer: Answer;
  reason: string;
  old: Proof | null;
  new: Proof | null;
}

export type Drawing = PageText[];
