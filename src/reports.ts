// Everything the pages will show. Nothing here changes anything.

import type { Game } from "./db.ts";
import { BAKERY, balance } from "./ledger.ts";
import { type Result, holdings, market, results } from "./markets.ts";
import { odds, valueOf } from "./odds.ts";
import { crumbsOf, player, requireAdmin } from "./players.ts";
import { DAY, RULES } from "./rules.ts";

const ids = (rows: { id: number }[]): number[] => rows.map((r) => r.id);

/** Markets that are not over, the newest first. */
export const openMarkets = (game: Game) =>
  ids(game.db.all("SELECT id FROM markets WHERE status IN ('open', 'review') ORDER BY created_at DESC, id DESC"))
    .map((id) => market(game, id));

export interface Investment {
  marketId: number;
  title: string;
  optionIdx: number;
  option: string;
  stake: number;
  /** What cashing out all of it would pay now. */
  value: number;
  returnsIfTrue: number;
}

export function investments(game: Game, playerId: number): Investment[] {
  return openMarkets(game).flatMap((m) =>
    holdings(game, m.id, playerId).map((h) => ({
      marketId: m.id,
      title: m.title,
      optionIdx: h.option_idx,
      option: m.labels[h.option_idx]!,
      stake: h.stake,
      value: valueOf(m.book, m.labels.map((_, i) => (i === h.option_idx ? h.shares : 0))),
      returnsIfTrue: h.shares,
    })),
  );
}

export interface Loaf {
  playerId: number;
  username: string;
  crumbs: number;
  invested: number;
  loaf: number;
}

/** Crumbs in hand, plus what cashing out everything would pay. */
export function loaf(game: Game, playerId: number, open = openMarkets(game)): Loaf {
  const crumbs = crumbsOf(game, playerId);
  const invested = open.reduce((sum, m) => {
    const held = m.labels.map(() => 0);
    for (const h of holdings(game, m.id, playerId)) held[h.option_idx] = h.shares;
    return sum + valueOf(m.book, held);
  }, 0);
  return { playerId, username: player(game, playerId).username, crumbs, invested, loaf: crumbs + invested };
}

/** Most crumbs in hand first, so odds moving in open markets never changes the order. */
export function leaderboard(game: Game): Loaf[] {
  const open = openMarkets(game);
  return ids(game.db.all("SELECT id FROM players"))
    .map((id) => loaf(game, id, open))
    .sort((a, b) => b.crumbs - a.crumbs || a.username.localeCompare(b.username));
}

/** The house: what it has, and what it has put into markets still running. */
export function bakery({ db }: Game): { crumbs: number; inStarters: number } {
  const { inStarters } = db.get<{ inStarters: number }>(
    "SELECT COALESCE(SUM(house_starter), 0) AS inStarters FROM markets WHERE status IN ('open', 'review')",
  )!;
  return { crumbs: balance(db, BAKERY), inStarters };
}

export interface Close {
  marketId: number;
  title: string;
  status: "resolved" | "cancelled";
  winner: string | null;
  cancelReason: string | null;
  endedAt: number;
  winners: Result[];
  losers: Result[];
}

/** Recently finished markets, newest first, with the top 5 winners and losers. */
export function recentCloses(game: Game): Close[] {
  const since = game.now() - RULES.historyDays * DAY;
  return ids(game.db.all("SELECT id FROM markets WHERE ended_at > ? ORDER BY ended_at DESC, id DESC", since)).map((id) => {
    const m = market(game, id);
    const all = results(game, id);
    return {
      marketId: id,
      title: m.title,
      status: m.status as Close["status"],
      winner: m.winning_option === null ? null : m.labels[m.winning_option]!,
      cancelReason: m.cancel_reason,
      endedAt: m.ended_at!,
      winners: all.filter((r) => r.profit > 0).slice(0, 5),
      losers: all.filter((r) => r.profit < 0).reverse().slice(0, 5),
    };
  });
}

/** The recently finished markets this player bet in, and how each went for them. */
export function pastInvestments(game: Game, playerId: number) {
  return recentCloses(game).flatMap(({ marketId, title, status, winner, endedAt }) => {
    const mine = results(game, marketId).find((r) => r.player_id === playerId);
    return mine ? [{ marketId, title, status, winner, endedAt, profit: mine.profit }] : [];
  });
}

export interface Trade {
  username: string;
  kind: "back" | "cash_out";
  option: string;
  amount: number;
  shares: number;
  odds_after: number;
  at: number;
}

export const trades = ({ db }: Game, marketId: number): Trade[] =>
  db.all<Trade>(
    `SELECT p.username, t.kind, o.label AS option, t.amount, t.shares, t.odds_after, t.at
     FROM trades t JOIN players p ON p.id = t.player_id
     JOIN options o ON o.market_id = t.market_id AND o.idx = t.option_idx
     WHERE t.market_id = ? ORDER BY t.id DESC`,
    marketId,
  );

/** Crumbs that have changed hands in a market, both ways. */
export const traded = ({ db }: Game, marketId: number): number =>
  db.get<{ total: number }>("SELECT COALESCE(SUM(amount), 0) AS total FROM trades WHERE market_id = ?", marketId)!.total;

export interface OddsAt {
  at: number;
  odds: number[];
}

/** The odds after each trade, from opening until now or the end. */
export function oddsHistory(game: Game, marketId: number): OddsAt[] {
  const m = market(game, marketId);
  const shares = m.labels.map(() => 0);
  const now = () => odds({ shares, depth: m.depth });
  const points = [{ at: m.created_at, odds: now() }];
  const moves = game.db.all<{ option_idx: number; kind: string; shares: number; at: number }>(
    "SELECT option_idx, kind, shares, at FROM trades WHERE market_id = ? ORDER BY id", marketId,
  );
  for (const t of moves) {
    shares[t.option_idx]! += t.kind === "back" ? t.shares : -t.shares;
    points.push({ at: t.at, odds: now() });
  }
  points.push({ at: m.ended_at ?? Math.min(game.now(), m.closes_at ?? Infinity), odds: now() });
  return points;
}

// ---- for the admin menu --------------------------------------------------------

export function waitingForReview(game: Game, adminId: number) {
  requireAdmin(game, adminId);
  return openMarkets(game).filter((m) => m.status === "review");
}

export interface Cancellation {
  marketId: number;
  title: string;
  cancelledBy: string;
  reason: string;
  /** What the Bakery lost on it: its starter and any cover, less what came back. */
  cost: number;
  at: number;
}

/** Every cancellation and what it cost the Bakery, to judge who deserves a fine. */
export function cancellations(game: Game, adminId: number): Cancellation[] {
  requireAdmin(game, adminId);
  return game.db.all<Cancellation>(
    `SELECT m.id AS marketId, m.title, p.username AS cancelledBy, m.cancel_reason AS reason, m.ended_at AS at,
            (SELECT COALESCE(SUM(CASE WHEN from_account = ?1 THEN amount ELSE -amount END), 0)
             FROM ledger WHERE market_id = m.id AND ?1 IN (from_account, to_account)) AS cost
     FROM markets m JOIN players p ON p.id = m.ended_by
     WHERE m.status = 'cancelled' ORDER BY m.ended_at DESC`,
    BAKERY,
  );
}
