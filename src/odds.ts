// How a market sets its own odds: Hanson's LMSR. Pure functions, no database.
// Adapted from Betbot (MIT, see licences/betbot-MIT.txt).
//
// A share of an option pays 1 if that option wins and nothing if it loses, so
// the number of shares you hold IS your return if you are right. The odds of an
// option are the price of its next tiny share.
//
// cost() is what the pot must have collected, starter included, for the shares now
// held. A bet costs the difference between cost() after it and before it, and
// cashing out pays the same difference back. That gives the two promises the
// game rests on:
//   - cost() is never less than the shares of any one option, so the pot can
//     always pay whoever wins;
//   - the price depends only on the shares held, not on the route there, so
//     pushing the odds and coming back earns nothing.

export interface Book {
  /** Shares held of each option. */
  shares: number[];
  /** How much money it takes to move the odds. Bigger is calmer. */
  depth: number;
}

/** The depth a starter can pay for: the pot can never owe more than it holds. */
export const depthFor = (starter: number, options: number): number => starter / Math.log(options);

/** ln(sum(e^x)), without overflowing. */
function logSumExp(xs: number[]): number {
  const max = Math.max(...xs);
  return max + Math.log(xs.reduce((sum, x) => sum + Math.exp(x - max), 0));
}

export function cost({ shares, depth }: Book): number {
  return depth * logSumExp(shares.map((s) => s / depth));
}

/** The odds of each option, adding up to 1. */
export function odds({ shares, depth }: Book): number[] {
  const max = Math.max(...shares);
  const weights = shares.map((s) => Math.exp((s - max) / depth));
  const total = weights.reduce((sum, w) => sum + w, 0);
  return weights.map((w) => w / total);
}

/** The book after `delta` more shares of one option are held (or fewer). */
export function moved(book: Book, option: number, delta: number): Book {
  return { ...book, shares: book.shares.map((s, i) => (i === option ? s + delta : s)) };
}

/** Shares that `amount` buys. Rounded down, so rounding never favours a player. */
export function sharesFor(book: Book, option: number, amount: number): number {
  // Worked out relative to the biggest option, so large markets keep precision.
  const max = Math.max(...book.shares) / book.depth;
  const rel = book.shares.map((s) => s / book.depth - max);
  const target = logSumExp(rel) + amount / book.depth;
  const others = logSumExp(rel.filter((_, i) => i !== option));
  const own = target + Math.log1p(-Math.exp(others - target));
  return Math.floor(book.depth * (own - rel[option]!));
}

/** What handing back these shares pays now. One number per option, rounded down. */
export function valueOf(book: Book, held: number[]): number {
  const without = { ...book, shares: book.shares.map((s, i) => s - held[i]!) };
  return Math.max(0, Math.floor(cost(book) - cost(without)));
}
