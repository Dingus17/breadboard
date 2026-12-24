import { randomInt } from "node:crypto";
import type { Game } from "./db.ts";
import { BAKERY, OVEN, balance, move, openAccount } from "./ledger.ts";
import { tidy } from "./options.ts";
import { RULES, RuleError, WEEK } from "./rules.ts";

export interface Player {
  id: number;
  account_id: number;
  email: string;
  username: string;
  joined_at: number;
}

const FIRST = ["Crusty", "Toasted", "Buttery", "Seeded", "Proven", "Stale", "Golden", "Floury", "Rustic", "Sticky"];
const SECOND = ["Bagel", "Baguette", "Bap", "Brioche", "Bloomer", "Crumpet", "Focaccia", "Muffin", "Pretzel", "Sourdough"];

export function player({ db }: Game, id: number): Player {
  const found = db.get<Player>("SELECT * FROM players WHERE id = ?", id);
  if (!found) throw new RuleError("No such player.");
  return found;
}

export const isAdmin = (game: Game, id: number): boolean =>
  game.admins.some((email) => email.toLowerCase() === player(game, id).email.toLowerCase());

export function requireAdmin(game: Game, id: number): void {
  if (!isAdmin(game, id)) throw new RuleError("Only an admin can do that.");
}

/** The player with this email. The first time, they get a name and their crumbs. */
export function join(game: Game, email: string): Player {
  const { db, now } = game;
  return db.atomic(() => {
    const known = db.get<Player>("SELECT * FROM players WHERE email = ?", email);
    if (known) return known;
    let username: string;
    do {
      username = `${FIRST[randomInt(FIRST.length)]} ${SECOND[randomInt(SECOND.length)]} ${randomInt(1000)}`;
    } while (db.get("SELECT 1 FROM players WHERE username = ?", username));
    const account = openAccount(db, "player");
    const id = db.run(
      "INSERT INTO players (account_id, email, username, joined_at) VALUES (?, ?, ?, ?)",
      account, email, username, now(),
    );
    move(game, { from: OVEN, to: account, amount: RULES.startingCrumbs, reason: "start" });
    return player(game, id);
  });
}

export function setUsername(game: Game, id: number, input: string): string {
  const username = tidy(input);
  // Plain letters only, so nobody can pass as a friend with a lookalike letter.
  if (!/^[A-Za-z0-9][A-Za-z0-9 _-]{1,23}$/.test(username)) {
    throw new RuleError("Names are 2 to 24 letters, numbers, spaces, - or _.");
  }
  return game.db.atomic(() => {
    if (game.db.get("SELECT 1 FROM players WHERE username = ? AND id <> ?", username, id)) {
      throw new RuleError("Someone already has that name.");
    }
    game.db.run("UPDATE players SET username = ? WHERE id = ?", username, id);
    return username;
  });
}

/** When this player can next claim: a week after the last one, or after joining. */
export function nextCrumbdump(game: Game, id: number): number {
  const { account_id, joined_at } = player(game, id);
  const { last } = game.db.get<{ last: number | null }>(
    "SELECT MAX(at) AS last FROM ledger WHERE to_account = ? AND reason = 'crumbdump'", account_id,
  )!;
  return (last ?? joined_at) + WEEK;
}

export function crumbdump(game: Game, id: number): void {
  game.db.atomic(() => {
    if (game.now() < nextCrumbdump(game, id)) throw new RuleError("Your next crumbdump isn't ready yet.");
    move(game, { from: OVEN, to: player(game, id).account_id, amount: RULES.crumbdump, reason: "crumbdump" });
  });
}

/** An admin takes crumbs for bad behaviour. They go to the Bakery. */
export function fine(game: Game, adminId: number, id: number, amount: number, reason: string): void {
  requireAdmin(game, adminId);
  const note = tidy(reason);
  if (!note) throw new RuleError("Say what the fine is for.");
  if (!Number.isInteger(amount) || amount <= 0) throw new RuleError("A fine must be more than nothing.");
  game.db.atomic(() => move(game, { from: player(game, id).account_id, to: BAKERY, amount, reason: "fine", note }));
}

export const crumbsOf = (game: Game, id: number): number => balance(game.db, player(game, id).account_id);
