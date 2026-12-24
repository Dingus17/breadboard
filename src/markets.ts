// Opening a market, betting in it, and ending it.

import type { Game } from "./db.ts";
import { BAKERY, balance, move, openAccount } from "./ledger.ts";
import { type Book, depthFor, moved, odds, sharesFor, valueOf } from "./odds.ts";
import { checkOptions, tidy } from "./options.ts";
import { isAdmin, player, requireAdmin } from "./players.ts";
import { RULES, RuleError, WEEK, show } from "./rules.ts";

export interface MarketRow {
  id: number;
  account_id: number;
  creator_id: number;
  title: string;
  description: string;
  status: "open" | "review" | "resolved" | "cancelled";
  creator_starter: number;
  house_starter: number;
  /** 1 if it stands out with a golden border. */
  golden: number;
  depth: number;
  created_at: number;
  closes_at: number | null;
  proposed_option: number | null;
  winning_option: number | null;
  ended_at: number | null;
  ended_by: number | null;
  cancel_reason: string | null;
}

export interface Market extends MarketRow {
  labels: string[];
  book: Book;
  odds: number[];
  /** False once it closes, and while an admin is checking the result. */
  trading: boolean;
}

export interface Holding {
  option_idx: number;
  shares: number;
  stake: number;
}

export function market({ db, now }: Game, id: number): Market {
  const row = db.get<MarketRow>("SELECT * FROM markets WHERE id = ?", id);
  if (!row) throw new RuleError("No such market.");
  const options = db.all<{ label: string; shares: number }>(
    "SELECT label, shares FROM options WHERE market_id = ? ORDER BY idx", id,
  );
  const book = { shares: options.map((o) => o.shares), depth: row.depth };
  return {
    ...row,
    labels: options.map((o) => o.label),
    book,
    odds: odds(book),
    trading: row.status === "open" && (row.closes_at === null || now() < row.closes_at),
  };
}

export function holdings({ db }: Game, marketId: number, playerId: number): Holding[] {
  return db.all<Holding>(
    `SELECT option_idx, shares, stake FROM holdings
     WHERE market_id = ? AND player_id = ? AND shares > 0 ORDER BY option_idx`,
    marketId, playerId,
  );
}

// ---- opening -----------------------------------------------------------------

/** How many more of this player's markets the Bakery will back this week. */
export function houseMarketsLeft({ db, now }: Game, playerId: number): number {
  // Cancelled ones count too, or cancelling would win the allowance back. House
  // markets don't: their creator paid nothing.
  const { used } = db.get<{ used: number }>(
    "SELECT COUNT(*) AS used FROM markets WHERE creator_id = ? AND creator_starter > 0 AND house_starter > 0 AND created_at > ?",
    playerId, now() - WEEK,
  )!;
  return Math.max(0, RULES.houseMarketsPerWeek - used);
}

export interface NewMarket {
  title: string;
  description?: string;
  options: string[];
  closesAt?: number;
  /**
   * What goes in the pot to begin with. The creator pays it, and the Bakery may
   * add to it. In a house market the Bakery pays it all. Nobody gets it back.
   */
  starter?: number;
  /** Admins only: a house market, free to open. */
  house?: boolean;
  /** Whether a house market gets the golden border. It does unless this is false. */
  golden?: boolean;
}

export function createMarket(game: Game, creatorId: number, input: NewMarket): number {
  const { db, now } = game;
  const title = tidy(input.title);
  if (title.length < 3 || title.length > 140) throw new RuleError("A title is 3 to 140 characters.");
  const description = (input.description ?? "").trim();
  if (description.length > 2000) throw new RuleError("A description is at most 2000 characters.");
  const labels = checkOptions(input.options);
  const closesAt = input.closesAt ?? null;
  if (closesAt !== null && !(closesAt > now())) throw new RuleError("The closing time has to be in the future.");

  return db.atomic(() => {
    const creator = player(game, creatorId);
    const isHouse = input.house === true;
    if (isHouse) requireAdmin(game, creatorId);
    const starter = input.starter ?? (isHouse ? RULES.houseMarketStarter : RULES.minStarter);
    if (!Number.isInteger(starter) || starter < RULES.minStarter) {
      throw new RuleError(`A starter is at least ${show(RULES.minStarter)} crumbs.`);
    }
    const own = isHouse ? 0 : starter;
    const house = isHouse ? starter : houseMarketsLeft(game, creatorId) > 0 ? RULES.houseStarter : 0;
    const pot = openAccount(db, "pot");
    const id = db.run(
      `INSERT INTO markets (account_id, creator_id, title, description, creator_starter, house_starter, golden, depth, created_at, closes_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      pot, creatorId, title, description, own, house, Number(isHouse && input.golden !== false), depthFor(own + house, labels.length), now(), closesAt,
    );
    labels.forEach((label, idx) => db.run("INSERT INTO options (market_id, idx, label) VALUES (?, ?, ?)", id, idx, label));
    move(game, { from: creator.account_id, to: pot, amount: own, reason: "starter", marketId: id });
    move(game, { from: BAKERY, to: pot, amount: house, reason: "starter", marketId: id });
    return id;
  });
}

// ---- betting -----------------------------------------------------------------

export interface Quote {
  shares: number;
  /** Backing: what comes back if it wins. Cashing out: what is paid now. */
  returns: number;
  oddsAfter: number[];
}

function tradingMarket(game: Game, id: number, option: number): Market {
  const m = market(game, id);
  if (m.labels[option] === undefined) throw new RuleError("No such option.");
  if (m.status === "review") throw new RuleError("Trading is paused while an admin checks the result.");
  if (!m.trading) throw new RuleError("This market has closed.");
  return m;
}

export function quoteBack(game: Game, marketId: number, option: number, amount: number): Quote {
  const { book } = tradingMarket(game, marketId, option);
  if (!Number.isInteger(amount) || amount < RULES.minBet) throw new RuleError("The smallest bet is 1 crumb.");
  const shares = sharesFor(book, option, amount);
  return { shares, returns: shares, oddsAfter: odds(moved(book, option, shares)) };
}

export function quoteCashOut(game: Game, playerId: number, marketId: number, option: number, percent: number): Quote {
  const { book, labels } = tradingMarket(game, marketId, option);
  if (!(percent > 0 && percent <= 100)) throw new RuleError("Cash out between 0 and 100 percent.");
  const held = holdings(game, marketId, playerId).find((h) => h.option_idx === option)?.shares ?? 0;
  if (held === 0) throw new RuleError("You have nothing on that option.");
  const shares = percent === 100 ? held : Math.floor((held * percent) / 100);
  const returns = valueOf(book, labels.map((_, i) => (i === option ? shares : 0)));
  if (returns === 0) throw new RuleError("That is worth less than a hundredth of a crumb right now.");
  return { shares, returns, oddsAfter: odds(moved(book, option, -shares)) };
}

/** The odds can move between seeing a quote and accepting it. */
function checkMinimum(quote: Quote, minReturns: number | undefined): void {
  if (minReturns !== undefined && quote.returns < minReturns) {
    throw new RuleError("The odds moved while you were deciding. Have another look.");
  }
}

function record(game: Game, m: Market, playerId: number, option: number, kind: "back" | "cash_out", amount: number, q: Quote): void {
  const change = kind === "back" ? q.shares : -q.shares;
  game.db.run("UPDATE options SET shares = shares + ? WHERE market_id = ? AND idx = ?", change, m.id, option);
  game.db.run(
    `INSERT INTO trades (market_id, option_idx, player_id, kind, amount, shares, odds_after, at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    m.id, option, playerId, kind, amount, q.shares, q.oddsAfter[option]!, game.now(),
  );
  // The odds formula guarantees this. If it ever fails, undo the trade.
  const pot = balance(game.db, m.account_id);
  const owed = Math.max(...market(game, m.id).book.shares);
  if (pot < owed) throw new Error(`market ${m.id} holds ${pot} and could owe ${owed}`);
}

export function back(
  game: Game, playerId: number, marketId: number, option: number, amount: number, minReturns?: number,
): Quote {
  return game.db.atomic(() => {
    const m = tradingMarket(game, marketId, option);
    const quote = quoteBack(game, marketId, option, amount);
    checkMinimum(quote, minReturns);
    move(game, { from: player(game, playerId).account_id, to: m.account_id, amount, reason: "back", marketId });
    game.db.run(
      `INSERT INTO holdings (market_id, option_idx, player_id, shares, stake) VALUES (?, ?, ?, ?, ?)
       ON CONFLICT DO UPDATE SET shares = shares + excluded.shares, stake = stake + excluded.stake`,
      marketId, option, playerId, quote.shares, amount,
    );
    record(game, m, playerId, option, "back", amount, quote);
    return quote;
  });
}

export function cashOut(
  game: Game, playerId: number, marketId: number, option: number, percent: number, minReturns?: number,
): Quote {
  return game.db.atomic(() => {
    const m = tradingMarket(game, marketId, option);
    const quote = quoteCashOut(game, playerId, marketId, option, percent);
    checkMinimum(quote, minReturns);
    move(game, { from: m.account_id, to: player(game, playerId).account_id, amount: quote.returns, reason: "cash_out", marketId });
    const held = holdings(game, marketId, playerId).find((h) => h.option_idx === option)!;
    game.db.run(
      "UPDATE holdings SET shares = shares - ?, stake = stake - ? WHERE market_id = ? AND option_idx = ? AND player_id = ?",
      quote.shares, Math.round((held.stake * quote.shares) / held.shares), marketId, option, playerId,
    );
    record(game, m, playerId, option, "cash_out", quote.returns, quote);
    return quote;
  });
}

// ---- ending ------------------------------------------------------------------

function endingMarket(game: Game, playerId: number, marketId: number): Market {
  const m = market(game, marketId);
  if (m.status === "resolved" || m.status === "cancelled") throw new RuleError(`This market is already ${m.status}.`);
  if (isAdmin(game, playerId)) return m;
  if (m.creator_id !== playerId) throw new RuleError("Only the market's creator can do that.");
  if (m.status === "review") throw new RuleError("An admin is checking this market.");
  return m;
}

function sweepToBakery(game: Game, m: Market): void {
  move(game, { from: m.account_id, to: BAKERY, amount: balance(game.db, m.account_id), reason: "leftover", marketId: m.id });
}

/**
 * Picks the winner and pays out. If the creator has a stake, their choice waits
 * for an admin instead: the admin resolves it, with the same option or another.
 */
export function resolve(game: Game, playerId: number, marketId: number, option: number): "resolved" | "review" {
  const { db, now } = game;
  return db.atomic(() => {
    const m = endingMarket(game, playerId, marketId);
    if (m.labels[option] === undefined) throw new RuleError("No such option.");
    if (!isAdmin(game, playerId) && holdings(game, marketId, playerId).length > 0) {
      db.run("UPDATE markets SET status = 'review', proposed_option = ? WHERE id = ?", option, marketId);
      return "review";
    }
    const winners = db.all<{ account_id: number; shares: number }>(
      `SELECT p.account_id, h.shares FROM holdings h JOIN players p ON p.id = h.player_id
       WHERE h.market_id = ? AND h.option_idx = ? AND h.shares > 0`,
      marketId, option,
    );
    for (const w of winners) move(game, { from: m.account_id, to: w.account_id, amount: w.shares, reason: "payout", marketId });
    sweepToBakery(game, m);
    db.run(
      "UPDATE markets SET status = 'resolved', winning_option = ?, ended_at = ?, ended_by = ? WHERE id = ?",
      option, now(), playerId, marketId,
    );
    return "resolved";
  });
}

/** An admin disagrees with the creator's result: the market carries on. */
export function rejectResult(game: Game, adminId: number, marketId: number): void {
  requireAdmin(game, adminId);
  game.db.atomic(() => {
    if (market(game, marketId).status !== "review") throw new RuleError("This market isn't waiting for an admin.");
    game.db.run("UPDATE markets SET status = 'open', proposed_option = NULL WHERE id = ?", marketId);
  });
}

/**
 * Calls the market off. Everyone who is down in it gets that back; anyone who
 * already cashed out ahead keeps it. The starter pays for that first, then the
 * Bakery. The creator's starter is not returned.
 */
export function cancel(game: Game, playerId: number, marketId: number, reason: string): void {
  const { db, now } = game;
  const why = tidy(reason);
  if (why.length < 3 || why.length > 500) throw new RuleError("Say why you are cancelling, in 3 to 500 characters.");
  db.atomic(() => {
    const m = endingMarket(game, playerId, marketId);
    const down = results(game, marketId).filter((r) => r.profit < 0);
    const owed = down.reduce((sum, r) => sum - r.profit, 0);
    const gap = Math.max(0, owed - balance(db, m.account_id));
    move(game, { from: BAKERY, to: m.account_id, amount: gap, reason: "cover", marketId });
    for (const r of down) {
      move(game, { from: m.account_id, to: player(game, r.player_id).account_id, amount: -r.profit, reason: "refund", marketId });
    }
    sweepToBakery(game, m);
    db.run(
      "UPDATE markets SET status = 'cancelled', cancel_reason = ?, ended_at = ?, ended_by = ? WHERE id = ?",
      why, now(), playerId, marketId,
    );
  });
}

export interface Result {
  player_id: number;
  username: string;
  profit: number;
}

/** What each player has made or lost in a market so far, best first. */
export function results({ db }: Game, marketId: number): Result[] {
  return db.all<Result>(
    `SELECT p.id AS player_id, p.username,
            SUM(CASE WHEN l.to_account = p.account_id THEN l.amount ELSE -l.amount END) AS profit
     FROM ledger l JOIN players p ON p.account_id IN (l.from_account, l.to_account)
     WHERE l.market_id = ? AND l.reason <> 'starter'
     GROUP BY p.id ORDER BY profit DESC, p.username`,
    marketId,
  );
}
