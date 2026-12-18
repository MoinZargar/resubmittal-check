import type { ExtraChange } from "../../worker/src/core/extraChanges";
import type { Answer, Proof, Result } from "../../worker/src/core/types";

export type { Answer, Proof };
export interface Mistake extends Omit<Result, "answer"> {
  /** The number in the correction list. */
  id: number;
  /** Its id in the database. The sample has none. */
  saveId?: string;
  text: string;
  status: "queued" | "done" | "failed";
  /** Empty while it is being checked, or when the check failed. */
  answer: Answer | null;
}
export interface Extra extends ExtraChange { id: string }
export interface Review {
  project: string;
  oldPdf: string;
  newPdf: string;
  mistakes: Mistake[];
  extra: Extra[];
  /** The drawings differ too much to list the extra changes. */
  tooManyChanges?: boolean;
}
export type Decision = "accepted" | "rejected";

/** The order officers need: problems first. */
export const ANSWERS: { key: Answer; label: string; icon: string }[] = [
  { key: "not_fixed", label: "Not fixed", icon: "M4 4l8 8M12 4l-8 8" },
  { key: "partly_fixed", label: "Partly fixed", icon: "M3 8h10" },
  { key: "not_sure", label: "Not sure", icon: "M5.5 6a2.5 2.5 0 1 1 3.6 2.2c-.8.4-1.1.8-1.1 1.6M8 12.4v.2" },
  { key: "fixed", label: "Fixed", icon: "M3.5 8.5l3 3 6-7" },
];
export const answerInfo = (a: Answer) => ANSWERS.find((x) => x.key === a)!;
