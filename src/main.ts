// Starts the website.
//
//   npm run dev      this machine only, with a made-up game and no login
//   npm start        for real: needs ACCESS_TEAM, ACCESS_AUDIENCE, ADMIN_EMAILS
//                    and DATA_FILE

import type { IncomingMessage } from "node:http";
import { Db, type Game } from "./db.ts";
import { DEV_PLAYERS, bakeDemo } from "./demo.ts";
import { accessChecker } from "./web/access.ts";
import { type Identify, website } from "./web/server.ts";

const dev = process.argv.includes("--dev");
const port = Number(process.env.PORT ?? 8080);

function setting(name: string): string {
  const value = process.env[name]?.trim();
  if (!value) throw new Error(`${name} is not set. For a game on this machine, use: npm run dev`);
  return value;
}

function real(): { game: Game; identify: Identify } {
  const check = accessChecker({ team: setting("ACCESS_TEAM"), audience: setting("ACCESS_AUDIENCE") });
  const admins = setting("ADMIN_EMAILS").split(",").map((email) => email.trim());
  return {
    game: { db: new Db(setting("DATA_FILE")), now: Date.now, admins },
    identify: (request) => check(request.headers["cf-access-jwt-assertion"] as string | undefined),
  };
}

function pretend(): { game: Game; identify: Identify } {
  const game: Game = { db: new Db(), now: Date.now, admins: ["admin@dev"] };
  bakeDemo(game);
  // Whoever the "Playing as" links at the foot of the page last picked.
  const who = (request: IncomingMessage) => /(?:^|; )dev_player=([a-z]+)/.exec(request.headers.cookie ?? "")?.[1];
  return { game, identify: async (request) => `${DEV_PLAYERS.find((name) => name === who(request)) ?? "admin"}@dev` };
}

const { game, identify } = dev ? pretend() : real();
const server = website(game, identify);
// Without a login, nobody else on the network may reach it.
server.listen(port, dev ? "127.0.0.1" : "0.0.0.0", () => console.log(`Breadboard is open on http://localhost:${port}`));

for (const signal of ["SIGINT", "SIGTERM"] as const) {
  process.on(signal, () => {
    server.close(() => {
      game.db.close();
      process.exit(0);
    });
    server.closeIdleConnections();
  });
}
