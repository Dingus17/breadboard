-- Version 1 of the database. Amounts and shares are whole hundredths of a crumb.
-- Times are milliseconds since 1970.

-- Everywhere crumbs can be. Only the oven bakes new ones.
CREATE TABLE accounts (
  id   INTEGER PRIMARY KEY,
  kind TEXT NOT NULL CHECK (kind IN ('oven', 'bakery', 'player', 'pot'))
) STRICT;
INSERT INTO accounts (id, kind) VALUES (1, 'oven'), (2, 'bakery');

CREATE TABLE players (
  id         INTEGER PRIMARY KEY,
  account_id INTEGER NOT NULL UNIQUE REFERENCES accounts (id),
  email      TEXT    NOT NULL UNIQUE COLLATE NOCASE,   -- who they log in as; never shown to others
  username   TEXT    NOT NULL UNIQUE COLLATE NOCASE,
  joined_at  INTEGER NOT NULL
) STRICT;

CREATE TABLE markets (
  id              INTEGER PRIMARY KEY,
  account_id      INTEGER NOT NULL UNIQUE REFERENCES accounts (id),   -- its pot
  creator_id      INTEGER NOT NULL REFERENCES players (id),
  title           TEXT    NOT NULL,
  description     TEXT    NOT NULL,
  -- 'review': the creator holds a stake, so an admin has to confirm the winner.
  status          TEXT    NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'review', 'resolved', 'cancelled')),
  creator_starter INTEGER NOT NULL,
  house_starter   INTEGER NOT NULL,
  depth           REAL    NOT NULL,
  created_at      INTEGER NOT NULL,
  closes_at       INTEGER,              -- NULL: open until resolved
  proposed_option INTEGER,              -- the creator's choice, while in review
  winning_option  INTEGER,
  ended_at        INTEGER,
  ended_by        INTEGER REFERENCES players (id),
  cancel_reason   TEXT
) STRICT;

CREATE TABLE options (
  market_id INTEGER NOT NULL REFERENCES markets (id),
  idx       INTEGER NOT NULL,
  label     TEXT    NOT NULL,
  shares    INTEGER NOT NULL DEFAULT 0 CHECK (shares >= 0),
  PRIMARY KEY (market_id, idx)
) STRICT;

CREATE TABLE holdings (
  market_id  INTEGER NOT NULL,
  option_idx INTEGER NOT NULL,
  player_id  INTEGER NOT NULL REFERENCES players (id),
  shares     INTEGER NOT NULL CHECK (shares >= 0),
  stake      INTEGER NOT NULL CHECK (stake >= 0),   -- what the shares still held cost
  PRIMARY KEY (market_id, option_idx, player_id),
  FOREIGN KEY (market_id, option_idx) REFERENCES options (market_id, idx)
) STRICT;

CREATE TABLE trades (
  id         INTEGER PRIMARY KEY,
  market_id  INTEGER NOT NULL,
  option_idx INTEGER NOT NULL,
  player_id  INTEGER NOT NULL REFERENCES players (id),
  kind       TEXT    NOT NULL CHECK (kind IN ('back', 'cash_out')),
  amount     INTEGER NOT NULL,     -- crumbs paid in, or paid out
  shares     INTEGER NOT NULL,
  odds_after REAL    NOT NULL,     -- of the option traded
  at         INTEGER NOT NULL,
  FOREIGN KEY (market_id, option_idx) REFERENCES options (market_id, idx)
) STRICT;
CREATE INDEX trades_by_market ON trades (market_id);

CREATE TABLE comments (
  id        INTEGER PRIMARY KEY,
  market_id INTEGER NOT NULL REFERENCES markets (id),
  player_id INTEGER NOT NULL REFERENCES players (id),
  body      TEXT    NOT NULL,
  at        INTEGER NOT NULL
) STRICT;
CREATE INDEX comments_by_market ON comments (market_id);

-- The ledger. A row takes crumbs from one account and gives the same crumbs to
-- another, so crumbs cannot appear or vanish. Balances are never stored: they
-- are always added up from here.
CREATE TABLE ledger (
  id           INTEGER PRIMARY KEY,
  from_account INTEGER NOT NULL REFERENCES accounts (id),
  to_account   INTEGER NOT NULL REFERENCES accounts (id),
  amount       INTEGER NOT NULL CHECK (amount > 0),
  reason       TEXT    NOT NULL CHECK (reason IN (
                 'start', 'crumbdump',                       -- oven to player
                 'starter',                                  -- player or Bakery to pot
                 'back', 'cash_out',                         -- player and pot
                 'payout', 'refund',                         -- pot to player
                 'cover', 'leftover',                        -- Bakery and pot
                 'fine')),                                   -- player to Bakery
  market_id    INTEGER REFERENCES markets (id),
  note         TEXT,
  at           INTEGER NOT NULL,
  CHECK (from_account <> to_account)
) STRICT;
CREATE INDEX ledger_from ON ledger (from_account);
CREATE INDEX ledger_to ON ledger (to_account);
CREATE INDEX ledger_market ON ledger (market_id);

-- History cannot be rewritten, not even by a bug.
CREATE TRIGGER ledger_no_update BEFORE UPDATE ON ledger BEGIN SELECT RAISE(ABORT, 'the ledger is append-only'); END;
CREATE TRIGGER ledger_no_delete BEFORE DELETE ON ledger BEGIN SELECT RAISE(ABORT, 'the ledger is append-only'); END;
CREATE TRIGGER trades_no_update BEFORE UPDATE ON trades BEGIN SELECT RAISE(ABORT, 'trades are append-only'); END;
CREATE TRIGGER trades_no_delete BEFORE DELETE ON trades BEGIN SELECT RAISE(ABORT, 'trades are append-only'); END;
