import assert from "node:assert/strict";
import { test } from "node:test";
import { BAKERY, balance } from "../src/ledger.ts";
import {
  back, cancel, cashOut, createMarket, holdings, houseMarketsLeft, market, quoteBack, quoteCashOut, rejectResult, resolve,
} from "../src/markets.ts";
import { crumbdump, crumbsOf, fine, join, player, setUsername } from "../src/players.ts";
import {
  bakery, cancellations, investments, leaderboard, openMarkets, pastInvestments, recentCloses, trades, waitingForReview,
} from "../src/reports.ts";
import { DAY, HOUR, WEEK, crumbs } from "../src/rules.ts";
import { NO, YES, newGame } from "./helpers.ts";

test("a player starts with 500 crumbs and a random name they can change", () => {
  const { game, add } = newGame();
  const { id, username } = join(game, "ana@test");
  assert.match(username, /^\w+ \w+ \d+$/);
  assert.equal(crumbsOf(game, id), crumbs(500));
  assert.equal(join(game, "ANA@test").id, id, "the same email is the same player");
  setUsername(game, id, "  Ana   Banana ");
  assert.equal(player(game, id).username, "Ana Banana");
  const ben = add("ben");
  assert.throws(() => setUsername(game, ben, "ana banana"), /already has that name/);
  assert.throws(() => setUsername(game, ben, "Аna"), /letters/, "a Cyrillic A");
});

test("the crumbdump is 100 crumbs, once a week", () => {
  const { game, clock, add } = newGame();
  const ana = add("ana");
  assert.throws(() => crumbdump(game, ana), /isn't ready/);
  clock.time += WEEK;
  crumbdump(game, ana);
  assert.equal(crumbsOf(game, ana), crumbs(600));
  clock.time += WEEK - 1;
  assert.throws(() => crumbdump(game, ana), /isn't ready/);
  clock.time += 1;
  crumbdump(game, ana);
});

test("the Bakery backs four markets a week for each player", () => {
  const { game, clock, add, open } = newGame();
  const ana = add("ana");
  const opened = [1, 2, 3, 4, 5].map(() => market(game, open(ana)));
  assert.deepEqual(opened.map((m) => [m.creator_starter, m.house_starter]), [[500, 9500], [500, 9500], [500, 9500], [500, 9500], [500, 0]]);
  assert.equal(crumbsOf(game, ana), crumbs(475));
  cancel(game, ana, opened[0]!.id, "changed my mind");
  assert.equal(houseMarketsLeft(game, ana), 0, "cancelling doesn't win the allowance back");
  clock.time += WEEK;
  assert.equal(houseMarketsLeft(game, ana), 4);
});

test("a house market is free for its admin, and the Bakery pays what they set", () => {
  const { game, open, add, admin } = newGame();
  open(admin, { house: true });
  const event = open(admin, { house: true, starter: crumbs(500) });
  assert.equal(crumbsOf(game, admin), crumbs(500));
  assert.deepEqual(bakery(game), { crumbs: -crumbs(700), inStarters: crumbs(700) });
  assert.ok(quoteBack(game, event, YES, crumbs(50)).oddsAfter[YES]! < 0.54, "a big starter keeps the odds calm");
  assert.equal(houseMarketsLeft(game, admin), 4, "house markets don't use up the admin's own allowance");
  assert.throws(() => open(admin, { house: true, starter: crumbs(4) }), /at least 5/);
  assert.throws(() => open(add("ana"), { house: true }), /Only an admin/);
});

test("house markets are golden unless the admin says not, and no others are", () => {
  const { game, open, add, admin } = newGame();
  const golden = (id: number) => market(game, id).golden;
  assert.equal(golden(open(admin, { house: true })), 1);
  assert.equal(golden(open(admin, { house: true, golden: false })), 0);
  assert.equal(golden(open(admin, { golden: true })), 0, "not a house market");
  assert.equal(golden(open(add("ana"), { golden: true })), 0);
});

test("an admin's own market costs the same as anyone's", () => {
  const { game, open, admin } = newGame();
  const m = market(game, open(admin));
  assert.deepEqual([m.creator_starter, m.house_starter], [crumbs(5), crumbs(95)]);
  assert.equal(crumbsOf(game, admin), crumbs(495));
  assert.equal(houseMarketsLeft(game, admin), 3);
});

test("a player can put in a bigger starter, from their own crumbs", () => {
  const { game, add, open } = newGame();
  const [ana, ben] = [add("ana"), add("ben")];
  const id = open(ana, { starter: crumbs(80) });
  const m = market(game, id);
  assert.deepEqual([m.creator_starter, m.house_starter], [crumbs(80), crumbs(95)]);
  assert.equal(crumbsOf(game, ana), crumbs(420));
  assert.ok(quoteBack(game, id, YES, crumbs(10)).oddsAfter[YES]! < 0.525, "calmer than the usual 53%");
  for (const bad of [crumbs(4), -500, 500.5, NaN]) assert.throws(() => open(ana, { starter: bad }), /at least 5/);
  assert.throws(() => open(ana, { starter: crumbs(421) }), /only 420/);
  assert.equal(houseMarketsLeft(game, ana), 3, "refused markets don't use up the allowance");
  back(game, ben, id, NO, crumbs(10));
  resolve(game, ana, id, YES);
  assert.equal(crumbsOf(game, ana), crumbs(420), "the starter doesn't come back");
  assert.equal(bakery(game).crumbs, crumbs(90), "the Bakery keeps what is left");
});

test("a small market: Ana backs Yes, Ben backs No, No wins", () => {
  const { game, add, open } = newGame();
  const [cat, ana, ben] = [add("cat"), add("ana"), add("ben")];
  const id = open(cat);
  assert.equal(back(game, ana, id, YES, crumbs(20)).returns, 3756);
  assert.equal(back(game, ben, id, NO, crumbs(30)).returns, 6144);
  assert.equal(quoteCashOut(game, ana, id, YES, 100).returns, 1602);
  assert.equal(resolve(game, cat, id, NO), "resolved");
  assert.equal(crumbsOf(game, ana), crumbs(480));
  assert.equal(crumbsOf(game, ben), crumbs(531.44));
  assert.equal(balance(game.db, market(game, id).account_id), 0, "leftovers went to the Bakery");
  assert.equal(balance(game.db, BAKERY), -9500 + 15000 - 6144);
});

test("bets: at least 1 crumb, no more than you have, and not at worse odds than quoted", () => {
  const { game, add, open, admin } = newGame();
  const [ana, ben] = [add("ana"), add("ben")];
  const id = open(admin);
  assert.throws(() => back(game, ana, id, YES, 99), /smallest bet/);
  assert.throws(() => back(game, ana, id, YES, 100.5), /smallest bet/);
  assert.throws(() => back(game, ana, id, YES, NaN), /smallest bet/);
  assert.throws(() => back(game, ana, id, YES, crumbs(501)), /only 500/);
  assert.throws(() => back(game, ana, id, 2, crumbs(5)), /No such option/);
  const seen = quoteBack(game, id, YES, crumbs(10));
  back(game, ben, id, YES, crumbs(10));
  assert.throws(() => back(game, ana, id, YES, crumbs(10), seen.returns), /odds moved/);
  assert.equal(crumbsOf(game, ana), crumbs(500), "a refused bet takes nothing");
  back(game, ana, id, YES, crumbs(1));
});

test("cashing out part of a holding, then the rest", () => {
  const { game, add, open, admin } = newGame();
  const ana = add("ana");
  const id = open(admin);
  const { shares } = back(game, ana, id, YES, crumbs(40));
  for (const bad of [0, -5, 101, NaN]) assert.throws(() => cashOut(game, ana, id, YES, bad), /between 0 and 100/);
  cashOut(game, ana, id, YES, 25);
  const [left] = holdings(game, id, ana);
  assert.equal(left!.shares, shares - Math.floor(shares / 4));
  assert.ok(Math.abs(left!.stake - crumbs(30)) <= 1);
  cashOut(game, ana, id, YES, 100);
  assert.deepEqual(holdings(game, id, ana), []);
  const lost = crumbs(500) - crumbsOf(game, ana);
  assert.ok(lost >= 0 && lost <= 3, `rounding cost ${lost} hundredths`);
  assert.throws(() => cashOut(game, ana, id, YES, 100), /nothing on that option/);
});

test("a market stops trading when it closes, and can still be resolved", () => {
  const { game, clock, add, open, admin } = newGame();
  const ana = add("ana");
  const id = open(admin, { closesAt: clock.time + HOUR });
  back(game, ana, id, YES, crumbs(5));
  clock.time += HOUR;
  assert.throws(() => back(game, ana, id, YES, crumbs(5)), /has closed/);
  assert.throws(() => cashOut(game, ana, id, YES, 100), /has closed/);
  resolve(game, admin, id, YES);
  assert.throws(() => resolve(game, admin, id, NO), /already resolved/);
  assert.throws(() => cancel(game, admin, id, "too late"), /already resolved/);
});

test("only the creator or an admin ends a market", () => {
  const { game, add, open } = newGame();
  const [ana, ben] = [add("ana"), add("ben")];
  const id = open(ana);
  assert.throws(() => resolve(game, ben, id, YES), /creator/);
  assert.throws(() => cancel(game, ben, id, "not mine"), /creator/);
  assert.throws(() => rejectResult(game, ana, id), /admin/);
});

test("a creator with a stake waits for an admin, who can agree, pick another or reject", () => {
  const { game, add, open, admin } = newGame();
  const [ana, ben] = [add("ana"), add("ben")];
  const id = open(ana);
  back(game, ana, id, YES, crumbs(50));
  assert.equal(resolve(game, ana, id, YES), "review");
  assert.equal(crumbsOf(game, ana), crumbs(445), "nothing is paid yet");
  assert.throws(() => back(game, ben, id, NO, crumbs(5)), /paused/);
  assert.throws(() => cashOut(game, ana, id, YES, 100), /paused/);
  assert.throws(() => cancel(game, ana, id, "never mind"), /admin is checking/);
  assert.throws(() => waitingForReview(game, ana), /admin/);
  assert.deepEqual(waitingForReview(game, admin).map((m) => [m.id, m.proposed_option]), [[id, YES]]);
  rejectResult(game, admin, id);
  back(game, ben, id, NO, crumbs(5));
  resolve(game, ana, id, YES);
  assert.equal(resolve(game, admin, id, NO), "resolved");
  assert.ok(crumbsOf(game, ben) > crumbs(500));
});

test("cancelling needs a reason, refunds whoever is down, and the Bakery covers a gap", () => {
  const { game, add, open, admin } = newGame();
  const [cat, ana, ben] = [add("cat"), add("ana"), add("ben")];
  const id = open(cat);
  // Ana's money is overwhelmed by Ben's, she buys cheaply, he pushes it back up, she sells.
  back(game, ben, id, NO, crumbs(200));
  back(game, ana, id, YES, crumbs(60));
  back(game, ben, id, YES, crumbs(200));
  cashOut(game, ana, id, YES, 100);
  const ahead = crumbsOf(game, ana) - crumbs(500);
  assert.ok(ahead > crumbs(100), "Ana is up by more than the whole starter");
  assert.throws(() => cancel(game, cat, id, "  "), /Say why/);
  cancel(game, cat, id, "the match was called off");
  assert.equal(crumbsOf(game, ben), crumbs(500), "Ben is made whole");
  assert.equal(crumbsOf(game, ana), crumbs(500) + ahead, "Ana keeps her profit");
  assert.equal(crumbsOf(game, cat), crumbs(495), "the starter is not returned");
  assert.equal(balance(game.db, market(game, id).account_id), 0);
  const [seen] = cancellations(game, admin);
  assert.deepEqual([seen!.cancelledBy, seen!.reason, seen!.cost], ["cat", "the match was called off", ahead - crumbs(5)]);
});

test("a fine goes to the Bakery, and only an admin can give one", () => {
  const { game, add, admin } = newGame();
  const ana = add("ana");
  assert.throws(() => fine(game, ana, admin, crumbs(50), "revenge"), /admin/);
  assert.throws(() => fine(game, admin, ana, crumbs(50), " "), /what the fine is for/);
  assert.throws(() => fine(game, admin, ana, crumbs(501), "too much"), /only 500/);
  fine(game, admin, ana, crumbs(50), "cancelling every market she was losing");
  assert.equal(crumbsOf(game, ana), crumbs(450));
  assert.equal(bakery(game).crumbs, crumbs(50));
});

test("the reports: investments, loaves, trades and recent closes", () => {
  const { game, clock, add, open, admin } = newGame();
  const [ana, ben] = [add("ana"), add("ben")];
  const id = open(admin, { options: ["Red", "Green", "Blue"], title: "Which wins?" });
  back(game, ana, id, 0, crumbs(20));
  back(game, ben, id, 2, crumbs(40));
  const [mine] = investments(game, ana);
  assert.deepEqual([mine!.option, mine!.stake, mine!.returnsIfTrue], ["Red", 2000, holdings(game, id, ana)[0]!.shares]);
  assert.ok(mine!.value < 2000, "Ben's bet pushed Red down");
  const loaves = leaderboard(game);
  assert.equal(loaves.find((l) => l.playerId === ana)!.loaf, crumbs(480) + mine!.value);
  assert.deepEqual(loaves.slice(-2).map((l) => [l.username, l.crumbs]), [["ana", crumbs(480)], ["ben", crumbs(460)]], "ranked by crumbs in hand");
  assert.deepEqual(trades(game, id).map((t) => [t.username, t.kind, t.option]), [["ben", "back", "Blue"], ["ana", "back", "Red"]]);
  resolve(game, admin, id, 2);
  const [closed] = recentCloses(game);
  assert.deepEqual([closed!.winner, closed!.winners[0]!.username, closed!.losers[0]!.username, closed!.losers[0]!.profit], ["Blue", "ben", "ana", -2000]);
  assert.equal(pastInvestments(game, ana)[0]!.profit, -2000);
  assert.deepEqual(investments(game, ana), []);
  clock.time += 31 * DAY;
  assert.deepEqual(recentCloses(game), [], "they time off");
});

test("the newest markets come first, whenever they close", () => {
  const { game, clock, add, open, admin } = newGame();
  const ana = add("ana");
  const first = open(admin, { closesAt: clock.time + DAY });
  clock.time += HOUR;
  const second = open(admin);
  const third = open(admin, { closesAt: clock.time + WEEK });
  clock.time += HOUR;
  const fourth = open(admin, { closesAt: clock.time + HOUR });
  const listed = () => openMarkets(game).map((m) => m.id);
  assert.deepEqual(listed(), [fourth, third, second, first], "two made at the same moment go by number");
  for (const id of [second, fourth, first]) back(game, ana, id, YES, crumbs(5));
  assert.deepEqual(listed(), [fourth, third, second, first], "a bet doesn't move a market");
  assert.deepEqual(investments(game, ana).map((i) => i.marketId), [fourth, second, first]);
  cancel(game, admin, third, "Asked twice");
  assert.deepEqual(listed(), [fourth, second, first]);
});

test("markets are checked, and history can't be rewritten", () => {
  const { game, clock, add, open } = newGame();
  const ana = add("ana");
  assert.throws(() => open(ana, { options: ["Yes"] }), /at least 2/);
  assert.throws(() => open(ana, { options: ["Yes", " yes "] }), /the same/);
  assert.throws(() => open(ana, { closesAt: clock.time }), /in the future/);
  assert.throws(() => createMarket(game, ana, { title: " ", options: ["a", "b"] }), /title/);
  open(ana);
  assert.throws(() => game.db.run("UPDATE ledger SET amount = 1"), /append-only/);
  assert.throws(() => game.db.run("DELETE FROM ledger"), /append-only/);
});
