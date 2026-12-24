// The website: turns requests into calls to the rules, and answers with pages.

import { readFileSync } from "node:fs";
import { type IncomingMessage, type ServerResponse, createServer } from "node:http";
import { comment } from "../comments.ts";
import type { Game } from "../db.ts";
import * as markets from "../markets.ts";
import * as players from "../players.ts";
import { RuleError, crumbs } from "../rules.ts";
import type { Html } from "./html.ts";
import * as pages from "./pages.ts";

/** Works out who a request is from: their email address, or null. */
export type Identify = (request: IncomingMessage) => Promise<string | null>;

const file = (name: string) => readFileSync(new URL(`static/${name}`, import.meta.url));
const STATIC: Record<string, { type: string; body: Buffer }> = {
  "/style.css": { type: "text/css; charset=utf-8", body: file("style.css") },
  "/app.js": { type: "text/javascript; charset=utf-8", body: file("app.js") },
  "/icon.svg": { type: "image/svg+xml", body: file("icon.svg") },
  "/rubik.woff2": { type: "font/woff2", body: file("rubik.woff2") },
};

// The page may only load its own files, and nobody may put it in a frame. So
// even if something unescaped slipped into a page, the browser wouldn't run it.
const HEADERS = {
  "Content-Security-Policy":
    "default-src 'none'; style-src 'self'; script-src 'self'; img-src 'self'; font-src 'self'; connect-src 'self'; " +
    "form-action 'self'; frame-ancestors 'none'; base-uri 'none'",
  "X-Content-Type-Options": "nosniff",
  "Referrer-Policy": "same-origin",
};

interface Context {
  game: Game;
  me: number;
  /** The number in the address, such as the 3 in /markets/3. */
  id: number;
  query: URLSearchParams;
  form: URLSearchParams;
}

type Page = (c: Context, notice?: pages.Notice) => Html;
/** Does something, then says where to go. */
type Action = (c: Context) => string;

const PAGES: [RegExp, Page][] = [
  [/^\/$/, ({ game, me, form }, notice) => pages.home(game, me, notice, form)],
  [/^\/investments$/, ({ game, me }, notice) => pages.investments(game, me, notice)],
  [/^\/markets\/(\d+)$/, ({ game, me, id, query, form }, notice) =>
    pages.market(game, me, id, notice, form.size > 0 ? form : query)],
];

/** Reads "12.5" as crumbs. */
function amount(form: URLSearchParams, name: string): number {
  const text = (form.get(name) ?? "").trim();
  if (!/^\d{1,9}(\.\d{1,2})?$/.test(text)) throw new RuleError("Write crumbs as a number, such as 20 or 12.5.");
  return crumbs(Number(text));
}

const whole = (form: URLSearchParams, name: string): number => (/^\d{1,16}$/.test(form.get(name) ?? "") ? Number(form.get(name)) : NaN);
/** What the quote said, if the page showed one. */
const expected = (form: URLSearchParams) => (form.get("expected") ? whole(form, "expected") : undefined);
/** One of the slice buttons, unless a custom amount was typed. */
const percent = (form: URLSearchParams): number => Number(form.get("custom")?.trim() || form.get("percent"));

function newMarket({ game, me, form }: Context): string {
  // The browser works out the closing time, as only it knows the time zone.
  if (form.get("closes") && !form.get("closesAt")) throw new RuleError("That closing time didn't come through. Try again.");
  const id = markets.createMarket(game, me, {
    title: form.get("title") ?? "",
    description: form.get("description") ?? "",
    options: (form.get("options") ?? "").split("\n").filter((line) => line.trim()),
    ...(form.get("closesAt") ? { closesAt: whole(form, "closesAt") } : {}),
    starter: amount(form, "starter"),
    house: form.get("house") === "yes",
    golden: form.get("golden") === "yes",
  });
  return `/markets/${id}?done=opened`;
}

// Each action, and the page to show again if the rules refuse it.
const ACTIONS: [RegExp, Action, Page][] = (() => {
  const [home, , market] = PAGES.map(([, page]) => page) as [Page, Page, Page];
  return [
    [/^\/markets$/, newMarket, home],
    [/^\/crumbdump$/, ({ game, me }) => (players.crumbdump(game, me), "/?done=crumbdump"), home],
    [/^\/name$/, ({ game, me, form }) => (players.setUsername(game, me, form.get("name") ?? ""), "/?done=name"), home],
    [/^\/fine$/, ({ game, me, form }) => (players.fine(game, me, whole(form, "player"), amount(form, "crumbs"), form.get("reason") ?? ""), "/?done=fined"), home],
    [/^\/markets\/(\d+)\/bake$/, ({ game, me, id, form }) => (markets.back(game, me, id, whole(form, "option"), amount(form, "crumbs"), expected(form)), `/markets/${id}?done=baked`), market],
    [/^\/markets\/(\d+)\/slice$/, ({ game, me, id, form }) => (markets.cashOut(game, me, id, whole(form, "option"), percent(form), expected(form)), `/markets/${id}?done=sliced`), market],
    [/^\/markets\/(\d+)\/resolve$/, ({ game, me, id, form }) => `/markets/${id}?done=${markets.resolve(game, me, id, whole(form, "option"))}`, market],
    [/^\/markets\/(\d+)\/reject$/, ({ game, me, id }) => (markets.rejectResult(game, me, id), `/markets/${id}?done=rejected`), market],
    [/^\/markets\/(\d+)\/cancel$/, ({ game, me, id, form }) => (markets.cancel(game, me, id, form.get("reason") ?? ""), `/markets/${id}?done=cancelled`), market],
    [/^\/markets\/(\d+)\/comments$/, ({ game, me, id, form }) => (comment(game, me, id, form.get("body") ?? ""), `/markets/${id}?done=commented#comments`), market],
  ];
})();

function quote({ game, me, id, query }: Context) {
  const option = whole(query, "option");
  const q = query.get("kind") === "slice"
    ? markets.quoteCashOut(game, me, id, option, percent(query))
    : markets.quoteBack(game, id, option, amount(query, "crumbs"));
  return { returns: q.returns, oddsAfter: q.oddsAfter[option] };
}

/**
 * Whether a form was sent from our own pages. Without this, another website
 * could make a logged-in friend's browser place a bet.
 */
function fromOurPages({ headers }: IncomingMessage): boolean {
  if (headers["sec-fetch-site"]) return headers["sec-fetch-site"] === "same-origin";
  return URL.parse(headers.origin ?? "")?.host === headers.host;
}

async function readForm(request: IncomingMessage): Promise<URLSearchParams | null> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of request as AsyncIterable<Buffer>) {
    size += chunk.length;
    if (size > 32_768) return null;
    chunks.push(chunk);
  }
  return new URLSearchParams(Buffer.concat(chunks).toString("utf8").replaceAll("%0D%0A", "%0A"));
}

export function website(game: Game, identify: Identify) {
  async function answer(request: IncomingMessage, response: ServerResponse): Promise<void> {
    const send = (status: number, type: string, body: string | Buffer, extra: Record<string, string> = {}) => {
      response.writeHead(status, { ...HEADERS, "Cache-Control": "no-store", "Content-Type": type, ...extra }).end(body);
    };
    const text = (status: number, body: string) => send(status, "text/plain; charset=utf-8", body);
    const page = (status: number, body: Html) => send(status, "text/html; charset=utf-8", body.text);

    const url = URL.parse(request.url ?? "", "http://localhost");
    if (!url) return text(400, "Bad address.");
    const { pathname: path, searchParams: query } = url;
    const reading = request.method === "GET" || request.method === "HEAD";
    if (!reading && request.method !== "POST") return text(405, "Not allowed.");

    // Kubernetes asks this without logging in.
    if (path === "/healthz") return text(200, "ok");
    const asset = reading && Object.hasOwn(STATIC, path) ? STATIC[path] : undefined;
    if (asset) return send(200, asset.type, asset.body, { "Cache-Control": "private, max-age=300" });

    const email = await identify(request);
    if (!email) return text(401, "Please log in.");
    const context = (match: RegExpExecArray, form = new URLSearchParams()): Context =>
      ({ game, me: players.join(game, email).id, id: Number(match[1]), query, form });

    if (reading) {
      const quoted = /^\/markets\/(\d+)\/quote$/.exec(path);
      if (quoted) {
        try {
          return send(200, "application/json", JSON.stringify(quote(context(quoted))));
        } catch (error) {
          if (!(error instanceof RuleError)) throw error;
          return send(422, "application/json", JSON.stringify({ message: error.message }));
        }
      }
      for (const [pattern, show] of PAGES) {
        const match = pattern.exec(path);
        if (!match) continue;
        const c = context(match);
        try {
          return page(200, show(c, pages.done(query.get("done"))));
        } catch (error) {
          if (!(error instanceof RuleError)) throw error;
          return page(404, pages.missing(game, c.me, error.message));
        }
      }
      return page(404, pages.missing(game, players.join(game, email).id, "There's nothing on this shelf."));
    }

    if (!fromOurPages(request)) return text(403, "That form didn't come from Breadboard.");
    for (const [pattern, act, show] of ACTIONS) {
      const match = pattern.exec(path);
      if (!match) continue;
      const form = await readForm(request);
      if (!form) return text(413, "That's too much.");
      const c = context(match, form);
      try {
        // Going on to a page means refreshing it can't place the bet twice.
        return send(303, "text/plain", "", { Location: act(c) });
      } catch (error) {
        if (!(error instanceof RuleError)) throw error;
        try {
          return page(422, show(c, { text: error.message, bad: true }));
        } catch (again) {
          if (!(again instanceof RuleError)) throw again;
          return page(404, pages.missing(game, c.me, again.message));
        }
      }
    }
    return text(404, "No such action.");
  }

  return createServer((request, response) => {
    answer(request, response).catch((error: unknown) => {
      console.error(new Date().toISOString(), request.method, request.url, error);
      if (!response.headersSent) response.writeHead(500, HEADERS);
      response.end("Something burned. It has been written down.");
    });
  });
}
