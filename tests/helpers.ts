import { Db, type Game } from "../src/db.ts";
import { createMarket, type NewMarket } from "../src/markets.ts";
import { join, setUsername } from "../src/players.ts";

export const YES = 0;
export const NO = 1;

/** A new game in memory, with a clock the test can move. */
export function newGame() {
  const clock = { time: Date.UTC(2027, 0, 1) };
  const game: Game = { db: new Db(), now: () => clock.time, admins: ["admin@test"] };
  const add = (name: string): number => {
    const { id } = join(game, `${name}@test`);
    setUsername(game, id, name);
    return id;
  };
  const open = (creator: number, extra: Partial<NewMarket> = {}): number =>
    createMarket(game, creator, { title: "Will it rise?", options: ["Yes", "No"], ...extra });
  return { game, clock, add, open, admin: add("admin") };
}
