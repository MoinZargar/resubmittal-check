import type { Decision, Review } from "./review";

/** What goes in the next correction list: rejected items, and corrections we could not check. */
export function openItems(review: Review, decisions: Record<string, Decision>) {
  const corrections = review.mistakes
    .filter((m) => decisions[m.id] === "rejected" || m.status === "failed")
    .sort((a, b) => a.id - b.id);
  const extras = review.extra.filter((x) => decisions[x.id] === "rejected");
  const undecided = review.mistakes.filter((m) => m.status !== "failed" && !decisions[m.id]).length
    + review.extra.filter((x) => !decisions[x.id]).length;
  return { corrections, extras, undecided, count: corrections.length + extras.length };
}

const stop = (s: string) => (/[.!?]$/.test(s.trim()) ? s.trim() : `${s.trim()}.`);

/** The first version of the next correction list. The officer can change every word. */
export function writeList(review: Review, decisions: Record<string, Decision>): string {
  const { corrections, extras } = openItems(review, decisions);
  const items = [
    ...corrections.map((m) => {
      // Only give a reason when our answer agrees with the officer that it is still open.
      const open = m.answer === "not_fixed" || m.answer === "partly_fixed";
      const page = m.new ? ` (page ${m.new.page})` : "";
      return stop(m.text) + (open ? `\n   In the new drawings${page}: ${stop(m.reason)}` : "");
    }),
    ...extras.map((x) => {
      const page = (x.new ?? x.old)?.page;
      return `${stop(x.title)} ${stop(x.detail)}\n   This change${page ? ` on page ${page}` : ""} was not asked for. Please explain it or change it back.`;
    }),
  ];
  return [
    "CORRECTION LIST",
    ...(review.project ? [`Project: ${review.project}`] : []),
    "",
    "These items are still open. Please correct them and send the drawings again.",
    "",
    items.map((text, i) => `${i + 1}. ${text}`).join("\n\n"),
    "",
  ].join("\n");
}
