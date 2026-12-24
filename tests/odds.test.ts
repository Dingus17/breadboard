// Adapted from Betbot's tests (MIT, see licences/betbot-MIT.txt).
import assert from "node:assert/strict";
import { test } from "node:test";
import { type Book, cost, depthFor, moved, odds, sharesFor, valueOf } from "../src/odds.ts";

const near = (a: number, b: number, by = 1e-6) => assert.ok(Math.abs(a - b) <= by, `${a} is not near ${b}`);
const sum = (xs: number[]) => xs.reduce((a, x) => a + x, 0);
const fresh = (starter: number, n = 2): Book => ({ shares: Array(n).fill(0), depth: depthFor(starter, n) });

test("a new market starts even, and its starter is exactly what it could lose", () => {
  for (const n of [2, 3, 10]) {
    const book = fresh(2500, n);
    for (const p of odds(book)) near(p, 1 / n);
    near(cost(book), 2500);
  }
});

test("how far 10 crumbs moves a market, by starter", () => {
  // starter, bet, odds after, returns if true
  for (const [starter, bet, after, returns] of [[500, 1000, 0.875, 1403], [2500, 1000, 0.621, 1782], [5000, 1000, 0.565, 1878], [10000, 1000, 0.533, 1935]] as const) {
    const shares = sharesFor(fresh(starter), 0, bet);
    near(shares, returns, 1);
    near(odds(moved(fresh(starter), 0, shares))[0]!, after, 0.001);
  }
});

test("a bet costs the difference in cost, and backing one option lowers the rest", () => {
  const book: Book = { shares: [1000, 5500, 300, 2000], depth: 8000 };
  for (const option of [0, 1, 2, 3]) {
    const after = moved(book, option, sharesFor(book, option, 9000));
    near(cost(after) - cost(book), 9000, 1);
    near(sum(odds(after)), 1);
    odds(after).forEach((p, i) => assert.ok(i === option ? p > odds(book)[i]! : p < odds(book)[i]!));
  }
});

test("cashing straight out never pays more than the bet", () => {
  for (let bet = 100; bet < 60000; bet += 777) {
    const book: Book = { shares: [1200, 300], depth: 3600 };
    const shares = sharesFor(book, 0, bet);
    const back = valueOf(moved(book, 0, shares), [shares, 0]);
    assert.ok(back <= bet && back >= bet - 2, `${bet} came back as ${back}`);
  }
});

test("huge one-sided markets still give sensible numbers", () => {
  const book: Book = { shares: [5_000_000, 0], depth: depthFor(500, 2) };
  assert.equal(odds(book)[0], 1);
  for (const option of [0, 1]) {
    const shares = sharesFor(book, option, 100);
    assert.ok(Number.isFinite(shares) && shares >= 99);
    assert.ok(cost(moved(book, option, shares)) <= cost(book) + 100 + 1e-6);
  }
});
