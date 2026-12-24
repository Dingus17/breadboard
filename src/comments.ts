import type { Game } from "./db.ts";
import { market } from "./markets.ts";
import { RuleError } from "./rules.ts";

export interface Comment {
  username: string;
  body: string;
  at: number;
}

export function comment(game: Game, playerId: number, marketId: number, input: string): void {
  const body = input.trim();
  if (!body || body.length > 1000) throw new RuleError("A comment is 1 to 1000 characters.");
  market(game, marketId);
  game.db.run("INSERT INTO comments (market_id, player_id, body, at) VALUES (?, ?, ?, ?)", marketId, playerId, body, game.now());
}

/** Newest first. */
export const comments = ({ db }: Game, marketId: number): Comment[] =>
  db.all<Comment>(
    `SELECT p.username, c.body, c.at FROM comments c JOIN players p ON p.id = c.player_id
     WHERE c.market_id = ? ORDER BY c.id DESC`,
    marketId,
  );
