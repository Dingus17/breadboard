// A made-up game for npm run dev, so the pages have something to show.

import { comment } from "./comments.ts";
import type { Game } from "./db.ts";
import { back, cancel, cashOut, createMarket, resolve } from "./markets.ts";
import { join, setUsername } from "./players.ts";
import { DAY, HOUR, crumbs } from "./rules.ts";

export const DEV_PLAYERS = ["admin", "ana", "ben", "cat", "dan"];

export function bakeDemo(game: Game): void {
  const real = game.now;
  let time = real() - 9 * DAY;
  game.now = () => time;
  const later = (hours: number) => (time += hours * HOUR);

  const [admin, ana, ben, cat, dan] = DEV_PLAYERS.map((name) => {
    const { id } = join(game, `${name}@dev`);
    setUsername(game, id, name[0]!.toUpperCase() + name.slice(1));
    return id;
  }) as [number, number, number, number, number];

  const quiz = createMarket(game, cat, { title: "Will we win the pub quiz?", options: ["Yes", "No"] });
  back(game, ana, quiz, 0, crumbs(40));
  back(game, ben, quiz, 1, crumbs(65));
  back(game, dan, quiz, 0, crumbs(30));
  later(20);
  const picnic = createMarket(game, dan, { title: "Picnic on Saturday?", options: ["Yes", "No"] });
  back(game, cat, picnic, 0, crumbs(15));
  resolve(game, cat, quiz, 1);
  later(10);
  cancel(game, dan, picnic, "Half of us are ill, so there is no picnic to bet on");

  const film = createMarket(game, admin, {
    title: "What do we watch on film night?",
    options: ["Something with subtitles", "A Christmas film again", "Whatever Dan picks", "We talk over it", "Nobody turns up"],
    description: "Whatever is on screen at 9pm counts. Changing the film after that changes nothing.",
    closesAt: real() + 2 * DAY + 5 * HOUR,
    house: true,
    starter: crumbs(100),
  });
  const late = createMarket(game, ana, {
    title: "Will Ben be on time for dinner?",
    description: "On time means sitting down by 19:30. Ordering from the car doesn't count.",
    options: ["Yes", "No"],
    closesAt: real() + 8 * HOUR,
  });
  later(8);
  back(game, dan, film, 2, crumbs(45));
  back(game, cat, late, 1, crumbs(35));
  later(14);
  back(game, ana, film, 1, crumbs(60));
  back(game, ben, late, 0, crumbs(50));
  comment(game, ben, late, "I have left early. This is free money.");
  later(16);
  back(game, dan, late, 1, crumbs(40));
  comment(game, dan, late, "He said that last time.");
  back(game, ben, film, 3, crumbs(25));
  later(22);
  cashOut(game, cat, late, 1, 50);
  back(game, cat, film, 1, crumbs(20));
  const marathon = createMarket(game, ben, {
    title: "How far does Cat get in the half marathon?",
    options: ["Finishes", "Past halfway", "Stops for a pastry"],
    closesAt: real() + 12 * DAY,
    starter: crumbs(30),
  });
  later(18);
  back(game, ana, marathon, 2, crumbs(30));
  back(game, cat, marathon, 0, crumbs(80));
  back(game, ben, marathon, 2, crumbs(20));
  const bread = createMarket(game, dan, { title: "Does Dan's sourdough rise?", options: ["Yes", "No"] });
  back(game, dan, bread, 0, crumbs(60));
  back(game, ana, bread, 1, crumbs(15));
  later(30);
  back(game, ben, late, 0, crumbs(30));
  resolve(game, dan, bread, 0);
  createMarket(game, cat, { title: "Does anyone keep a New Year's resolution past January?", options: ["Yes", "No"], closesAt: real() + 38 * DAY });

  game.now = real;
}
