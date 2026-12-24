// A game saved by an older version has to open in this one with nothing lost.
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join as path } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { test } from "node:test";
import { Db, type Game } from "../src/db.ts";
import { createMarket, market } from "../src/markets.ts";

test("a version 1 database is upgraded once, and its house markets turn golden", (t) => {
  const folder = mkdtempSync(path(tmpdir(), "upgrade-"));
  t.after(() => rmSync(folder, { recursive: true }));
  const file = path(folder, "game.db");
  const old = new DatabaseSync(file);
  old.exec(readFileSync(new URL("../src/schema.sql", import.meta.url), "utf8"));
  old.exec(`PRAGMA user_version = 1;
    INSERT INTO accounts (id, kind) VALUES (3, 'player'), (4, 'pot'), (5, 'pot');
    INSERT INTO players VALUES (1, 3, 'admin@test', 'Boss', 0);
    INSERT INTO markets (id, account_id, creator_id, title, description, creator_starter, house_starter, depth, created_at)
      VALUES (1, 4, 1, 'House', '', 0, 2500, 3600, 0), (2, 5, 1, 'Own', '', 500, 2000, 3600, 0);
    INSERT INTO options (market_id, idx, label) VALUES (1, 0, 'a'), (1, 1, 'b'), (2, 0, 'a'), (2, 1, 'b');`);
  old.close();
  for (const time of ["first", "second"]) {
    const game: Game = { db: new Db(file), now: Date.now, admins: ["admin@test"] };
    assert.deepEqual([market(game, 1).golden, market(game, 2).golden], [1, 0], `${time} opening`);
    assert.equal(market(game, 1).title, "House");
    createMarket(game, 1, { title: "Another", options: ["a", "b"], house: true, golden: false });
    game.db.close();
  }
});
