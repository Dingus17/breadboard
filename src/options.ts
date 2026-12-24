// Checking and matching a market's options. Adapted from Betbot (MIT, see
// licences/betbot-MIT.txt).

import { RuleError } from "./rules.ts";

const MAX_OPTIONS = 10;
const MAX_LABEL = 40;

export const tidy = (text: string): string => text.trim().replace(/\s+/g, " ");
const norm = (text: string): string => tidy(text).toLowerCase();

export function checkOptions(input: string[]): string[] {
  const labels = input.map(tidy);
  if (labels.length < 2) throw new RuleError("A market needs at least 2 options.");
  if (labels.length > MAX_OPTIONS) throw new RuleError(`A market can have at most ${MAX_OPTIONS} options.`);
  for (const label of labels) {
    if (!label) throw new RuleError("An option can't be empty.");
    if (label.length > MAX_LABEL) throw new RuleError(`Options are limited to ${MAX_LABEL} characters.`);
  }
  if (new Set(labels.map(norm)).size !== labels.length) throw new RuleError("Two options are the same.");
  return labels;
}

/** Which option someone typed: its name, its number from 1, or how it starts. */
export function matchOption(labels: string[], input: string): number {
  const want = norm(input);
  const names = labels.map(norm);
  const exact = names.indexOf(want);
  if (exact !== -1) return exact;
  if (/^\d+$/.test(want) && Number(want) >= 1 && Number(want) <= labels.length) return Number(want) - 1;
  const hits = names.flatMap((name, i) => (want && name.startsWith(want) ? [i] : []));
  if (hits.length === 1) return hits[0]!;
  throw new RuleError(`Which option is "${input}"? They are: ${labels.join(", ")}.`);
}
