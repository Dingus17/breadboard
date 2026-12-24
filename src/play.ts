// A terminal version for trying the rules out: npm run play
// It keeps nothing, and you can be anyone and skip through time.

import { createInterface } from "node:readline";
import { Db, type Game } from "./db.ts";
import * as markets from "./markets.ts";
import { matchOption } from "./options.ts";
import * as players from "./players.ts";
import * as reports from "./reports.ts";
import { CANCEL_WARNING, DAY, HOUR, RuleError, crumbs, show } from "./rules.ts";

const HELP = `
  as <name>                          become a player (admin is the admin)
  new <title> | <options> | <time>   open a market:  new Will it rain? | Yes, No | 2d
  new <title> | <options> | <time> | <starter>       with a bigger starter, for calmer odds
  house <title> | <options> | <time> | <starter>     as admin, free and paid for by the Bakery
  markets                            what is open
  market <id>                        one market, with its trades
  quote <id> <option> <crumbs>       see a bet without making it
  back <id> <option> <crumbs>        back <id> yes 20
  cashout <id> <option> <percent>    cashout <id> yes 50
  resolve <id> <option>              pick the winner
  cancel <id>                        read the warning, then: cancel <id> <reason>
  me, board, closes, bakery          investments, biggest loaves, results, the house
  dump                               claim your crumbdump
  skip <time>                        skip 7d, or skip 3h
  reviews, reject <id>, cancellations, fine <name> <crumbs> <reason>     as admin
  quit`;

let time = Date.now();
const game: Game = { db: new Db(), now: () => time, admins: ["admin@play"] };
let me = 0;

const pct = (p: number) => `${(p * 100).toFixed(1)}%`;
const when = (at: number) => new Date(at).toLocaleString("en-GB", { dateStyle: "medium", timeStyle: "short" });
const signed = (n: number) => (n > 0 ? `+${show(n)}` : show(n));
const oddsLine = (m: markets.Market) => m.labels.map((label, i) => `${label} ${pct(m.odds[i]!)}`).join("  ");

function duration(text: string): number {
  const [, n, unit] = /^(\d+)\s*([hd])$/.exec(text.trim()) ?? [];
  if (!n) throw new RuleError("Write a time as 3h or 2d.");
  return Number(n) * (unit === "h" ? HOUR : DAY);
}

function become(name: string): void {
  const { id } = players.join(game, `${name.toLowerCase().replace(/\s+/g, ".")}@play`);
  players.setUsername(game, id, name);
  me = id;
}

/** "3 real madrid 20" -> the market, the option's position and the last word. */
function pick(rest: string, lastIsNumber = true) {
  const words = rest.split(/\s+/);
  const id = Number(words.shift());
  const last = lastIsNumber ? Number(words.pop()?.replace("%", "")) : 0;
  const option = matchOption(markets.market(game, id).labels, words.join(" "));
  return { id, option, last };
}

function printMarket(m: markets.Market): void {
  const state = m.status !== "open" ? m.status : !m.trading ? "closed, waiting for a result" : m.closes_at ? `closes ${when(m.closes_at)}` : "no closing time";
  console.log(`  #${m.id} ${m.title}   ${oddsLine(m)}   (${state})`);
}

function openMarket(rest: string, house: boolean): void {
  const [title = "", options = "", closes, starter] = rest.split("|").map((s) => s.trim());
  const id = markets.createMarket(game, me, {
    title,
    house,
    options: options.split(","),
    ...(closes ? { closesAt: time + duration(closes) } : {}),
    ...(starter ? { starter: crumbs(Number(starter)) } : {}),
  });
  const m = markets.market(game, id);
  printMarket(m);
  console.log(`  Starter: you put in ${show(m.creator_starter)} and the Bakery added ${show(m.house_starter)}.`);
}

const commands: Record<string, (rest: string) => void> = {
  help: () => console.log(HELP),
  as: become,
  new: (rest) => openMarket(rest, false),
  house: (rest) => openMarket(rest, true),
  markets: () => reports.openMarkets(game).forEach(printMarket),
  market(rest) {
    const m = markets.market(game, Number(rest));
    printMarket(m);
    if (m.proposed_option !== null && m.status === "review") console.log(`  The creator says ${m.labels[m.proposed_option]} won.`);
    for (const t of reports.trades(game, m.id)) {
      console.log(`    ${t.username} ${t.kind === "back" ? "backed" : "cashed out of"} ${t.option} for ${show(t.amount)}, moving it to ${pct(t.odds_after)}`);
    }
  },
  quote(rest) {
    const { id, option, last } = pick(rest);
    const q = markets.quoteBack(game, id, option, crumbs(last));
    console.log(`  Returns ${show(q.returns)} if true, and moves it to ${pct(q.oddsAfter[option]!)}.`);
  },
  back(rest) {
    const { id, option, last } = pick(rest);
    console.log(`  Backed. Returns ${show(markets.back(game, me, id, option, crumbs(last)).returns)} if true.`);
    printMarket(markets.market(game, id));
  },
  cashout(rest) {
    const { id, option, last } = pick(rest);
    console.log(`  Cashed out for ${show(markets.cashOut(game, me, id, option, last).returns)}.`);
    printMarket(markets.market(game, id));
  },
  resolve(rest) {
    const { id, option } = pick(rest, false);
    if (markets.resolve(game, me, id, option) === "review") console.log("  You have a stake in this market, so an admin has to confirm it.");
    else commands.closes!("");
  },
  cancel(rest) {
    const [id, ...reason] = rest.split(" ");
    if (reason.length === 0) return console.log(`  ${CANCEL_WARNING}\n  To go ahead: cancel ${id || "<id>"} <reason>`);
    markets.cancel(game, me, Number(id), reason.join(" "));
    commands.closes!("");
  },
  me() {
    for (const i of reports.investments(game, me)) {
      console.log(`  #${i.marketId} ${i.title}   ${i.option}: staked ${show(i.stake)}, worth ${show(i.value)} now, returns ${show(i.returnsIfTrue)} if true`);
    }
    for (const p of reports.pastInvestments(game, me)) console.log(`  #${p.marketId} ${p.title}   ${p.status}: ${signed(p.profit)}`);
    console.log(`  Next crumbdump: ${when(players.nextCrumbdump(game, me))}. Markets the Bakery will still back this week: ${markets.houseMarketsLeft(game, me)}.`);
  },
  board() {
    reports.leaderboard(game).forEach((l, i) => console.log(`  ${i + 1}. ${l.username}  ${show(l.loaf)}  (${show(l.crumbs)} in hand, ${show(l.invested)} invested)`));
    commands.bakery!("");
  },
  bakery() {
    const b = reports.bakery(game);
    console.log(`  The Bakery: ${show(b.crumbs)}, with ${show(b.inStarters)} out in starters`);
  },
  closes() {
    for (const c of reports.recentCloses(game)) {
      console.log(`  #${c.marketId} ${c.title}   ${c.winner ?? `cancelled: ${c.cancelReason}`}`);
      for (const r of [...c.winners, ...c.losers.toReversed()]) console.log(`    ${r.username} ${signed(r.profit)}`);
    }
  },
  dump() {
    players.crumbdump(game, me);
    console.log("  100 crumbs, fresh from the oven.");
  },
  skip(rest) {
    time += duration(rest);
    console.log(`  It is now ${when(time)}.`);
  },
  reviews: () => reports.waitingForReview(game, me).forEach((m) => commands.market!(String(m.id))),
  reject: (rest) => markets.rejectResult(game, me, Number(rest)),
  cancellations() {
    for (const c of reports.cancellations(game, me)) console.log(`  #${c.marketId} ${c.title}   ${c.cancelledBy}: ${c.reason}   (cost the Bakery ${show(c.cost)})`);
  },
  fine(rest) {
    const [name = "", amount, ...reason] = rest.split(" ");
    const target = game.db.get<{ id: number }>("SELECT id FROM players WHERE username = ?", name);
    if (!target) throw new RuleError("No such player.");
    players.fine(game, me, target.id, crumbs(Number(amount)), reason.join(" "));
  },
};

become("admin");
console.log(`Breadboard, in the terminal. Nothing is saved.\n${HELP}\n`);
const input = createInterface({ input: process.stdin, output: process.stdout });
const prompt = () => {
  input.setPrompt(`${players.player(game, me).username} (${show(players.crumbsOf(game, me))})> `);
  input.prompt();
};
input.on("line", (line) => {
  const [, name = "", rest = ""] = /^\s*(\S*)\s*(.*?)\s*$/.exec(line)!;
  if (name === "quit") return input.close();
  try {
    if (name && Object.hasOwn(commands, name)) commands[name]!(rest);
    else if (name) console.log("  Type help to see what you can do.");
  } catch (error) {
    if (!(error instanceof RuleError)) throw error;
    console.log(`  ${error.message}`);
  }
  prompt();
});
prompt();
