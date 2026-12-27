"use strict";
const $ = (s, r = document) => r.querySelector(s), app = $("#app"), dlg = $("#dlg");
const esc = v => String(v ?? "").replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`);
const pad = n => String(n).padStart(2, "0");
const iso = d => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const D = s => { const [y, m, d] = s.slice(0, 10).split("-").map(Number); return new Date(y, m - 1, d); };
const add = (d, n) => new Date(d.getFullYear(), d.getMonth(), d.getDate() + n);
const show = (s, o) => D(s).toLocaleDateString("en-GB", o || { day: "numeric", month: "long", year: "numeric" });
const money = p => p == null ? "" : "£" + (p / 100).toLocaleString("en-GB", { minimumFractionDigits: 2 });
const monday = d => add(d, -((d.getDay() + 6) % 7));
const COL = { special: "#f5b301", policy: "#ff5d8f", bins: "#2fa866" };
let S = {}, tab = "today", cur = new Date(), sel = iso(new Date()), week = monday(new Date()), evs = [], R = null, find = "", cat = "", turn = 0, dlgAct = {};

async function api(path, method = "GET", data) {
  const o = { method, headers: { "X-Hub": "1" } };
  if (data instanceof FormData) o.body = data;
  else if (data) { o.body = JSON.stringify(data); o.headers["Content-Type"] = "application/json"; }
  let r;
  try { r = await fetch("/api/" + path, o); } catch { throw Error("Can't reach the Hub. Check you're on the home network. Your shopping list still works from here."); }
  const j = await r.json().catch(() => ({}));
  if (r.status === 401 && S.me) { S = {}; start(); }
  if (!r.ok) throw Error(j.error || "That didn't work.");
  return j;
}
function toast(t) { const e = $("#toast"); e.textContent = t; e.classList.add("on"); clearTimeout(toast.t); toast.t = setTimeout(() => e.classList.remove("on"), 3200); }
const svg = p => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${p}</svg>`;
const I = {
  today: svg('<path d="M4 11l8-7 8 7v8a1 1 0 0 1-1 1h-4v-6H9v6H5a1 1 0 0 1-1-1z"/>'),
  calendar: svg('<rect x="4" y="5" width="16" height="15" rx="2.5"/><path d="M4 10h16M8 3v4M16 3v4"/>'),
  meals: svg('<path d="M7 3v7a2.5 2.5 0 0 1-5 0V3M4.500 12.500V21M20 21v-6h-4V8c0-3 2-5 4-5z" transform="translate(1.500 0)"/>'),
  dates: svg('<path d="M4 20h16v-8H4zM4 16c2 1.500 3 0 4 0s2 1.500 4 0 3 0 4 0 2 1.500 4 0M12 12V8M12 5.200V4"/>'),
  shopping: svg('<path d="M3 4h2.500l2.200 11h10.300l2-8H6.500"/><circle cx="9.500" cy="19" r="1.500"/><circle cx="16.500" cy="19" r="1.500"/>'),
  insurance: svg('<path d="M12 3l7 3v5c0 5-3 8-7 10-4-2-7-5-7-10V6zM9 12l2 2 4-4"/>'),
  gear: svg('<path d="M4 7h9M17 7h3M4 17h3M11 17h9"/><circle cx="15" cy="7" r="2"/><circle cx="9" cy="17" r="2"/>'),
  x: svg('<path d="M6 6l12 12M18 6L6 18"/>'), prev: svg('<path d="M15 5l-7 7 7 7"/>'), next: svg('<path d="M9 5l7 7-7 7"/>')
};
const TABS = [["today", "Today"], ["calendar", "Calendar"], ["meals", "Meals"], ["shopping", "Shopping"], ["dates", "Birthdays"], ["insurance", "Insurance"]];

/* ---------- shell ---------- */
const brand = t => { const w = t.trim().split(/\s+/), z = w.pop(); return `${esc(w.join(" "))} <span>${esc(z)}</span>`; };
async function start() {
  S = await api("state").catch(e => { app.innerHTML = `<div class="door"><h1>${esc(document.title)}</h1><p>${esc(e.message)}</p></div>`; return null; });
  if (!S) { S = {}; return; }
  document.title = S.hub;
  if (S.setup) return setupPage();
  if (!S.me) return loginPage();
  app.innerHTML = `<header class="bar"><div><div class="brand">${brand(S.hub)}</div>
    <nav aria-label="Main">${TABS.map(([k, n]) => `<button data-tab="${k}">${I[k]}${n}</button>`).join("")}</nav>
    <button class="icon" data-act="theme"></button><button class="icon" data-tab="settings" aria-label="Settings">${I.gear}</button></div></header><main id="main"></main>`;
  Theme.apply();
  const h = location.hash.slice(1);
  go(h || "today", true); flush();
}
function go(t, keep) {
  tab = t; if (!keep || location.hash.slice(1) !== t) history[keep ? "replaceState" : "pushState"](null, "", "#" + t);
  document.querySelectorAll("[data-tab]").forEach(b => b.dataset.tab === t.split("/")[0].replace("recipe", "meals") ? b.setAttribute("aria-current", "page") : b.removeAttribute("aria-current"));
  scrollTo(0, 0); draw();
}
window.addEventListener("popstate", () => { if (S.me) { tab = location.hash.slice(1) || "today"; go(tab, true); } });
const PAGES = { today: pToday, calendar: pCalendar, meals: pMeals, recipe: pRecipe, dates: pDates, insurance: pInsurance, settings: pSettings };
async function draw() {
  const [p, a] = tab.split("/"), n = ++turn;
  try { const html = await (PAGES[p] || pToday)(a); if (n === turn && html != null) $("#main").innerHTML = html; }
  catch (e) { if (n === turn && $("#main")) $("#main").innerHTML = `<p class="err">${esc(e.message)}</p>`; }
}
function setupPage() {
  app.innerHTML = `<div class="door"><img src="/static/icon.png" alt=""><h1>Set up your Hub</h1>
  <p class="soft">Everyone signs in with their own name and password, and you all share the same information.</p>
  <form data-do="setup"><label>What to call it<input name="hub" required maxlength="40" value="${esc(S.hub)}" autocomplete="off"><small>Shown at the top of every page. For example: The Smiths' Hub</small></label><label>Your name<input name="n1" required autocomplete="off"></label>
  <label>Your password<input name="p1" type="password" minlength="8" required autocomplete="new-password"><small>At least 8 characters</small></label>
  <label>Second person's name<input name="n2" autocomplete="off"></label>
  <label>Their password<input name="p2" type="password" minlength="8" autocomplete="new-password"><small>They can change it later. Add anyone else in Settings</small></label>
  <p class="err"></p><button class="btn go">Create accounts</button></form></div>`;
}
function loginPage() {
  app.innerHTML = `<div class="door"><img src="/static/icon.png" alt=""><h1>${esc(S.hub)}</h1>
  <form data-do="login"><label>Name<input name="name" required autocomplete="username"></label>
  <label>Password<input name="password" type="password" required autocomplete="current-password"></label>
  <p class="err"></p><button class="btn go">Sign in</button></form></div>`;
}

/* ---------- shared bits ---------- */
const H = (icon, t) => `<div class="hd"><i>${I[icon]}</i><h2>${t}</h2></div>`;
const HUE = { Car: "sky", Home: "sun", Pet: "mint", Travel: "lilac", Other: "orange" }, WEEK = ["sky", "mint", "sun", "orange", "pink", "lilac", "sky"];
const days = n => n === 0 ? ["Today", ""] : n < 0 ? [-n, n === -1 ? "day ago" : "days ago"] : [n, n === 1 ? "day" : "days"];
function count(n, kind) {
  const [a, b] = days(n), c = kind === "policy" ? (n <= 14 ? "red" : n <= 45 ? "gold" : "") : n <= 7 ? "gold" : "";
  return `<span class="count ${c}">${n === 0 ? "<b style='font-size:15px;padding:5px 0'>Today</b>" : `<b>${a}</b><i>${b}</i>`}</span>`;
}
function calNote(st) {
  if (!S.icloud) return `<p class="note">The family calendar isn't connected yet. <button data-tab="settings">Connect it in Settings</button></p>`;
  return st && !st.ok ? `<p class="note">The calendar hasn't updated since the last problem: ${esc(st.error)}</p>` : "";
}
const on = (e, d) => e.start.slice(0, 10) <= d && e.end.slice(0, 10) >= d && !(e.start < e.end && e.end === d + "T00:00" && e.start.slice(0, 10) < d);
const colour = e => e.kind ? COL[e.kind] : e.colour;
function when(e, d) {
  if (e.allday) return "All day";
  const s = e.start.slice(0, 10) === d ? e.start.slice(11) : "", f = e.end.slice(0, 10) === d ? e.end.slice(11) : "";
  return s && f ? (s === f ? s : `${s}–${f}`) : s ? `From ${s}` : f ? `Until ${f}` : "All day";
}
function evRow(e, d) {
  return `<button class="ev" data-ev="${evs.indexOf(e)}"><i class="dot" style="background:${esc(colour(e))}"></i><time>${when(e, d)}</time><span>${esc(e.title)}${e.where ? `<small>${esc(e.where)}</small>` : ""}</span></button>`;
}
const pic = (r, name) => r.photo ? `<img class="pic" loading="lazy" alt="" src="/api/recipes/${encodeURIComponent(r.recipe || r.uid)}/photo">` : `<span class="pic k${[...(name || "?")].reduce((a, c) => a + c.charCodeAt(0), 0) % 6}" aria-hidden="true">${esc((name || "?")[0].toUpperCase())}</span>`;

/* ---------- today ---------- */
async function pToday() {
  const t = await api("today"); evs = t.events;
  const list = [];
  for (let i = 0; i < 7; i++) {
    const d = iso(add(D(t.today), i)), e = evs.filter(x => on(x, d));
    if (!e.length && i) continue;
    list.push(`<div class="day ${i ? "" : "now"}"><div class="d"><b>${D(d).getDate()}</b><span>${i ? show(d, { weekday: "short" }) : "Today"}</span></div><div>${e.map(x => evRow(x, d)).join("") || `<p class="none">Nothing on today</p>`}</div></div>`);
  }
  const m = t.meals.filter(x => x.day === t.today), tm = t.meals.filter(x => x.day !== t.today);
  const meal = x => `<button class="supper" ${x.recipe ? `data-tab="recipe/${esc(x.recipe)}"` : "disabled"}>${pic(x, x.name)}<span><span class="soft small">${esc(x.slot)}</span><b>${esc(x.name)}</b></span></button>`;
  const up = [...t.policies.map(p => ({ n: p.days, k: "policy", t: `${p.kind} insurance`, s: `${p.name}, renews ${show(p.renews, { day: "numeric", month: "long" })}`, a: `data-pol="${p.id}"` })),
    ...t.specials.map(p => ({ n: p.days, k: "special", t: p.title, s: show(p.next, { weekday: "long", day: "numeric", month: "long" }) + (p.turning ? (p.kind === "birthday" ? `, turning ${p.turning}` : `, ${p.turning} years`) : ""), a: 'data-tab="dates"', c: cardTick(p) }))].sort((a, b) => a.n - b.n);
  return `<div class="head"><h1>${show(t.today, { weekday: "long", day: "numeric", month: "long" })}</h1><button class="btn go" data-act="newev">Add event</button></div>${calNote(t.status)}
  <div class="two"><section class="card a a-sky">${H("calendar", "Next 7 days")}${list.join("")}</section>
  <div class="stack"><section class="card a a-mint">${H("meals", "Today's meals")}${m.map(meal).join("") || `<p class="soft">${S.paprika ? "Nothing planned for today." : "Connect Paprika in Settings to see your meal plan."}</p>`}
  ${tm.length ? `<p class="soft small" style="margin-top:14px">Tomorrow: ${tm.map(x => esc(x.name)).join(", ")}</p>` : ""}</section>
  <section class="card a a-pink">${H("dates", "Coming up")}${up.map(u => `<div class="duo"><button class="up" ${u.a}>${count(u.n, u.k)}<span><b>${esc(u.t)}</b><br><span class="soft small">${esc(u.s)}</span></span></button>${u.c || ""}</div>`).join("") || `<p class="soft">No birthdays, anniversaries or renewals in the next few weeks.</p>`}</section></div></div>`;
}

/* ---------- calendar ---------- */
let calView = "month"; try { calView = localStorage.getItem("calview") || "month"; } catch { /* private window */ }
const calHead = title => `<div class="head cal"><h1>${title}</h1><div class="seg" role="group" aria-label="Calendar view">${[["month", "Month"], ["week", "Week"]].map(([k, n]) => `<button data-view="${k}" aria-pressed="${calView === k}">${n}</button>`).join("")}</div><button class="btn" data-act="now">Today</button><button class="icon" data-act="mprev" aria-label="Previous ${calView}">${I.prev}</button><button class="icon" data-act="mnext" aria-label="Next ${calView}">${I.next}</button><button class="btn go" data-act="newev">Add event</button></div>`;
async function pWeek() {
  const a = monday(D(sel)), z = add(a, 6), j = await api(`events?from=${iso(a)}&to=${iso(add(a, 7))}`), now = iso(new Date());
  evs = j.events;
  const m = { month: "long" }, title = `${a.getDate()}${a.getMonth() !== z.getMonth() ? " " + a.toLocaleDateString("en-GB", m) : ""} to ${z.getDate()} ${z.toLocaleDateString("en-GB", { month: "long", year: "numeric" })}`;
  return `${calHead(title)}${calNote(j.status)}<div class="cweek">${[...Array(7)].map((_, i) => {
    const d = iso(add(a, i)), e = evs.filter(v => on(v, d));
    return `<section class="${d === now ? "today" : ""} ${d === sel ? "sel" : ""}"><button class="wh" data-day="${d}" aria-label="Choose ${show(d, { weekday: "long", day: "numeric", month: "long" })}"><span>${show(d, { weekday: "short" })}</span><b>${D(d).getDate()}</b></button><div>${e.map(v => `<button class="wev" style="--c:${esc(colour(v))}" data-ev="${evs.indexOf(v)}"><small>${when(v, d)}</small>${esc(v.title)}${v.where ? `<small>${esc(v.where)}</small>` : ""}</button>`).join("") || `<p class="none">Nothing on</p>`}</div></section>`; }).join("")}</div>`;
}
async function pCalendar() {
  if (calView === "week") return pWeek();
  const first = new Date(cur.getFullYear(), cur.getMonth(), 1), a = monday(first), last = new Date(cur.getFullYear(), cur.getMonth() + 1, 0);
  const n = Math.ceil((Math.round((last - a) / 864e5) + 1) / 7) * 7, j = await api(`events?from=${iso(a)}&to=${iso(add(a, n))}`);
  evs = j.events; const now = iso(new Date());
  const cells = [...Array(n)].map((_, i) => {
    const x = add(a, i), d = iso(x), e = evs.filter(v => on(v, d));
    return `<button class="cell ${x.getMonth() !== cur.getMonth() ? "out" : ""} ${d === now ? "today" : ""} ${d === sel ? "sel" : ""}" data-day="${d}" aria-label="${show(d, { weekday: "long", day: "numeric", month: "long" })}, ${e.length} event${e.length === 1 ? "" : "s"}"><span class="n">${x.getDate()}</span><span class="chips">${e.slice(0, 3).map(v => `<span class="chip" style="--c:${esc(colour(v))}">${v.allday ? "" : esc(v.start.slice(0, 10) === d ? v.start.slice(11) + " " : "")}${esc(v.title)}</span>`).join("")}</span>${e.length > 3 ? `<span class="more">${e.length - 3} more</span>` : ""}</button>`;
  });
  return `${calHead(cur.toLocaleDateString("en-GB", { month: "long", year: "numeric" }))}${calNote(j.status)}
  <div class="month">${["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"].map(d => `<div class="wd">${d}</div>`).join("")}${cells.join("")}</div><section class="card a a-sky" style="margin-top:20px" id="dayl">${dayList()}</section>`;
}
function dayList() {
  const e = evs.filter(v => on(v, sel));
  return `<h2 style="margin-bottom:8px">${show(sel, { weekday: "long", day: "numeric", month: "long" })}</h2>${e.map(x => evRow(x, sel)).join("") || `<p class="none">Nothing on this day</p>`}`;
}

/* ---------- meals ---------- */
function papNote(st) {
  if (!S.paprika) return `<p class="note">Paprika isn't connected yet. <button data-tab="settings">Connect it in Settings</button></p>`;
  if (st && st.busy) return `<p class="note">Copying ${st.photos ? "photos" : "recipes"} from Paprika${st.total ? `: ${st.done} of ${st.total}` : ""}. You can carry on using the app.</p>`;
  return st && st.ok === false ? `<p class="note">${esc(st.error)} Your copied recipes are still here.</p>` : "";
}
async function pMeals() {
  const [r, m] = await Promise.all([api("recipes"), api(`meals?from=${iso(week)}&to=${iso(add(week, 7))}`)]); R = r;
  if (r.status && r.status.busy) setTimeout(() => tab === "meals" && document.activeElement?.id !== "find" && draw(), 6000);
  const now = iso(new Date());
  const cats = [...new Set(r.recipes.flatMap(x => x.cats))].sort((a, b) => a.localeCompare(b)).map(c => [c, c]);
  return `<div class="head"><h1>Meals</h1><button class="btn" data-act="shopweek">Shop for the week</button><button class="btn" data-act="wnow">This week</button><button class="icon" data-act="wprev" aria-label="Previous week">${I.prev}</button><button class="icon" data-act="wnext" aria-label="Next week">${I.next}</button></div>${papNote(r.status)}
  <h2 style="margin-bottom:12px">Week of ${show(iso(week), { day: "numeric", month: "long" })}</h2>
  <div class="week">${[...Array(7)].map((_, i) => { const d = iso(add(week, i)), x = m.filter(v => v.day === d);
    return `<div class="a-${WEEK[i]} ${d === now ? "now" : ""}"><h3>${show(d, { weekday: "short", day: "numeric" })}</h3>${x.map(v => `<button ${v.recipe ? `data-tab="recipe/${esc(v.recipe)}"` : "disabled"}><small>${esc(v.slot)}</small>${esc(v.name)}</button>${v.own ? `<button class="rm" data-delplan="${v.own}" aria-label="Remove ${esc(v.name)}">Remove</button>` : ""}`).join("") || `<p class="soft small" style="padding-top:6px">Nothing planned</p>`}<button class="addm" data-plan="${d}" aria-label="Add a meal on ${show(d, { weekday: "long", day: "numeric", month: "long" })}">+ Add meal</button></div>`; }).join("")}</div>
  <h2>Recipes</h2><div class="tools"><input id="find" type="search" placeholder="Search by name or ingredient" aria-label="Search recipes" value="${esc(find)}"><select id="cat" aria-label="Category"><option value="">All categories</option><option value="*fav" ${cat === "*fav" ? "selected" : ""}>Favourites</option>${cats.map(c => `<option value="${esc(c[0])}" ${cat === c[0] ? "selected" : ""}>${esc(c[1])}</option>`).join("")}</select>${S.macros ? `<select id="sort" aria-label="Sort by">${opts([["name", "Sort by name"], ["carbs", "Fewest carbs"], ["kcal", "Fewest calories"], ["protein", "Most protein"]], sort)}</select>` : ""}</div><div id="recs">${recs()}</div>`;
}
const g = n => n == null ? "–" : (n >= 10 ? Math.round(n) : Math.round(n * 10) / 10) + "g";
const per = m => m.u ? `per ${m.u}` : "per serving";
const SORT = { name: 0, carbs: r => r.macros.c, kcal: r => r.macros.k, protein: r => -r.macros.p };
let sort = "name", most = 60;
function planForm(day, r) {
  dlgAct = { recipe: r && r.uid };
  open(r ? "Add to a day" : "Add a meal", `<form data-do="plan">${r ? `<p><b>${esc(r.name)}</b></p>` : `<label>Meal<input name="name" list="allrecs" required autocomplete="off" placeholder="Start typing a recipe name"><small>Pick one of your recipes, or type anything, such as Takeaway</small></label><datalist id="allrecs">${R.recipes.map(x => `<option value="${esc(x.name)}">`).join("")}</datalist>`}
  <div class="pair"><label>Day<input name="day" type="date" required value="${day}"></label><label>Meal time<select name="type">${opts([[0, "Breakfast"], [1, "Lunch"], [2, "Dinner"], [3, "Snacks"]], 2)}</select></label></div>
  <p class="soft small">This is saved in the Hub only. It isn't added to Paprika.</p><p class="err"></p><div class="acts"><button class="btn go">Add</button></div></form>`);
}
function macroCard(r) {
  const m = r.macros;
  if (!m && !S.macros) return "";
  if (!m) return `<section class="card a a-lilac" style="margin-bottom:20px"><h2>Macros</h2><p class="soft" style="margin-top:6px">Not worked out for this recipe yet.</p></section>`;
  const est = m.src === "est", note = !est ? "From the original recipe, per serving." : `Estimated from the ingredients, ${m.u ? per(m) + (/^2 tbsp|tablespoon/.test(m.u) ? "" : `, making ${m.s}`) : `for each of ${m.s} serving${m.s === 1 ? "" : "s"}`}.${m.a && !m.u ? " The recipe didn't say clearly how many it serves, so that's our guess." : ""}${m.low ? " The ingredients were vague, so treat this as rough." : ""}`;
  return `<section class="card a a-lilac" style="margin-bottom:20px"><div class="acts" style="align-items:center"><h2>Macros</h2><span class="tag ${est ? "est" : ""}">${est ? "Estimate" : "From the recipe"}</span></div>
  <div class="macros">${[["Calories", Math.round(m.k), "sun"], ["Protein", g(m.p), "pink"], ["Carbs", g(m.c), "sky"], ["Fat", g(m.f), "orange"], ["Fibre", g(m.b), "mint"]].map(x => `<div class="a-${x[2]}"><b>${x[1]}</b>${x[0]}</div>`).join("")}</div><p class="soft small">${note}</p></section>`;
}
function recs() {
  const w = find.toLowerCase().split(/\s+/).filter(Boolean);
  const x = R.recipes.filter(r => (!cat || (cat === "*fav" ? r.fav : r.cats.includes(cat))) && w.every(k => r.find.includes(k)));
  if (SORT[sort]) { const f = SORT[sort]; x.sort((a, b) => !a.macros - !b.macros || (a.macros ? f(a) - f(b) : 0)); }
  return x.length ? `<p class="soft small" style="margin-bottom:12px">${x.length} recipe${x.length === 1 ? "" : "s"}</p><div class="grid">${x.slice(0, most).map(r => `<button class="rec" data-tab="recipe/${esc(r.uid)}">${pic(r, r.name)}<span>${esc(r.name)}${r.time ? `<small>${esc(r.time)}</small>` : ""}${r.macros ? `<small>${r.macros.src === "est" ? "About " : ""}${Math.round(r.macros.k)} kcal, ${g(r.macros.c)} carbs${r.macros.u ? ` ${esc(per(r.macros))}` : ""}</small>` : ""}</span></button>`).join("")}</div>${x.length > most ? `<p style="text-align:center;margin-top:20px"><button class="btn" data-act="more">Show more</button></p>` : ""}` : `<p class="soft">${R.recipes.length ? "No recipes match. Try fewer words or another category." : "Your Paprika recipes will appear here."}</p>`;
}
const clean = t => esc(String(t).replace(/\[photo:[^\]]*\]/g, "").replace(/\[([^\]]+)\]\([^)]*\)/g, "$1").trim()).replace(/\*\*(.+?)\*\*/g, "<b>$1</b>");
async function pRecipe(uid) {
  const r = await api("recipes/" + encodeURIComponent(decodeURIComponent(uid)));
  const f = [["Serves", r.servings], ["Prep", r.prep_time], ["Cook", r.cook_time], ["Total", r.total_time], ["Difficulty", r.difficulty], ["Rating", r.rating ? `${r.rating} out of 5` : ""]].filter(x => x[1]);
  const link = /^https?:\/\//i.test(r.source_url);
  return `<div class="rhead"><div><div class="acts" style="margin-bottom:18px"><button class="btn" data-act="back">Back</button><button class="btn go" data-planrec="${esc(r.uid)}" data-name="${esc(r.name)}">Add to a day</button><button class="btn" data-shop="${esc(r.uid)}">Add to shopping list</button></div><h1>${esc(r.name)}</h1>
  <div class="facts">${f.map(x => `<div><span>${x[0]}</span>${esc(x[1])}</div>`).join("")}</div>
  ${r.description ? `<p class="prose">${clean(r.description)}</p>` : ""}<p class="soft small" style="margin-top:12px">${r.categories.map(esc).join(", ")}</p>
  ${r.source || link ? `<p class="small" style="margin-top:6px">${link ? `<a href="${esc(r.source_url)}" target="_blank" rel="noopener noreferrer">${esc(r.source || "Original recipe")}</a>` : esc(r.source)}</p>` : ""}</div>
  ${r.photo ? `<img alt="" src="/api/recipes/${encodeURIComponent(r.uid)}/photo">` : ""}</div>
  ${macroCard(r)}<div class="cook"><section class="card a a-sun"><h2>Ingredients</h2><ul>${r.ingredients.split("\n").filter(x => x.trim()).map(x => `<li class="${/:\s*$/.test(x) ? "h" : ""}">${clean(x)}</li>`).join("")}</ul></section>
  <section class="card a a-mint"><h2>Method</h2><p class="prose">${clean(r.directions)}</p>${r.notes ? `<h2 style="margin-top:24px">Notes</h2><p class="prose">${clean(r.notes)}</p>` : ""}${r.nutritional_info ? `<h2 style="margin-top:24px">Nutrition</h2><p class="prose">${clean(r.nutritional_info)}</p>` : ""}</section></div>`;
}

/* ---------- birthdays ---------- */
let specials = [];
const cardTick = s => `<button class="cardtick" data-card="${s.id}" aria-pressed="${!!s.card}" aria-label="Card ordered: ${esc(s.title)}"><span class="box">${svg('<path d="M5 12.500l4.500 4.500L19 7.500"/>')}</span>Card ordered</button>`;
async function pDates() {
  specials = await api("specials");
  const row = s => `<div class="duo"><button class="up" data-spec="${s.id}">${count(s.days, "special")}<span><b>${esc(s.title)}</b><br><span class="soft small">${show(s.next, { weekday: "long", day: "numeric", month: "long" })}${s.turning ? (s.kind === "birthday" ? `, turning ${s.turning}` : `, ${s.turning} years`) : ""}${s.note ? `. ${esc(s.note)}` : ""}</span></span></button>${cardTick(s)}</div>`;
  const sec = (k, n) => `<section class="card a a-${k === "birthday" ? "pink" : "lilac"}">${H("dates", n)}${specials.filter(s => s.kind === k).map(row).join("") || `<p class="soft">None added yet.</p>`}</section>`;
  return `<div class="head"><h1>Birthdays and anniversaries</h1><button class="btn go" data-act="newspec">Add a date</button></div>${calNote()}<div class="two" style="grid-template-columns:repeat(auto-fit,minmax(min(100%,320px),1fr))">${sec("birthday", "Birthdays")}${sec("anniversary", "Anniversaries")}</div>`;
}
const opts = (list, v) => list.map(([k, n]) => `<option value="${esc(k)}" ${String(k) === String(v) ? "selected" : ""}>${esc(n)}</option>`).join("");
const MON = [...Array(12)].map((_, i) => [i + 1, new Date(2024, i, 1).toLocaleDateString("en-GB", { month: "long" })]);
function open(title, html) { dlg.innerHTML = `<div class="dh"><h2 id="dlgtitle">${esc(title)}</h2><button class="icon" data-act="close" aria-label="Close">${I.x}</button></div><div class="db">${html}</div>`; if (!dlg.open) dlg.showModal(); dlg.scrollTop = 0; }
function specForm(s) {
  dlgAct = { id: s && s.id }; const v = s || { kind: "birthday", month: new Date().getMonth() + 1, day: "", remind: 7 };
  open(s ? "Edit date" : "Add a date", `<form data-do="spec"><label>Type<select name="kind">${opts([["birthday", "Birthday"], ["anniversary", "Anniversary"]], v.kind)}</select></label>
  <label>Name<input name="name" required value="${esc(v.name)}"><small>For example Mum, or Our wedding</small></label>
  <div class="pair"><label>Day<input name="day" type="number" min="1" max="31" required value="${esc(v.day)}"></label><label>Month<select name="month">${opts(MON, v.month)}</select></label></div>
  <div class="pair"><label>Year<input name="year" type="number" min="1800" max="${new Date().getFullYear()}" value="${esc(v.year)}"><small>Leave empty if you don't know</small></label>
  <label>Early reminder<select name="remind">${opts([[0, "On the day only"], [1, "1 day before"], [3, "3 days before"], [7, "1 week before"], [14, "2 weeks before"], [30, "30 days before"]], v.remind)}</select></label></div>
  <label>Notes<textarea name="note" placeholder="Present ideas, sizes">${esc(v.note)}</textarea></label><p class="err"></p>
  <div class="acts"><button class="btn go">Save</button>${s ? `<button type="button" class="btn bad" data-act="delspec">Delete</button>` : ""}</div></form>`);
}

/* ---------- insurance ---------- */
let pols = [];
async function pInsurance() {
  pols = await api("policies");
  const tot = pols.reduce((a, p) => a + (p.pence || 0), 0);
  return `<div class="head"><h1>Insurance</h1><button class="btn go" data-act="newpol">Add a policy</button></div>
  ${tot ? `<p class="soft" style="margin:-8px 0 18px">${money(tot)} a year across ${pols.length} ${pols.length === 1 ? "policy" : "policies"}</p>` : ""}
  ${pols.length ? `<div class="pol">${pols.map(p => `<button class="card a-${HUE[p.kind]}" data-pol="${p.id}">${count(p.days, "policy")}<span style="min-width:0"><h2>${esc(p.name)}</h2><span class="soft">${esc([p.kind + " insurance", p.insurer].filter(Boolean).join(", "))}</span><br><span class="small">${p.days < 0 ? "Was due" : "Renews"} ${show(p.renews)}</span>${p.pence != null ? `<br><span class="small">${money(p.pence)} a year</span>` : ""}</span></button>`).join("")}</div>` : `<section class="card"><h2>No policies yet</h2><p class="soft" style="margin-top:8px">Add your car and home insurance and the Hub will remind you in time to get quotes. It keeps each year's price so you can see what changed.</p></section>`}`;
}
async function polView(id) {
  pols = await api("policies"); const p = pols.find(x => x.id === +id); if (!p) return;
  dlgAct = { id: p.id }; const last = p.past[0], diff = last && last.pence != null && p.pence != null ? p.pence - last.pence : null;
  const L = [["Type", `${p.kind} insurance`], ["Insurer", p.insurer], ["Policy number", p.number], ["Cover", p.cover], ["Who's covered", p.people], ["Started", p.starts && show(p.starts)], ["Renews", `${show(p.renews)}${p.auto ? "\nRenews automatically unless you cancel" : "\nDoesn't renew by itself"}`],
    ["Price", p.pence != null ? `${money(p.pence)} a year${p.monthly ? ", paid monthly" : ""}${diff ? `\n${money(Math.abs(diff))} ${diff > 0 ? "more" : "less"} than last year` : ""}` : ""], ["Excess", p.excess], ["Notes", p.notes]].filter(x => x[1]);
  const docs = (d, del) => d.map(x => `<div class="acts" style="align-items:center"><a href="/api/docs/${x.id}" target="_blank" rel="noopener">${esc(x.name)}</a>${del ? `<button class="icon" style="margin-left:auto" data-deldoc="${x.id}" aria-label="Remove ${esc(x.name)}">${I.x}</button>` : ""}</div>`).join("");
  open(p.name, `<dl class="dl">${L.map(x => `<dt>${x[0]}</dt><dd>${esc(x[1])}</dd>`).join("")}
  ${p.phone ? `<dt>Phone</dt><dd><a href="tel:${esc(p.phone.replace(/[^\d+]/g, ""))}">${esc(p.phone)}</a></dd>` : ""}${/^https?:/i.test(p.web) ? `<dt>Website</dt><dd><a href="${esc(p.web)}" target="_blank" rel="noopener noreferrer">${esc(p.web.replace(/^https?:\/\//, ""))}</a></dd>` : ""}</dl>
  <div class="acts"><button class="btn go" data-act="renewpol">Renewed or switched</button><button class="btn" data-act="editpol">Edit</button></div>
  <div><h3 style="margin-bottom:8px">Documents</h3>${docs(p.docs, 1)}<label class="btn" style="margin-top:8px;display:inline-flex">Add a document<input type="file" id="doc" accept=".pdf,.jpg,.jpeg,.png,.heic,.docx" style="position:absolute;width:1px;height:1px;min-height:0;opacity:0;padding:0"></label><p class="err"></p></div>
  ${p.past.length ? `<div><h3>Previous years</h3><table><tr><th>Renewed</th><th>Insurer</th><th class="r">Price</th></tr>${p.past.map(q => `<tr><td>${show(q.renews, { month: "short", year: "numeric" })}</td><td>${esc(q.insurer)}${docs(q.docs)}</td><td class="r">${money(q.pence)}</td></tr>`).join("")}</table></div>` : ""}`);
}
function polForm(p, renew) {
  const v = Object.assign({ kind: "Car", remind: 28, auto: 0 }, p); dlgAct = { id: p && p.id, renew };
  if (renew) { v.starts = p.renews; const [y, ...r] = p.renews.split("-"); v.renews = [+y + 1, ...r].join("-").replace(/^(\d+)-02-29$/, "$1-02-28"); v.pence = null; }
  const i = (n, l, x = "") => `<label>${l}<input name="${n}" value="${esc(v[n])}" ${x}></label>`;
  open(renew ? "New policy year" : p ? "Edit policy" : "Add a policy", `${renew ? `<p class="soft">Last year's details are kept. Change anything that's different, including the insurer and policy number if you've switched.</p>` : ""}<form data-do="pol">
  <div class="pair"><label>Type<select name="kind">${opts(S.kinds.map(k => [k, k]), v.kind)}</select></label>${i("name", "What it covers", 'required placeholder="Car and reg, or address"')}</div>
  <div class="pair">${i("insurer", "Insurer")}${i("number", "Policy number", 'autocomplete="off"')}</div>
  <div class="pair">${i("starts", "Start date", 'type="date"')}${i("renews", "Renewal date", 'type="date" required')}</div>
  <div class="pair"><label>Price for the year (£)<input name="price" inputmode="decimal" value="${v.pence != null ? (v.pence / 100).toFixed(2) : ""}"></label>${i("excess", "Excess")}</div>
  <label class="tick"><input type="checkbox" name="monthly" ${v.monthly ? "checked" : ""}>Paid monthly</label>
  <label class="tick"><input type="checkbox" name="auto" ${v.auto ? "checked" : ""}>Renews automatically</label>
  <label>Remind us to get quotes<select name="remind">${opts([[0, "No reminder"], [14, "2 weeks before"], [21, "3 weeks before"], [28, "4 weeks before"], [42, "6 weeks before"], [60, "60 days before"]], v.remind)}</select></label>
  ${i("cover", "Cover", 'placeholder="Comprehensive, or buildings and contents"')}${i("people", "Who\'s covered", 'placeholder="Named drivers or policyholders"')}
  <div class="pair">${i("phone", "Phone for claims", 'type="tel"')}${i("web", "Website")}</div>
  <label>Notes<textarea name="notes" placeholder="No-claims years, mileage, extras">${esc(v.notes)}</textarea></label><p class="err"></p>
  <div class="acts"><button class="btn go">${renew ? "Start new year" : "Save"}</button>${p && !renew ? `<button type="button" class="btn bad" data-act="delpol">Delete</button>` : ""}</div></form>`);
}

/* ---------- events ---------- */
const REP = [["", "Doesn't repeat"], ["daily", "Every day"], ["weekly", "Every week"], ["fortnightly", "Every 2 weeks"], ["monthly", "Every month"], ["yearly", "Every year"]];
const ALR = [["", "No alert"], ["0", "At the start"], ["15", "15 minutes before"], ["60", "1 hour before"], ["120", "2 hours before"], ["1440", "1 day before"], ["10080", "1 week before"]];
function evForm(v, url) {
  dlgAct = { url }; const c = (L, x) => x === "custom" ? [["custom", "Keep as it is"], ...L] : L;
  open(url ? "Edit event" : "Add event", `<form data-do="ev"><label>Title<input name="title" required value="${esc(v.title)}"></label>
  <label class="tick"><input type="checkbox" name="allday" ${v.allday ? "checked" : ""}>All day</label>
  <div class="pair"><label>Starts<input name="sd" type="date" required value="${v.start.slice(0, 10)}"></label><label class="tm">Time<input name="st" type="time" value="${v.start.slice(11) || "09:00"}"></label></div>
  <div class="pair"><label>Ends<input name="ed" type="date" required value="${v.end.slice(0, 10)}"></label><label class="tm">Time<input name="et" type="time" value="${v.end.slice(11) || "10:00"}"></label></div>
  <p class="span small" style="color:var(--gold);font-weight:700;margin:-6px 0 0"></p><label>Where<input name="where" value="${esc(v.where)}"></label>
  <div class="pair"><label>Repeat<select name="repeat">${opts(c(REP, v.repeat), v.repeat)}</select></label><label>Repeat until<input name="until" type="date" value="${esc(v.until)}"><small>Optional</small></label></div>
  <label>Alert<select name="alert">${opts(c(ALR, v.alert), v.alert)}</select></label><label>Notes<textarea name="notes">${esc(v.notes)}</textarea></label>
  ${url && v.repeat ? `<p class="soft small">This is a repeating event. Changes apply to all of it.</p>` : ""}<p class="err"></p><div class="acts"><button class="btn go">Save</button></div></form>`); allDay(); keepLength($("form[data-do=ev]"), "");
}
/* Moving the start moves the end with it, so an event keeps its length. */
const stamp = (d, t) => { const x = D(d), [h, m] = (t || "00:00").split(":"); return new Date(x.getFullYear(), x.getMonth(), x.getDate(), +h, +m); };
function keepLength(f, what) {
  const all = f.allday.checked, old = f.dataset.from && f.dataset.from.split("T");
  if (["sd", "st"].includes(what) && old && f.sd.value && f.ed.value && (all || (f.st.value && f.et.value))) {
    if (all) f.ed.value = iso(add(D(f.sd.value), Math.max(0, Math.round((D(f.ed.value) - D(old[0])) / 864e5))));
    else {
      const len = stamp(f.ed.value, f.et.value) - stamp(old[0], old[1]), z = new Date(+stamp(f.sd.value, f.st.value) + (len >= 0 ? len : 36e5));
      f.ed.value = iso(z); f.et.value = `${pad(z.getHours())}:${pad(z.getMinutes())}`;
    }
  }
  if (f.sd.value && (all || f.st.value)) f.dataset.from = `${f.sd.value}T${f.st.value || "00:00"}`;
  const n = f.sd.value && f.ed.value ? Math.round((D(f.ed.value) - D(f.sd.value)) / 864e5) : 0;
  f.querySelector(".span").textContent = n > 0 ? `This runs over ${n + 1} days.` : n < 0 ? "The end is before the start." : "";
}
function allDay() { const f = $("form[data-do=ev]"); if (f) f.querySelectorAll(".tm").forEach(x => x.style.visibility = f.allday.checked ? "hidden" : ""); }
function newEvent() {
  if (!S.icloud) { toast("Connect the family calendar first"); return go("settings"); }
  const d = tab === "calendar" ? sel : iso(new Date());
  evForm({ title: "", start: d + "T09:00", end: d + "T10:00", where: "", notes: "", repeat: "", until: "", alert: "" });
}
async function evView(e) {
  if (e.kind === "policy") return polView(e.id);
  if (e.kind === "special") return go("dates");
  dlgAct = { ev: e }; let m = {}; if (e.edit) m = await api("event?url=" + encodeURIComponent(e.url));
  const same = e.start.slice(0, 10) === e.end.slice(0, 10), f = { weekday: "short", day: "numeric", month: "long" };
  const t = e.allday ? show(e.start, f) + (same ? "" : ` to ${show(e.end, f)}`) : `${show(e.start, f)}, ${e.start.slice(11)} to ${same ? "" : show(e.end, f) + ", "}${e.end.slice(11)}`;
  const ok = e.edit && !m.invite;
  open(e.title, `<dl class="dl"><dt>When</dt><dd>${t}</dd>${m.repeat ? `<dt>Repeats</dt><dd>${esc((REP.find(r => r[0] === m.repeat) || [0, "Yes"])[1])}${m.until ? ` until ${show(m.until)}` : ""}</dd>` : ""}${e.where ? `<dt>Where</dt><dd>${esc(e.where)}</dd>` : ""}${e.notes ? `<dt>Notes</dt><dd>${esc(e.notes)}</dd>` : ""}<dt>Calendar</dt><dd>${esc(e.cal)}</dd></dl>
  ${ok ? `<p class="err"></p><div class="acts"><button class="btn go" data-act="editev">Edit</button>${m.repeat ? `<button class="btn bad" data-act="delone">Delete this one</button><button class="btn bad" style="margin-left:0" data-act="delev">Delete all</button>` : `<button class="btn bad" data-act="delev">Delete</button>`}</div>` : `<p class="soft small">${m.invite ? "This has invited guests, so change it in your phone's Calendar app." : "This calendar is shown here but can't be changed from here."}</p>`}`);
  dlgAct.m = m;
}

/* ---------- settings ---------- */
let set = {};
async function pSettings() {
  set = await api("settings"); S.icloud = !!(set.icloud && set.icloud.main); S.paprika = !!set.paprika;
  const ic = set.icloud, at = s => s && s.at ? new Date(s.at * 1000).toLocaleString("en-GB", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" }) : "";
  const pay = st => !st ? "" : st.busy ? `Copying ${st.photos ? "photos" : "recipes"}${st.total ? `: ${st.done} of ${st.total}` : ""}` : st.ok ? `Last checked ${at(st)}` : `Problem at ${at(st)}: ${st.error}`;
  return `<div class="head"><h1>Settings</h1><button class="btn" data-act="sync">Sync now</button></div><div class="two" style="grid-template-columns:repeat(auto-fit,minmax(min(100%,400px),1fr))"><div class="stack">
  <section class="card a a-sky"><h2>Family calendar</h2>${ic ? `<p class="soft small" style="margin:6px 0 14px">Signed in to iCloud as ${esc(ic.user)}. ${esc(ic.main ? (set.cal_status?.ok ? `Last synced ${at(set.cal_status)}` : set.cal_status?.error || "") : "Now choose your calendars.")}</p>
  <form data-do="cals"><label>Put new events in<select name="main" required><option value="">Choose</option>${opts(ic.calendars.filter(c => c.write).map(c => [c.url, c.name]), ic.main)}</select><small>Birthdays and renewals go in this one too</small></label>
  <fieldset style="border:0;padding:0;margin:0;display:grid;gap:10px"><legend style="font-weight:600;font-size:15px;padding:0 0 8px">Also show</legend>${ic.calendars.map(c => `<label class="tick"><input type="checkbox" name="use" value="${esc(c.url)}" ${ic.use.includes(c.url) ? "checked" : ""}><i class="dot" style="background:${esc(c.colour)};margin:0;align-self:center"></i>${esc(c.name)}</label>`).join("")}</fieldset>
  <p class="soft small">Everyone who signs in here can see the calendars you tick.</p><p class="err"></p><div class="acts"><button class="btn go">Save calendars</button><button type="button" class="btn bad" data-act="noicloud">Disconnect</button></div></form>` : `<p class="soft" style="margin:6px 0 14px">Uses a shared iCloud calendar, so everything also appears on your iPhones. You need an app-specific password from <a href="https://account.apple.com" target="_blank" rel="noopener noreferrer">account.apple.com</a>, under Sign-In and Security.</p>
  <form data-do="icloud"><label>Apple Account email<input name="user" type="email" required autocomplete="off"></label><label>App-specific password<input name="password" type="password" required autocomplete="off" placeholder="xxxx-xxxx-xxxx-xxxx"></label><p class="err"></p><button class="btn go">Connect iCloud</button></form>`}</section>
  <section class="card a a-lilac"><h2>Other calendars</h2><p class="soft" style="margin:6px 0 14px">Show another calendar by its link, such as one published from Outlook. It can be seen here but not changed.</p>${set.feeds.map(f => `<div class="acts" style="align-items:center;margin-bottom:8px"><i class="dot" style="background:${esc(f.colour)};margin:0;align-self:center"></i><span>${esc(f.name)}${f.error ? `<br><small class="err">${esc(f.error)}</small>` : ""}</span><button class="icon" style="margin-left:auto" data-delfeed="${f.id}" aria-label="Remove ${esc(f.name)}">${I.x}</button></div>`).join("")}
  <form data-do="feed"><div class="pair"><label>Name<input name="name" required></label><label>Colour<input name="colour" type="color" value="#7a6a9b" style="padding:5px"></label></div><label>ICS link<input name="url" required autocomplete="off"></label><p class="err"></p><button class="btn">Add calendar</button></form></section>
  <section class="card a a-mint"><h2>Bin collections</h2>${set.ha ? `<p class="soft" style="margin:6px 0 14px">Read from Home Assistant at ${esc(set.ha)}. ${esc(pay(set.bin_status))}</p><button class="btn bad" data-act="noha">Disconnect</button>` : `<p class="soft" style="margin:6px 0 14px">Shows the collection dates that Home Assistant already has. Nothing is changed in Home Assistant.</p><form data-do="ha"><label>Home Assistant address<input name="url" required autocomplete="off" placeholder="http://192.168.1.20:8123"></label><label>Calendar or sensor<input name="entity" required autocomplete="off" autocapitalize="off" placeholder="calendar.my_council"><small>The bin calendar in Home Assistant, usually from the Waste Collection Schedule integration</small></label><label>Access token<input name="token" type="password" required autocomplete="off"><small>A long-lived access token from Home Assistant</small></label><p class="err"></p><button class="btn go">Connect</button></form>`}</section></div>
  <div class="stack"><section class="card a a-pink"><h2>Look</h2><label style="margin-top:12px">Day or night<select id="look">${opts([["auto", "Match this device"], ["day", "Day"], ["night", "Night"]], Theme.pick())}</select><small>Saved on this device only</small></label></section><section class="card a a-mint"><h2>Paprika</h2>${set.paprika ? `<p class="soft" style="margin:6px 0 14px">Signed in as ${esc(set.paprika)}. ${set.counts.recipes} recipes copied${set.counts.hidden ? `, with ${set.counts.hidden} duplicate or blank ones hidden` : ""}. ${esc(pay(set.pap_status))}</p><p class="soft small" style="margin-bottom:14px">Recipes and meal plans are copied from Paprika every 30 minutes. Nothing is ever changed in Paprika.</p><button class="btn bad" data-act="nopaprika">Disconnect</button>` : `<p class="soft" style="margin:6px 0 14px">Use the email and password for Paprika Cloud Sync. Recipes and meal plans are copied here, and nothing is ever changed in Paprika.</p><form data-do="paprika"><label>Paprika email<input name="email" type="email" required autocomplete="off"></label><label>Paprika password<input name="password" type="password" required autocomplete="off"></label><p class="err"></p><button class="btn go">Connect Paprika</button></form>`}</section>
  <section class="card a a-orange"><h2>Name and people</h2><form data-do="hubname" style="margin-top:14px"><label>Name of this Hub<input name="hub" required maxlength="40" value="${esc(set.hub)}" autocomplete="off"></label><p class="err"></p><button class="btn">Save name</button></form>
  <div style="margin:18px 0 6px">${set.people.map(p => `<div class="acts" style="align-items:center;margin-bottom:8px"><span>${esc(p.name)}${p.id === set.me ? " (you)" : ""}</span>${p.id === set.me ? "" : `<button class="icon" style="margin-left:auto" data-delperson="${p.id}" aria-label="Remove ${esc(p.name)}">${I.x}</button>`}</div>`).join("")}</div>
  <form data-do="person"><div class="pair"><label>Add a person<input name="name" required maxlength="40" autocomplete="off"></label><label>Their password<input name="password" type="password" minlength="8" required autocomplete="new-password"></label></div><p class="soft small">Everyone here can see and change everything in the Hub.</p><p class="err"></p><button class="btn">Add person</button></form></section>
  <section class="card a a-sun"><h2>${esc(S.me)}'s account</h2><form data-do="pw" style="margin-top:14px"><input type="text" autocomplete="username" value="${esc(S.me)}" hidden><label>Current password<input name="old" type="password" required autocomplete="current-password"></label><label>New password<input name="new" type="password" minlength="8" required autocomplete="new-password"></label><p class="err"></p><div class="acts"><button class="btn">Change password</button><button type="button" class="btn bad" data-act="logout">Sign out</button></div></form></section><p class="soft small">Version ${esc(set.version)}</p></div></div>`;
}

/* ---------- actions ---------- */
function step(n) {
  if (calView === "week") { sel = iso(add(D(sel), 7 * n)); const d = D(sel); cur = new Date(d.getFullYear(), d.getMonth(), 1); }
  else { cur = new Date(cur.getFullYear(), cur.getMonth() + n, 1); sel = iso(cur); }
  draw();
}
const done = t => { dlg.close(); toast(t); draw(); };
const ACT = {
  close: () => dlg.close(), theme: () => { Theme.set(Theme.mode() === "night" ? "day" : "night"); if (tab === "settings") draw(); }, newev: newEvent, back: () => history.length > 1 ? history.back() : go("meals"),
  now: () => { cur = new Date(); sel = iso(cur); draw(); }, mprev: () => step(-1), mnext: () => step(1),
  wnow: () => { week = monday(new Date()); draw(); }, wprev: () => { week = add(week, -7); draw(); }, wnext: () => { week = add(week, 7); draw(); },
  more: () => { most += 60; $("#recs").innerHTML = recs(); },
  newspec: () => specForm(), newpol: () => polForm(),
  editpol: () => polForm(pols.find(p => p.id === dlgAct.id)), renewpol: () => polForm(pols.find(p => p.id === dlgAct.id), true),
  editev: () => evForm(dlgAct.m, dlgAct.ev.url),
  delspec: async () => { if (!sure("delspec", "Tap again to delete")) return; await api("specials/" + dlgAct.id, "DELETE"); done("Deleted"); },
  delpol: async () => { if (!sure("delpol", "Tap again: deletes all years and documents")) return; await api("policies/" + dlgAct.id, "DELETE"); done("Policy deleted"); },
  delone: async () => { if (!sure("delone", "Tap again to delete")) return; await api("events", "DELETE", { url: dlgAct.ev.url, only: dlgAct.ev.rid }); done("Deleted"); },
  delev: async () => { if (!sure("delev", "Tap again to delete")) return; await api("events", "DELETE", { url: dlgAct.ev.url }); done("Deleted"); },
  sync: async b => { b.disabled = true; b.textContent = "Syncing"; try { const r = await api("sync", "POST"); toast(r.status && !r.status.ok ? r.status.error : "Synced"); } finally { draw(); } },
  noicloud: async () => { if (!sure("noicloud", "Tap again to disconnect")) return; await api("settings/icloud", "DELETE"); S.icloud = false; draw(); },
  noha: async () => { if (!sure("noha", "Tap again to disconnect")) return; await api("settings/ha", "DELETE"); draw(); },
  nopaprika: async () => { if (!sure("nopaprika", "Tap again to disconnect")) return; await api("settings/paprika", "DELETE"); S.paprika = false; draw(); },
  logout: async () => { await api("logout", "POST"); store.set("shop", []); store.set("shopq", []); if (window.caches) await caches.delete("hub"); S = {}; start(); }
};
function sure(a, t) { const b = $(`[data-act=${a}]`); if (b.dataset.sure) return true; b.dataset.sure = 1; b.textContent = t; return false; }
const DO = {
  setup: async f => { await api("setup", "POST", { hub: f.hub, people: [{ name: f.n1, password: f.p1 }, { name: f.n2, password: f.p2 }] }); start(); },
  login: async f => { await api("login", "POST", f); start(); },
  spec: async f => { await api("specials" + (dlgAct.id ? "/" + dlgAct.id : ""), dlgAct.id ? "PUT" : "POST", f); done("Saved"); },
  pol: async f => { const a = dlgAct; await api("policies" + (a.id ? "/" + a.id : "") + (a.renew ? "/renew" : ""), a.id && !a.renew ? "PUT" : "POST", f); done(a.renew ? "New year started" : "Policy saved"); },
  ev: async f => { const all = !!f.allday, u = dlgAct.url; await api("events", u ? "PUT" : "POST", { url: u, title: f.title, allday: all, start: all ? f.sd : `${f.sd}T${f.st}`, end: all ? f.ed : `${f.ed}T${f.et}`, where: f.where, notes: f.notes, repeat: f.repeat, until: f.repeat ? f.until : "", alert: f.alert }); done("Event saved"); },
  plan: async f => {
    const x = dlgAct.recipe ? null : R.recipes.find(v => v.name.toLowerCase() === f.name.trim().toLowerCase());
    await api("plan", "POST", { day: f.day, type: f.type, name: f.name, recipe: dlgAct.recipe || (x && x.uid) });
    week = monday(D(f.day)); done(`Added to ${show(f.day, { weekday: "long", day: "numeric", month: "long" })}`);
  },
  icloud: async f => { await api("settings/icloud", "POST", f); toast("Connected. Now choose your calendars"); draw(); },
  cals: async (f, el) => { const r = await api("settings/icloud", "PUT", { main: f.main, use: [...el.querySelectorAll("[name=use]:checked")].map(x => x.value) }); toast(r.status && !r.status.ok ? r.status.error : "Calendars saved"); draw(); },
  feed: async f => { await api("settings/feeds", "POST", f); toast("Calendar added"); draw(); },
  hubname: async f => { await api("settings/name", "PUT", f); toast("Name saved"); start(); },
  person: async f => { await api("people", "POST", f); toast(`${f.name} can now sign in`); draw(); },
  ha: async f => { await api("settings/ha", "POST", f); toast("Connected. Your bins are in the calendar"); draw(); },
  paprika: async f => { await api("settings/paprika", "POST", f); toast("Connected. Copying your recipes"); draw(); },
  pw: async f => { await api("password", "POST", f); toast("Password changed"); draw(); }
};
document.addEventListener("submit", async e => {
  e.preventDefault(); const f = e.target, b = f.querySelector("button.go,button:not([type])"), er = f.querySelector(".err");
  if (er) er.textContent = ""; if (b) b.disabled = true;
  try { await DO[f.dataset.do](Object.fromEntries(new FormData(f)), f); } catch (x) { if (er) er.textContent = x.message; } finally { if (b) b.disabled = false; }
});
document.addEventListener("click", async e => {
  if (e.target === dlg) return dlg.close();
  const b = e.target.closest("button"); if (!b) return; const d = b.dataset;
  try {
    if (d.tab) return go(d.tab);
    if (d.view) { calView = d.view; try { localStorage.setItem("calview", d.view); } catch { /* private window */ } const x = D(sel); cur = new Date(x.getFullYear(), x.getMonth(), 1); return draw(); }
    if (d.day && calView === "week") { sel = d.day; document.querySelectorAll(".cweek section").forEach(s => s.classList.toggle("sel", s.firstChild.dataset.day === sel)); return; }
    if (d.day) { sel = d.day; document.querySelectorAll(".cell").forEach(c => c.classList.toggle("sel", c.dataset.day === sel)); $("#dayl").innerHTML = dayList(); return; }
    if (d.ev) return await evView(evs[+d.ev]);
    if (d.spec) return specForm(specials.find(s => s.id === +d.spec));
    if (d.card) { const v = b.getAttribute("aria-pressed") !== "true"; await api(`specials/${d.card}/card`, "POST", { on: v }); b.setAttribute("aria-pressed", v); return; }
    if (d.pol) return await polView(d.pol);
    if (d.deldoc) { if (!d.sure) { d.sure = 1; toast("Tap again to remove it"); return; } await api("docs/" + d.deldoc, "DELETE"); return await polView(dlgAct.id); }
    if (d.delperson) { if (!d.sure) { d.sure = 1; toast("Tap again to remove them"); return; } await api("people/" + d.delperson, "DELETE"); toast("Removed"); return draw(); }
    if (d.delfeed) { await api("settings/feeds/" + d.delfeed, "DELETE"); return draw(); }
    if (d.shop) return await shopForm([d.shop], "Add to shopping list");
    if (d.tick) return change([{ do: "tick", uid: d.tick, done: b.getAttribute("aria-pressed") !== "true" }]);
    if (d.unshop) return change([{ do: "remove", uid: d.unshop }]);
    if (d.plan) return planForm(d.plan);
    if (d.planrec) return planForm(iso(new Date()), { uid: d.planrec, name: d.name });
    if (d.delplan) { await api("plan/" + d.delplan, "DELETE"); toast("Removed"); return draw(); }
    if (d.act) await ACT[d.act](b);
  } catch (x) { const er = dlg.open && dlg.querySelector(".err"); if (er) er.textContent = x.message; else toast(x.message); }
});
document.addEventListener("input", e => { if (["find", "cat", "sort"].includes(e.target.id)) { if (e.target.id === "find") find = e.target.value; else if (e.target.id === "cat") cat = e.target.value; else sort = e.target.value; most = 60; $("#recs").innerHTML = recs(); } });
document.addEventListener("change", async e => {
  const f = e.target.form;
  if (e.target.id === "look") Theme.set(e.target.value);
  if (e.target.name === "allday") allDay();
  if (f && f.dataset.do === "ev" && ["sd", "st", "ed", "et", "allday"].includes(e.target.name)) keepLength(f, e.target.name);
  if (e.target.id === "doc" && e.target.files[0]) { const x = new FormData(); x.append("file", e.target.files[0]); try { await api(`policies/${dlgAct.id}/docs`, "POST", x); await polView(dlgAct.id); } catch (er) { dlg.querySelector(".err").textContent = er.message; } }
});
dlg.addEventListener("close", () => { if (tab === "insurance") draw(); });
document.addEventListener("visibilitychange", () => { if (!document.hidden && S.me && !dlg.open && ["today", "calendar"].includes(tab)) draw(); });
