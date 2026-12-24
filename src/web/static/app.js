// Small helps on top of pages that already work: live quotes, the reader's own
// time zone, and the chart's read-out. The server decides everything.

const crumbs = (hundredths) => (hundredths / 100).toLocaleString("en-GB", { minimumFractionDigits: hundredths % 100 === 0 ? 0 : 2 });

for (const time of document.querySelectorAll("time")) {
  time.title = new Date(time.dateTime).toLocaleString(undefined, { dateStyle: "full", timeStyle: "short" });
}

// The closing time is typed in the reader's time zone; send the exact moment.
const closes = document.querySelector("input[name=closes]");
closes?.form.addEventListener("submit", () => {
  closes.form.elements.closesAt.value = closes.value ? new Date(closes.value).getTime() : "";
});

// Ticking "House market" suggests the usual house amount, and unticking it goes
// back. An amount someone typed is left alone.
const house = document.querySelector("input[name=house]");
house?.addEventListener("change", () => {
  const { starter } = house.form.elements;
  const [from, to] = house.checked ? [starter.defaultValue, house.dataset.starter] : [house.dataset.starter, starter.defaultValue];
  if (starter.value === from) starter.value = to;
});

// Say what a bet or a slice would do before it is made. The quoted figure is
// sent along, so the server can refuse if the odds got worse in between.
for (const form of document.querySelectorAll("form[data-quote]")) {
  const { expected } = form.elements;
  const line = form.querySelector(".quote");
  const slice = form.dataset.quote === "slice";
  let latest = 0;
  let timer;

  const update = async () => {
    const mine = ++latest;
    expected.value = "";
    const query = new URLSearchParams(new FormData(form));
    query.set("kind", form.dataset.quote);
    const response = await fetch(form.action.replace(/\w+$/, "quote?") + query).catch(() => null);
    const quote = await response?.json().catch(() => null);
    if (mine !== latest) return;
    line.classList.toggle("bad", !response?.ok);
    if (!response?.ok) {
      line.textContent = quote?.message ?? "No quote just now. You can still go ahead.";
      return;
    }
    expected.value = quote.returns;
    const picked = form.querySelector("input[name=option]:checked").closest("label");
    const [name, now] = [picked.querySelector("span").firstChild.textContent, picked.querySelector("strong").textContent];
    const after = quote.oddsAfter < 0.01 ? "under 1%" : quote.oddsAfter > 0.99 ? "over 99%" : `${Math.round(quote.oddsAfter * 100)}%`;
    const amount = document.createElement("strong");
    amount.textContent = crumbs(quote.returns);
    if (slice) line.replaceChildren("You get ", amount, ` crumbs now. ${name} drops to ${after}.`);
    else line.replaceChildren("Returns ", amount, ` crumbs if it wins. Moves ${name} from ${now} to ${after}.`);
  };
  const soon = () => {
    clearTimeout(timer);
    expected.value = "";
    timer = setTimeout(update, 150);
  };

  form.addEventListener("input", (event) => {
    if (event.target.name === "percent") form.elements.custom.value = "";
    soon();
  });
  form.addEventListener("click", (event) => {
    const amount = event.target.dataset?.amount;
    if (!amount) return;
    form.elements.crumbs.value = amount;
    soon();
  });
  update();
}

// Hovering over the chart, or using the arrow keys on it, reads out the odds.
for (const chart of document.querySelectorAll("[data-chart]")) {
  const { labels, points } = JSON.parse(chart.dataset.chart);
  const plot = chart.querySelector(".plot");
  const [start, end] = [points[0][0], points.at(-1)[0]];
  const line = Object.assign(document.createElement("div"), { className: "cross", hidden: true });
  const tip = Object.assign(document.createElement("div"), { className: "tip", hidden: true });
  plot.append(line, tip);
  plot.tabIndex = 0;
  plot.setAttribute("role", "img");
  plot.setAttribute("aria-label", "Chart of the odds over time. Every trade is in the table below.");
  let at = points.length - 1;

  const show = (index) => {
    at = Math.min(points.length - 1, Math.max(0, index));
    const [moment, ...odds] = points[at];
    const x = ((moment - start) / Math.max(1, end - start)) * 100;
    line.style.left = `${x}%`;
    tip.style.left = `${x}%`;
    tip.classList.toggle("flip", x > 50);
    const title = document.createElement("small");
    title.textContent = new Date(moment).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" });
    tip.replaceChildren(title, ...labels.map((label, i) => {
      const row = document.createElement("div");
      const key = Object.assign(document.createElement("i"), { className: `key c${i}` });
      const value = Object.assign(document.createElement("strong"), { textContent: `${odds[i]}%` });
      row.append(key, value, ` ${label}`);
      return row;
    }));
    line.hidden = tip.hidden = false;
  };
  const hide = () => (line.hidden = tip.hidden = true);

  plot.addEventListener("pointermove", (event) => {
    const box = plot.getBoundingClientRect();
    const moment = start + ((event.clientX - box.left) / box.width) * (end - start);
    show(points.findLastIndex((p) => p[0] <= moment));
  });
  plot.addEventListener("pointerleave", hide);
  plot.addEventListener("focus", () => show(at));
  plot.addEventListener("blur", hide);
  plot.addEventListener("keydown", (event) => {
    if (event.key === "ArrowLeft") show(at - 1);
    else if (event.key === "ArrowRight") show(at + 1);
    else return;
    event.preventDefault();
  });
}

// Test games only: become another player.
for (const button of document.querySelectorAll("[data-player]")) {
  button.addEventListener("click", () => {
    document.cookie = `dev_player=${button.dataset.player}; path=/; SameSite=Strict`;
    location.reload();
  });
}
