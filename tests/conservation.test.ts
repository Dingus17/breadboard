// Plays random games and checks the money after every move. The seeds are fixed,
// so a failure can be repeated.
import assert from "node:assert/strict";
import { test } from "node:test";
import { BAKERY, OVEN, balance } from "../src/ledger.ts";
import { back, cancel, cashOut, holdings, market, rejectResult, resolve, results } from "../src/markets.ts";
import { crumbsOf } from "../src/players.ts";
import { RuleError, crumbs } from "../src/rules.ts";
import { newGame } from "./helpers.ts";

/** Mulberry32: a small repeatable random number generator. */
function dice(seed: number) {
  const next = () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 2 ** 32;
  };
  return { chance: (p: number) => next() < p, pick: <T>(xs: readonly T[]) => xs[Math.floor(next() * xs.length)]!, upTo: (n: number) => Math.floor(next() * n) };
}

for (let seed = 1; seed <= 60; seed++) {
  test(`random game ${seed}`, () => {
    const { pick, chance, upTo } = dice(seed);
    const { game, add, open, admin } = newGame();
    const players = [admin, ...["ana", "ben", "cat", "dan"].map(add)];
    const labels = ["a", "b", "c", "d", "e", "f"].slice(0, 2 + upTo(5));
    const opener = pick(players);
    const id = open(opener, { options: labels, starter: pick([500, 2_500, 20_000]), house: opener === admin && chance(0.5) });
    const { account_id: pot, creator_id: creator, creator_starter, house_starter } = market(game, id);
    const minted = -balance(game.db, OVEN);

    const check = () => {
      const m = market(game, id);
      const all = players.reduce((sum, p) => sum + crumbsOf(game, p), 0) + balance(game.db, BAKERY) + balance(game.db, pot);
      assert.equal(all, minted, "crumbs appeared or vanished");
      if (m.status === "open") assert.ok(balance(game.db, pot) >= Math.max(...m.book.shares), "the pot could not pay");
      labels.forEach((_, i) => {
        const held = players.reduce((s, p) => s + (holdings(game, id, p).find((h) => h.option_idx === i)?.shares ?? 0), 0);
        assert.equal(held, m.book.shares[i], "holdings do not match the market");
      });
      for (const p of players) assert.ok(crumbsOf(game, p) >= 0, "a player is in debt");
    };

    let traded = 0;
    for (let turn = 0; turn < 60; turn++) {
      const [who, option] = [pick(players), upTo(labels.length)];
      try {
        if (chance(0.6)) back(game, who, id, option, crumbs(1) + upTo(pick([500, 5_000, 40_000])));
        else cashOut(game, who, id, option, pick([10, 25, 50, 75, 100, 33.3]));
        traded++;
      } catch (error) {
        if (!(error instanceof RuleError)) throw error;
      }
      check();
    }
    assert.ok(traded > 15, "too few moves got through to test anything");

    if (chance(0.25)) {
      cancel(game, creator, id, "called off");
      assert.ok(results(game, id).every((r) => r.profit >= 0), "someone lost on a cancelled market");
    } else {
      const winner = upTo(labels.length);
      if (resolve(game, creator, id, winner) === "review") {
        check();
        rejectResult(game, admin, id);
        resolve(game, admin, id, winner);
      }
      const gained = results(game, id).reduce((sum, r) => sum + r.profit, 0);
      assert.ok(gained <= creator_starter + house_starter, `players gained ${gained} between them, more than the starter`);
    }
    check();
    assert.equal(balance(game.db, pot), 0);
  });
}
