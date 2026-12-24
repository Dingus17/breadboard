// The only file that moves crumbs.

import type { Db, Game } from "./db.ts";
import { RuleError, show } from "./rules.ts";

export const OVEN = 1;
export const BAKERY = 2;

export type Reason =
  | "start" | "crumbdump" | "starter" | "back" | "cash_out" | "payout"
  | "refund" | "cover" | "leftover" | "fine";

export interface Move {
  from: number;
  to: number;
  amount: number;
  reason: Reason;
  marketId?: number;
  note?: string;
}

export function openAccount(db: Db, kind: "player" | "pot"): number {
  return db.run("INSERT INTO accounts (kind) VALUES (?)", kind);
}

export function balance(db: Db, account: number): number {
  return db.get<{ total: number }>(
    `SELECT (SELECT COALESCE(SUM(amount), 0) FROM ledger WHERE to_account = ?1)
          - (SELECT COALESCE(SUM(amount), 0) FROM ledger WHERE from_account = ?1) AS total`,
    account,
  )!.total;
}

/**
 * Moves crumbs between two accounts. Players and pots can't go below zero; the
 * oven and the Bakery can.
 */
export function move({ db, now }: Game, m: Move): void {
  if (m.amount === 0) return;
  if (m.from !== OVEN && m.from !== BAKERY) {
    const has = balance(db, m.from);
    if (m.amount > has) {
      const { kind } = db.get<{ kind: string }>("SELECT kind FROM accounts WHERE id = ?", m.from)!;
      if (kind === "player") throw new RuleError(`That takes ${show(m.amount)} crumbs and there are only ${show(has)}.`);
      throw new Error(`pot ${m.from} holds ${has} and was asked for ${m.amount}`);
    }
  }
  db.run(
    "INSERT INTO ledger (from_account, to_account, amount, reason, market_id, note, at) VALUES (?, ?, ?, ?, ?, ?, ?)",
    m.from, m.to, m.amount, m.reason, m.marketId ?? null, m.note ?? null, now(),
  );
}
