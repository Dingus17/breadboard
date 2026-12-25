// What people see. Two words are the game's own: you BAKE crumbs into an option
// to back it, and take a SLICE to cash out.

import { comments } from "../comments.ts";
import type { Game } from "../db.ts";
import { type Market, type Result, holdings, houseMarketsLeft, market as load, results } from "../markets.ts";
import { valueOf } from "../odds.ts";
import { isAdmin, nextCrumbdump, player } from "../players.ts";
import * as reports from "../reports.ts";
import { CANCEL_WARNING, DAY, HOUR, RULES } from "../rules.ts";
import { DEV_PLAYERS } from "../demo.ts";
import { Html, html } from "./html.ts";

export interface Notice {
  text: string;
  bad?: boolean;
}

const DONE: Record<string, string> = {
  opened: "Your market is open.",
  baked: "Baked in.",
  sliced: "Sliced. The crumbs are yours.",
  resolved: "Resolved, and everyone is paid.",
  review: "Sent to an admin to confirm, because you have crumbs in this market.",
  rejected: "Sent back. The market is open again.",
  cancelled: "Cancelled, and everyone who was down has their crumbs back.",
  commented: "Comment added.",
  crumbdump: "Fresh crumbs, straight from the oven.",
  name: "Name changed.",
  fined: "Fined. The Bakery thanks them.",
};
export const done = (key: string | null): Notice | undefined =>
  key !== null && Object.hasOwn(DONE, key) ? { text: DONE[key]! } : undefined;

// ---- small pieces --------------------------------------------------------------

/** 1250 -> "12.50" and 1200 -> "12" */
const fmt = (amount: number): string =>
  (amount / 100).toLocaleString("en-GB", { minimumFractionDigits: amount % 100 === 0 ? 0 : 2 });
const typed = (amount: number): string => String(amount / 100);

/** Never rounds to a certainty while there is still some doubt. */
export function pct(p: number): string {
  if (p > 0 && p < 0.01) return "<1%";
  if (p < 1 && p > 0.99) return ">99%";
  return `${Math.round(p * 100)}%`;
}

const signed = (amount: number): Html =>
  html`<span class="${amount > 0 ? "up" : amount < 0 ? "down" : ""}">${amount > 0 ? "+" : amount < 0 ? "−" : ""}${fmt(Math.abs(amount))}</span>`;

function span(ms: number): string {
  const [n, unit] = ms >= 2 * DAY ? [ms / DAY, "day"] : ms >= HOUR ? [ms / HOUR, "hour"] : [ms / 60_000, "minute"];
  const count = Math.max(1, Math.round(n as number));
  return `${count} ${unit}${count === 1 ? "" : "s"}`;
}

/** "in 2 days" or "3 hours ago". The browser adds the exact local time on hover. */
function when(game: Game, at: number): Html {
  const away = at - game.now();
  return html`<time datetime="${new Date(at).toISOString()}">${away > 0 ? `in ${span(away)}` : `${span(-away)} ago`}</time>`;
}

function state(game: Game, m: Market): Html {
  if (m.status === "resolved") return html`Won by ${m.labels[m.winning_option!]}`;
  if (m.status === "cancelled") return html`Cancelled`;
  if (m.status === "review") return html`Paused for an admin`;
  if (!m.trading) return html`Closed, waiting for a result`;
  return m.closes_at === null ? html`No closing time` : html`Closes ${when(game, m.closes_at)}`;
}

const key = (i: number): Html => html`<i class="key c${i}"></i>`;

/** The odds as a loaf, cut into slices as wide as each option's chance. */
function loaf(m: Market): Html {
  let x = 4;
  const slices = m.odds.map((p, i) => {
    const width = p * 392;
    const slice = html`<rect class="c${i}" x="${x.toFixed(1)}" y="0" width="${Math.max(0, width - (i < m.odds.length - 1 ? 2.5 : 0)).toFixed(1)}" height="60"><title>${m.labels[i]} ${pct(p)}</title></rect>`;
    x += width;
    return slice;
  });
  const about = m.labels.map((label, i) => `${label} ${pct(m.odds[i]!)}`).join(", ");
  return html`<svg class="loaf" viewBox="0 0 400 60" role="img" aria-label="${about}">
    <clipPath id="loaf-${m.id}"><path d="M4 44C4 20 34 9 76 6Q200 -3 324 6C366 9 396 20 396 44Q396 58 380 58H20Q4 58 4 44Z"/></clipPath>
    <g clip-path="url(#loaf-${m.id})">${slices}<path class="scores" d="M82 24Q92 13 108 9M150 21Q160 10 176 6M218 21Q228 10 244 6M286 23Q296 12 312 8"/></g></svg>`;
}

const people = (list: Result[]): Html =>
  list.length === 0 ? html`<span class="quiet">Nobody</span>` : html`<ul class="people">${list.map((r) => html`<li>${r.username} ${signed(r.profit)}</li>`)}</ul>`;

/** A made-up player in npm run dev, who has no Cloudflare login to leave. */
const isDev = (game: Game, id: number): boolean => player(game, id).email.endsWith("@dev");

// ---- the frame -------------------------------------------------------------------

function layout(game: Game, me: number, title: string, notice: Notice | undefined, body: Html): Html {
  const { username, email } = player(game, me);
  const mine = reports.loaf(game, me);
  return html`<!doctype html>
<html lang="en-GB">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${title}</title>
<link rel="icon" href="/icon.svg" type="image/svg+xml">
<link rel="stylesheet" href="/style.css">
<script src="/app.js" defer></script>
</head>
<body>
<header class="bar"><div class="wide">
  <a class="brand" href="/"><img src="/icon.svg" alt="" width="34" height="34">Breadboard</a>
  <nav><a href="/investments">Investments</a></nav>
  <p class="me"><span>${username}</span> <strong>${fmt(mine.crumbs)}</strong><small> crumbs</small></p>
</div></header>
<main class="wide">
${notice && html`<p class="notice${notice.bad ? " bad" : ""}" role="${notice.bad ? "alert" : "status"}">${notice.text}</p>`}
${body}
</main>
${isDev(game, me) && html`<footer class="wide dev">Test game, playing as ${DEV_PLAYERS.map((name) => html` <button type="button" data-player="${name}"${email === `${name}@dev` ? html` aria-pressed="true"` : ""}>${name}</button>`)}</footer>`}
</body>
</html>`;
}

export const missing = (game: Game, me: number, text: string): Html =>
  layout(game, me, "Not found", undefined, html`<h1>${text}</h1><p><a href="/">Back to the markets</a></p>`);

// ---- the front page ----------------------------------------------------------------

const SHOWN = 4;

const special = (m: Market): Html | false =>
  m.golden === 1 && html`<p class="special">House special, starter ${fmt(m.house_starter)}</p>`;

function card(game: Game, m: Market): Html {
  const ranked = m.labels.map((label, i) => ({ label, i, p: m.odds[i]! }));
  if (ranked.length > SHOWN) ranked.sort((a, b) => b.p - a.p);
  return html`<li class="card${m.golden === 1 && " golden"}">
  ${special(m)}
  <h3><a href="/markets/${m.id}">${m.title}</a></h3>
  ${loaf(m)}
  <ul class="odds">${ranked.slice(0, SHOWN).map((o) => html`<li>${key(o.i)}<span>${o.label}</span><strong>${pct(o.p)}</strong></li>`)}</ul>
  <p class="foot"><span>${ranked.length > SHOWN && html`${ranked.length - SHOWN} more · `}${state(game, m)}</span><span>${fmt(reports.traded(game, m.id))} traded</span></p>
</li>`;
}

function newMarketForm(game: Game, me: number, form: URLSearchParams): Html {
  const left = houseMarketsLeft(game, me);
  const help = left > 0
    ? `You pay this, and the Bakery adds ${fmt(RULES.houseStarter)}. It will do that for ${left} more of your markets this week.`
    : "You pay this. The Bakery has backed all it will of yours this week, so a bigger starter helps.";
  return html`<details class="new"${form.has("title") && html` open`}>
  <summary class="button">Start a market</summary>
  <form method="post" action="/markets">
    <label class="full">What are we betting on?<input name="title" required minlength="3" maxlength="140" value="${form.get("title")}" placeholder="Will Ben be on time for dinner?"></label>
    <label>Options, one on each line<textarea name="options" rows="4" required>${form.get("options") ?? "Yes\nNo"}</textarea></label>
    <label>How it is decided<textarea name="description" rows="4" maxlength="2000" placeholder="What counts, and what doesn't">${form.get("description")}</textarea></label>
    <label>Closes, if it needs to<input type="datetime-local" name="closes" value="${form.get("closes")}"><input type="hidden" name="closesAt"></label>
    <label>Starter, in crumbs<input name="starter" inputmode="decimal" required value="${form.get("starter") ?? typed(RULES.minStarter)}"></label>
    ${isAdmin(game, me) && html`<label class="full check"><input type="checkbox" name="house" value="yes" data-starter="${typed(RULES.houseMarketStarter)}"${form.get("house") === "yes" && html` checked`}><span>House market<small>Free to open. The Bakery pays the whole starter, whatever amount you set above.</small></span></label>
    <label class="full check golden-choice"><input type="checkbox" name="golden" value="yes"${(!form.has("title") || form.get("golden") === "yes") && html` checked`}><span>Golden border<small>Marks it as a house special. Untick for an ordinary card.</small></span></label>`}
    <p class="full hint">The starter goes in the pot before anyone bets. A bigger one means calmer odds. <span class="pays">${help}</span> Nobody gets a starter back.</p>
    <p class="full"><button class="button">Open the market</button></p>
  </form>
</details>`;
}

function you(game: Game, me: number): Html {
  const mine = reports.loaf(game, me);
  const next = nextCrumbdump(game, me);
  return html`<section class="you">
  <h2>Your loaf</h2>
  <p class="big">${fmt(mine.loaf)}</p>
  <p class="quiet">${fmt(mine.crumbs)} in hand, <a href="/investments">${fmt(mine.invested)} invested</a></p>
  ${next <= game.now()
    ? html`<form method="post" action="/crumbdump"><button class="button">Claim your crumbdump: ${fmt(RULES.crumbdump)}</button></form>`
    : html`<p class="quiet">Next crumbdump ${when(game, next)}</p>`}
  <details><summary>Change your name</summary>
    <form method="post" action="/name" class="row"><input name="name" aria-label="New name" required minlength="2" maxlength="24" value="${player(game, me).username}"><button class="button plain">Save</button></form>
  </details>
  ${!isDev(game, me) && html`<p><a href="/cdn-cgi/access/logout">Log out</a></p>`}
</section>`;
}

function leaderboard(game: Game, me: number): Html {
  const bakery = reports.bakery(game);
  return html`<section>
  <h2>Most crumbs in hand</h2>
  <table class="board">
    <tbody>${reports.leaderboard(game).map((l, i) => html`<tr${l.playerId === me && html` class="mine"`}><td>${i + 1}</td><th scope="row">${l.username}</th><td>${fmt(l.crumbs)}${l.invested > 0 && html`<small>(+${fmt(l.invested)} in the oven)</small>`}</td></tr>`)}</tbody>
    <tfoot><tr><td></td><th scope="row">The Bakery</th><td>${signed(bakery.crumbs)}</td></tr></tfoot>
  </table>
</section>`;
}

function closes(game: Game): Html {
  const all = reports.recentCloses(game);
  const row = (c: reports.Close) => html`<tr>
    <td><a href="/markets/${c.marketId}">${c.title}</a><small>${when(game, c.endedAt)}</small></td>
    <td data-label="Result">${c.winner ?? html`Cancelled<small>${c.cancelReason}</small>`}</td>
    <td data-label="Rose">${people(c.winners)}</td><td data-label="Sank">${people(c.losers)}</td></tr>`;
  const table = (rows: reports.Close[]) => html`<table class="closes">
    <thead><tr><th>Market</th><th>Result</th><th>Rose</th><th>Sank</th></tr></thead><tbody>${rows.map(row)}</tbody></table>`;
  return html`<section class="closes-section">
  <h2>Out of the oven</h2>
  ${all.length === 0 ? html`<p class="quiet">Nothing has finished lately.</p>` : table(all.slice(0, 8))}
  ${all.length > 8 && html`<details><summary>${all.length - 8} more</summary>${table(all.slice(8))}</details>`}
</section>`;
}

function backOfHouse(game: Game, me: number): Html {
  const gone = reports.cancellations(game, me);
  return html`<section class="closes-section">
  <h2>Back of house</h2>
  <p class="quiet">Only admins see this. Markets waiting for you are listed at the top of the page.</p>
  <div class="split">
  <div><h3>Cancelled markets</h3>
  ${gone.length === 0 ? html`<p class="quiet">None so far.</p>` : html`<table><thead><tr><th>Market</th><th>By</th><th class="n">Cost the Bakery</th></tr></thead>
    <tbody>${gone.slice(0, 20).map((c) => html`<tr><td><a href="/markets/${c.marketId}">${c.title}</a><small>${c.reason}</small></td><td>${c.cancelledBy}</td><td class="n">${fmt(c.cost)}</td></tr>`)}</tbody></table>`}</div>
  <form method="post" action="/fine" class="stack"><h3>Fine someone</h3>
    <label>Who<select name="player">${reports.leaderboard(game).map((l) => html`<option value="${l.playerId}">${l.username} (${fmt(l.crumbs)} in hand)</option>`)}</select></label>
    <label>Crumbs<input name="crumbs" inputmode="decimal" required></label>
    <label>What for<input name="reason" required maxlength="200"></label>
    <button class="button plain">Fine them</button></form>
  </div>
</section>`;
}

const howItWorks = html`<details class="how"><summary>How it works</summary>
  <ul>
    <li><strong>Bake</strong> crumbs into an option to back it. What it returns if it wins is fixed there and then.</li>
    <li><strong>Slice</strong> some or all of it back out at the current odds, any time before the market closes.</li>
    <li>Baking into an option pushes its odds up and the others down. The more you put in at once, the worse the price.</li>
    <li>Winnings come from the people who were wrong, and from the market's starter.</li>
    <li>Everyone starts with ${fmt(RULES.startingCrumbs)} crumbs and can claim ${fmt(RULES.crumbdump)} a week.</li>
    <li>Insider knowledge is fair game. Keep the markets good-spirited.</li>
  </ul></details>`;

export function home(game: Game, me: number, notice?: Notice, form = new URLSearchParams()): Html {
  const open = reports.openMarkets(game);
  const waiting = isAdmin(game, me) ? open.filter((m) => m.status === "review") : [];
  return layout(game, me, "Breadboard", notice, html`
${waiting.map((m) => html`<p class="notice todo"><a href="/markets/${m.id}">${m.title}</a> needs you to confirm its result.</p>`)}
<div class="front">
  <section class="markets">
    <div class="head"><h1>Markets</h1>${newMarketForm(game, me, form)}</div>
    ${open.length === 0 ? html`<p class="quiet">The oven is empty. Start the first market.</p>` : html`<ul class="cards">${open.map((m) => card(game, m))}</ul>`}
  </section>
  <aside>${you(game, me)}${leaderboard(game, me)}${howItWorks}</aside>
</div>
${closes(game)}
${isAdmin(game, me) && backOfHouse(game, me)}`);
}

// ---- one market --------------------------------------------------------------------

function chart(game: Game, m: Market): Html {
  const points = reports.oddsHistory(game, m.id);
  const [start, end] = [points[0]!.at, points.at(-1)!.at];
  const x = (at: number) => (((at - start) / Math.max(1, end - start)) * 600).toFixed(1);
  const y = (p: number) => (200 - p * 200).toFixed(1);
  const lines = m.labels.map((_, i) => {
    const path = points.map((p, n) => (n === 0 ? `M0 ${y(p.odds[i]!)}` : `H${x(p.at)}V${y(p.odds[i]!)}`)).join("");
    return html`<path class="c${i}" d="${path}"/>`;
  });
  const data = JSON.stringify({ labels: m.labels, points: points.map((p) => [p.at, ...p.odds.map((o) => Math.round(o * 1000) / 10)]) });
  return html`<figure class="chart" data-chart="${data}">
  <figcaption>Odds since it opened</figcaption>
  <div class="plot"><svg viewBox="0 0 600 200" preserveAspectRatio="none" aria-hidden="true">
    ${[0, 50, 100, 150, 200].map((line) => html`<path class="grid" d="M0 ${line}H600"/>`)}${lines}</svg>
    <span class="tick top">100%</span><span class="tick middle">50%</span><span class="tick bottom">0%</span></div>
  <div class="ends"><span>${when(game, start)}</span><span>${m.trading ? "now" : when(game, end)}</span></div>
</figure>`;
}

const checked = (yes: boolean) => yes && html` checked`;

function bakeForm(m: Market, form: URLSearchParams): Html {
  const chosen = Number(form.get("option") ?? 0);
  return html`<form method="post" action="/markets/${m.id}/bake" class="stack" data-quote="bake">
  <h2>Bake</h2>
  <fieldset class="pick"><legend>Back an option</legend>${m.labels.map((label, i) => html`<label>${html`<input type="radio" name="option" value="${i}" required${checked(i === chosen)}>`}${key(i)}<span>${label}</span><strong>${pct(m.odds[i]!)}</strong></label>`)}</fieldset>
  <label>Crumbs<input name="crumbs" inputmode="decimal" autocomplete="off" required value="${form.get("crumbs") ?? "10"}"></label>
  <p class="quick">${[1, 5, 25, 50, 100].map((n) => html`<button type="button" data-amount="${n}">${n}</button>`)}</p>
  <input type="hidden" name="expected"><p class="quote" aria-live="polite"></p>
  <button class="button">Bake it in</button>
</form>`;
}

function sliceForm(game: Game, m: Market, me: number, form: URLSearchParams): Html | false {
  const held = holdings(game, m.id, me);
  if (held.length === 0) return false;
  const wanted = Number(form.get("option"));
  const chosen = held.some((h) => h.option_idx === wanted) ? wanted : held[0]!.option_idx;
  const share = form.get("percent") ?? "100";
  return html`<form method="post" action="/markets/${m.id}/slice" class="stack" data-quote="slice">
  <h2>Slice</h2>
  <fieldset class="pick"><legend>Cash out what you have in</legend>${held.map((h) => html`<label><input type="radio" name="option" value="${h.option_idx}" required${checked(h.option_idx === chosen)}>${key(h.option_idx)}<span>${m.labels[h.option_idx]}<small>${fmt(h.stake)} in, returns ${fmt(h.shares)} if it wins</small></span><strong title="Worth now">${fmt(valueOf(m.book, m.labels.map((_, i) => (i === h.option_idx ? h.shares : 0))))}</strong></label>`)}</fieldset>
  <fieldset class="shares"><legend>How much</legend>${[10, 25, 50, 75, 100].map((n) => html`<label><input type="radio" name="percent" value="${n}"${checked(String(n) === share)}><span>${n}%</span></label>`)}
  <label class="custom"><input name="custom" inputmode="decimal" autocomplete="off" aria-label="Another percentage" placeholder="Other" value="${form.get("custom")}">%</label></fieldset>
  <input type="hidden" name="expected"><p class="quote" aria-live="polite"></p>
  <button class="button plain">Take the slice</button>
</form>`;
}

function endForms(game: Game, m: Market, me: number): Html | false {
  const admin = isAdmin(game, me);
  if (m.status === "resolved" || m.status === "cancelled") return false;
  if (!admin && (m.creator_id !== me || m.status === "review")) return false;
  const staked = !admin && holdings(game, m.id, me).length > 0;
  const review = m.status === "review";
  return html`<section class="stack">
  <h2>${review ? "Confirm the result" : m.creator_id === me ? "Your market" : "As an admin"}</h2>
  ${review && html`<p>${player(game, m.creator_id).username} says <strong>${m.labels[m.proposed_option!]}</strong> won, and has crumbs in this market.</p>`}
  <form method="post" action="/markets/${m.id}/resolve" class="stack">
    <label>What won?<select name="option" required>${!review && html`<option value="">Pick the winner</option>`}${m.labels.map((label, i) => html`<option value="${i}"${i === m.proposed_option && html` selected`}>${label}</option>`)}</select></label>
    <p class="hint">${staked ? "You have crumbs in this market, so trading will pause until an admin confirms your result." : "This pays everyone straight away and can't be undone."}</p>
    <button class="button plain">${staked ? "Send it to an admin" : "Resolve and pay out"}</button>
  </form>
  ${review && html`<form method="post" action="/markets/${m.id}/reject"><button class="button plain">Not decided yet, reopen it</button></form>`}
  <details><summary>Cancel this market</summary>
    <form method="post" action="/markets/${m.id}/cancel" class="stack">
      <p class="warning">${CANCEL_WARNING}</p>
      <label>Why are you cancelling?<input name="reason" required minlength="3" maxlength="500"></label>
      <button class="button danger">Cancel the market</button>
    </form></details>
</section>`;
}

export function market(game: Game, me: number, id: number, notice?: Notice, form = new URLSearchParams()): Html {
  const m = load(game, id);
  const over = m.status === "resolved" || m.status === "cancelled";
  const history = reports.trades(game, id);
  const talk = comments(game, id);
  const all = over ? results(game, id) : [];
  const pot = m.creator_starter + m.house_starter;
  return layout(game, me, `${m.title} · Breadboard`, notice, html`
<div class="market">
<div class="about">
  ${special(m)}
  <h1>${m.title}</h1>
  <p class="quiet">${state(game, m)} · ${m.creator_starter === 0 ? "a house market by" : "started by"} ${player(game, m.creator_id).username} · ${fmt(reports.traded(game, id))} traded · starter ${fmt(pot)}</p>
  ${m.cancel_reason && html`<p class="warning">Cancelled: ${m.cancel_reason}</p>`}
  ${m.description && html`<p class="description">${m.description}</p>`}
  ${loaf(m)}
  <ul class="odds large">${m.labels.map((label, i) => html`<li>${key(i)}<span>${label}${i === m.winning_option && html` <b class="won">Won</b>`}</span><strong>${pct(m.odds[i]!)}</strong></li>`)}</ul>
</div>
<div class="side">
  ${m.trading && bakeForm(m, form)}
  ${m.trading && sliceForm(game, m, me, form)}
  ${endForms(game, m, me)}
  ${over && html`<section><h2>Who did well</h2><h3>Rose</h3>${people(all.filter((r) => r.profit > 0))}<h3>Sank</h3>${people(all.filter((r) => r.profit < 0).reverse())}</section>`}
</div>
<div class="more">
  ${chart(game, m)}
  <section id="comments"><h2>Comments</h2>
    <form method="post" action="/markets/${id}/comments" class="row"><input name="body" aria-label="Your comment" required maxlength="1000" autocomplete="off" placeholder="Say something"><button class="button plain">Post</button></form>
    <ul class="talk">${talk.map((c) => html`<li><strong>${c.username}</strong> <small>${when(game, c.at)}</small><p>${c.body}</p></li>`)}</ul>
  </section>
  <section class="trades"><h2>Trades</h2>
    ${history.length === 0 ? html`<p class="quiet">No trades yet.</p>` : html`<table><thead><tr><th>Who</th><th>Option</th><th class="n">Crumbs</th><th class="n">Odds after</th><th class="n">When</th></tr></thead>
    <tbody>${history.map((t) => html`<tr><td>${t.username}</td><td>${t.kind === "back" ? "Baked into" : "Sliced from"} ${t.option}</td><td class="n">${fmt(t.amount)}</td><td class="n">${pct(t.odds_after)}</td><td class="n">${when(game, t.at)}</td></tr>`)}</tbody></table>`}
  </section>
</div>
</div>`);
}

// ---- one player's investments --------------------------------------------------------

export function investments(game: Game, me: number, notice?: Notice): Html {
  const open = reports.investments(game, me);
  const past = reports.pastInvestments(game, me);
  const mine = reports.loaf(game, me);
  const staked = open.reduce((sum, i) => sum + i.stake, 0);
  return layout(game, me, "Your investments · Breadboard", notice, html`
<h1>Your investments</h1>
<p class="quiet">${fmt(staked)} crumbs in, worth ${fmt(mine.invested)} if you sliced it all out now.</p>
${open.length === 0
    ? html`<p>Nothing in the oven. <a href="/">Find a market</a>.</p>`
    : html`<table class="wide-rows"><thead><tr><th>Market</th><th>Option</th><th class="n">Stake</th><th class="n">Worth now</th><th class="n">Returns if it wins</th></tr></thead>
  <tbody>${open.map((i) => html`<tr><td><a href="/markets/${i.marketId}?option=${i.optionIdx}">${i.title}</a></td><td data-label="Option">${i.option}</td><td class="n" data-label="Stake">${fmt(i.stake)}</td><td class="n" data-label="Worth now">${fmt(i.value)} <small>${signed(i.value - i.stake)}</small></td><td class="n" data-label="Returns if it wins">${fmt(i.returnsIfTrue)}</td></tr>`)}</tbody></table>`}
<h2 class="next">Finished</h2>
${past.length === 0
    ? html`<p class="quiet">Nothing you bet on has finished in the last ${RULES.historyDays} days.</p>`
    : html`<table class="wide-rows"><thead><tr><th>Market</th><th>Result</th><th class="n">You made</th><th class="n">When</th></tr></thead>
  <tbody>${past.map((p) => html`<tr><td><a href="/markets/${p.marketId}">${p.title}</a></td><td data-label="Result">${p.winner ?? "Cancelled"}</td><td class="n" data-label="You made">${signed(p.profit)}</td><td class="n" data-label="When">${when(game, p.endedAt)}</td></tr>`)}</tbody></table>
  <p class="hint">Finished markets drop off this list after ${RULES.historyDays} days.</p>`}`);
}
