import assert from "node:assert/strict";
import { generateKeyPairSync, sign } from "node:crypto";
import type { AddressInfo } from "node:net";
import { test, type TestContext } from "node:test";
import { bakeDemo } from "../src/demo.ts";
import { back, holdings, market, quoteBack, resolve } from "../src/markets.ts";
import { crumbsOf, join, setUsername } from "../src/players.ts";
import { RULES, WEEK, crumbs } from "../src/rules.ts";
import { accessChecker } from "../src/web/access.ts";
import { html } from "../src/web/html.ts";
import { website } from "../src/web/server.ts";
import { NO, YES, newGame } from "./helpers.ts";

/** A running site. Each request says who it is from; no name means not logged in. */
async function site(t: TestContext) {
  const made = newGame();
  const server = website(made.game, async (r) => (r.headers["x-test"] ? `${r.headers["x-test"]}@test` : null));
  await new Promise<void>((ready) => server.listen(0, "127.0.0.1", ready));
  t.after(() => { server.closeAllConnections(); server.close(); });
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const get = (path: string, who = "ana") => fetch(base + path, { headers: { "x-test": who }, redirect: "manual" });
  const post = (path: string, form: Record<string, string>, who = "ana", headers: Record<string, string> = { "sec-fetch-site": "same-origin" }) =>
    fetch(base + path, { method: "POST", headers: { "x-test": who, ...headers }, body: new URLSearchParams(form), redirect: "manual" });
  return { ...made, base, get, post };
}

test("only a genuine, current Access token for this site is believed", async () => {
  const { publicKey, privateKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
  const other = generateKeyPairSync("rsa", { modulusLength: 2048 }).privateKey;
  const time = 1_800_000_000;
  let fetches = 0;
  const check = accessChecker({
    team: "team.test", audience: "this-site", now: () => time * 1000,
    fetchKeys: async () => (fetches++, [{ ...publicKey.export({ format: "jwk" }), kid: "k1" }]),
  });
  const good = { iss: "https://team.test", aud: ["this-site"], exp: time + 60, email: "ana@test" };
  const encode = (x: unknown) => Buffer.from(JSON.stringify(x)).toString("base64url");
  const token = (claims: object, head: object = { alg: "RS256", kid: "k1" }, key = privateKey) => {
    const body = `${encode(head)}.${encode(claims)}`;
    return `${body}.${sign("RSA-SHA256", Buffer.from(body), key).toString("base64url")}`;
  };
  assert.equal(await check(token(good)), "ana@test");
  const bad: Record<string, string | undefined> = {
    missing: undefined,
    nonsense: "a.b.c",
    "another key": token(good, undefined, other),
    "an unknown key": token(good, { alg: "RS256", kid: "k2" }),
    "no signature": `${encode({ alg: "none", kid: "k1" })}.${encode(good)}.`,
    "another algorithm": token(good, { alg: "HS256", kid: "k1" }),
    expired: token({ ...good, exp: time }),
    "no expiry": token({ ...good, exp: undefined }),
    "not valid yet": token({ ...good, nbf: time + 3600 }),
    "another site": token({ ...good, aud: ["other-site"] }),
    "another team": token({ ...good, iss: "https://evil.test" }),
    "no email": token({ ...good, email: undefined }),
    "a changed email": token(good).replace(encode(good), encode({ ...good, email: "admin@test" })),
  };
  for (const [name, value] of Object.entries(bad)) assert.equal(await check(value), null, name);
  assert.equal(fetches, 1, "unknown keys don't make us ask Cloudflare every time");
});

test("without a login there is nothing but the health check and the styling", async (t) => {
  const { base } = await site(t);
  for (const path of ["/", "/investments", "/markets/1", "/markets/1/quote"]) assert.equal((await fetch(base + path)).status, 401);
  assert.equal((await fetch(`${base}/healthz`)).status, 200);
  assert.equal((await fetch(`${base}/style.css`)).status, 200);
});

test("a form from another website is refused", async (t) => {
  const { game, post, open, admin, base } = await site(t);
  const id = open(admin);
  const bet = { option: "0", crumbs: "10" };
  const refused: Record<string, string>[] = [{ "sec-fetch-site": "cross-site" }, { "sec-fetch-site": "same-site" }, { origin: "https://evil.test" }, { origin: "null" }, {}];
  for (const headers of refused) assert.equal((await post(`/markets/${id}/bake`, bet, "ana", headers)).status, 403);
  assert.deepEqual(holdings(game, id, join(game, "ana@test").id), []);
  assert.equal((await post(`/markets/${id}/bake`, bet, "ana", { origin: base })).status, 303);
});

test("what people type is shown, never run", async (t) => {
  const { get, post } = await site(t);
  const nasty = `<script>alert("1")</script>`;
  const made = await post("/markets", { title: nasty, options: `<b>Yes</b>\n"><img src=x onerror=1>`, description: nasty, starter: "5" });
  assert.equal(made.status, 303);
  await post("/markets/1/comments", { body: nasty });
  await post("/markets/1/bake", { option: "1", crumbs: "5" });
  await post("/markets/1/cancel", { reason: nasty });
  for (const path of ["/", "/markets/1", "/investments"]) {
    const response = await get(path, path === "/" ? "admin" : "ana");
    const body = await response.text();
    assert.doesNotMatch(body, /<script>|<img src=x|<b>Yes/, path);
    assert.match(body, /&lt;script&gt;/);
    assert.match(response.headers.get("content-security-policy")!, /default-src 'none'.*script-src 'self'/);
  }
  assert.equal(html`${"'\"&"}${[html`<i>`, "<"]}${false}${0}`.text, "&#39;&quot;&amp;<i>&lt;0");
});

test("a whole market through the website", async (t) => {
  const { game, clock, get, post } = await site(t);
  const ids = { ana: 0, ben: 0, cat: 0 };
  for (const name of ["ana", "ben", "cat"] as const) {
    await get("/", name);
    ids[name] = join(game, `${name}@test`).id;
  }
  assert.equal((await post("/name", { name: "Ana" })).headers.get("location"), "/?done=name");
  const closesAt = String(clock.time + 3_600_000);
  const made = await post("/markets", { title: "Will it rise?", options: "Yes\r\nNo\r\n", starter: "7.5", closes: "x", closesAt }, "cat");
  assert.equal(made.headers.get("location"), "/markets/1?done=opened");
  assert.deepEqual([market(game, 1).labels, market(game, 1).creator_starter, market(game, 1).closes_at], [["Yes", "No"], 750, Number(closesAt)]);

  const quote = await (await get("/markets/1/quote?kind=bake&option=0&crumbs=20")).json() as { returns: number };
  assert.equal(quote.returns, quoteBack(game, 1, YES, crumbs(20)).returns);
  assert.equal((await post("/markets/1/bake", { option: "0", crumbs: "20", expected: String(quote.returns) })).status, 303);
  assert.equal((await post("/markets/1/bake", { option: "1", crumbs: "30", expected: "" }, "ben")).status, 303);
  const late = await post("/markets/1/bake", { option: "1", crumbs: "20", expected: "999999" }, "ben");
  assert.equal(late.status, 422);
  assert.match(await late.text(), /odds moved/);

  assert.equal((await post("/markets/1/slice", { option: "0", percent: "100", custom: "50" })).status, 303, "a typed share wins over a button");
  const half = holdings(game, 1, ids.ana)[0]!.shares;
  assert.ok(half > quote.returns * 0.49 && half < quote.returns * 0.51);
  assert.match(await (await get("/investments")).text(), /Will it rise\?/);

  assert.equal((await post("/markets/1/resolve", { option: "1" }, "ana")).status, 422, "not her market");
  assert.equal((await post("/markets/1/resolve", { option: "" }, "cat")).status, 422, "no winner picked");
  assert.equal((await post("/markets/1/resolve", { option: "1" }, "cat")).headers.get("location"), "/markets/1?done=resolved");
  assert.ok(crumbsOf(game, ids.ben) > crumbs(500));
  const front = await (await get("/")).text();
  assert.match(front, /Out of the oven[\s\S]*Will it rise\?/);
  assert.equal((await post("/crumbdump", {})).status, 422);
  clock.time += WEEK;
  assert.equal((await post("/crumbdump", {})).headers.get("location"), "/?done=crumbdump");
});

test("mistakes come back with a message and what was typed", async (t) => {
  const { get, post, open, admin } = await site(t);
  open(admin);
  const again = await post("/markets", { title: "Two the same", options: "Yes\nyes", starter: "5", description: "keep this" });
  const body = await again.text();
  assert.equal(again.status, 422);
  assert.match(body, /Two options are the same[\s\S]*<details class="new" open>[\s\S]*Two the same[\s\S]*keep this/);
  for (const wrong of ["", "-5", "1e3", "0x10", "1.234", "Infinity", "ten"]) {
    assert.equal((await post("/markets/1/bake", { option: "0", crumbs: wrong })).status, 422, wrong);
  }
  for (const option of ["", "-1", "2", "0.5", "NaN"]) assert.equal((await post("/markets/1/bake", { option, crumbs: "5" })).status, 422, option);
  for (const custom of ["0", "101", "abc", "-3"]) assert.equal((await post("/markets/1/slice", { option: "0", custom })).status, 422, custom);
  assert.equal((await post("/markets", { title: "a".repeat(40_000) })).status, 413);
  for (const path of ["/markets/99", "/nothing", "/markets/1x"]) assert.equal((await get(path)).status, 404);
  assert.equal((await post("/markets/99/bake", { option: "0", crumbs: "5" })).status, 404);
});

test("the admin's parts are shown to, and work for, admins only", async (t) => {
  const { game, get, post, add, open } = await site(t);
  const [ana, ben] = [add("ana"), add("ben")];
  const id = open(ana);
  back(game, ana, id, YES, crumbs(10));
  resolve(game, ana, id, YES);
  assert.doesNotMatch(await (await get("/")).text(), /Back of house|needs you/);
  assert.match(await (await get("/", "admin")).text(), /needs you to confirm[\s\S]*Back of house/);
  assert.equal((await post("/fine", { player: String(ben), crumbs: "5", reason: "spite" })).status, 422);
  assert.equal((await post(`/markets/${id}/reject`, {})).status, 422);
  assert.equal((await post(`/markets/${id}/resolve`, { option: String(NO) }, "admin")).status, 303);
  assert.equal((await post("/fine", { player: String(ben), crumbs: "5", reason: "cancelling for fun" }, "admin")).status, 303);
  assert.equal(crumbsOf(game, ben), crumbs(495));
});

test("only admins see the Bakery", async (t) => {
  const { get, add, open, admin } = await site(t);
  const ana = add("ana");
  const paths = ["/", "/investments", `/markets/${open(ana)}`, `/markets/${open(admin, { house: true })}`];
  for (const path of paths) assert.doesNotMatch(await (await get(path)).text(), /Bakery/, path);
  for (let i = 1; i < RULES.houseMarketsPerWeek; i++) open(ana);
  const usedUp = await (await get("/")).text();
  assert.match(usedUp, /used all your top-ups/);
  assert.doesNotMatch(usedUp, /Bakery/);
  assert.match(await (await get("/", "admin")).text(), /<tfoot>[\s\S]*The Bakery/);
});

test("the house market box is there, and works, for admins only", async (t) => {
  const { game, get, post } = await site(t);
  const form = { title: "Will it rise?", options: "Yes\nNo", starter: "60", house: "yes" };
  assert.doesNotMatch(await (await get("/")).text(), /House market/);
  assert.match(await (await get("/", "admin")).text(), /name="house"/);
  assert.equal((await post("/markets", form)).status, 422, "a player who sends it anyway");
  assert.equal((await post("/markets", form, "admin")).status, 303);
  assert.deepEqual([market(game, 1).creator_starter, market(game, 1).house_starter], [0, crumbs(60)]);
  assert.match(await (await get("/markets/1")).text(), /a house market by/);
  assert.equal((await post("/markets", { ...form, house: "" }, "admin")).status, 303);
  assert.equal(market(game, 2).creator_starter, crumbs(60), "unticked, the admin pays");
  assert.equal(market(game, 1).golden, 0, "the golden border was unticked");
  assert.doesNotMatch(await (await get("/")).text(), /House special|card golden/);
  await post("/markets", { ...form, golden: "yes" }, "admin");
  assert.match(await (await get("/")).text(), /card golden[\s\S]*House special, starter 60/);
  const again = await (await post("/markets", { ...form, title: "" }, "admin")).text();
  assert.match(again, /name="house"[^>]* checked/, "stays ticked after a mistake");
  assert.doesNotMatch(again, /name="golden"[^>]* checked/, "and the border stays unticked");
});

test("nobody's email address is on any page", async (t) => {
  const { game, get, admin } = await site(t);
  setUsername(game, admin, "Boss");
  game.admins.push("admin@dev");
  bakeDemo(game);
  const last = game.db.get<{ id: number }>("SELECT MAX(id) AS id FROM markets")!.id;
  const paths = ["/", "/investments", ...Array.from({ length: last }, (_, i) => `/markets/${i + 1}`)];
  for (const path of paths) {
    const response = await get(path, "admin");
    assert.equal(response.status, 200, path);
    assert.doesNotMatch(await response.text(), /@(dev|test)/, path);
  }
});
