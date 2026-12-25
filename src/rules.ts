// Every number that shapes the game. Change the economy here and nowhere else.
//
// Crumbs are stored as whole hundredths, so 1 crumb is 100. Whole numbers add
// up exactly, which decimals on a computer do not.

export const crumbs = (n: number): number => Math.round(n * 100);

export const RULES = {
  startingCrumbs: crumbs(500),
  crumbdump: crumbs(100),
  minBet: crumbs(1),

  // A market's starter is what is in its pot before anyone bets. It decides how
  // far each bet moves the odds.
  /** The least a player puts in to open a market. They can choose to put in more. */
  minStarter: crumbs(5),
  /** What the Bakery adds to a player's market, and how many it backs a week. */
  houseStarter: crumbs(95),
  houseMarketsPerWeek: 4,
  /** What the Bakery puts in a house market, unless the admin picks an amount. */
  houseMarketStarter: crumbs(200),

  /** How long a finished market stays in the histories. */
  historyDays: 30,
};

/** Shown before anyone cancels a market. */
export const CANCEL_WARNING =
  "Cancelling a market can be abused, and doing so is against the spirit of the game. " +
  "Please only cancel if there is a good reason to. Admins see every cancellation and its reason, and abuse will be fined.";

export const HOUR = 60 * 60 * 1000;
export const DAY = 24 * HOUR;
export const WEEK = 7 * DAY;

/** 1250 -> "12.5" */
export const show = (hundredths: number): string => String(hundredths / 100);

/** A rule said no. The message is written for the player. */
export class RuleError extends Error {}
