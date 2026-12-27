"use strict";
/* ---------- shopping list ----------
   The list lives on the phone. Changes go in a queue and are sent when the Hub can be reached. */
const AISLES = [
  ["Fruit and veg", /\b(onions?|shallots?|garlic|ginger|potato(es)?|carrots?|celery|celeriac|swede|parsnips?|leeks?|peppers?|chill?i(es)?|jalape(n|ñ)os?|tomato(es)?|cucumber|courgettes?|zucchinis?|aubergines?|eggplants?|squash|pumpkin|mushrooms?|spinach|kale|cabbage|lettuce|salad|rocket|arugula|watercress|broccoli|cauliflower|asparagus|avocados?|sweetcorn|corn on the cob|beets?|beetroot|radish(es)?|lemons?|limes?|oranges?|apples?|bananas?|berries|strawberries|blueberries|raspberries|blackberries|mango(es)?|pineapple|grapes|pears?|plums?|peach(es)?|cherries|rhubarb|coriander|cilantro|parsley|basil|mint|thyme|rosemary|sage|dill|chives|scallions?|spring onions?|green beans|mangetout|sugar snap|bean ?sprouts|bok choi|pak choi|sprouts|zest)\b/],
  ["Meat and fish", /\b(chicken|beef|pork|lamb|turkey|duck|bacon|ham|gammon|sausages?|chorizo|pepperoni|mince|steaks?|brisket|chuck|ribs?|meatballs?|pancetta|prosciutto|nduja|salmon|cod|haddock|tuna steaks?|fish|prawns?|shrimps?|crab|scallops?|mussels|clams|sirloin)\b/],
  ["Dairy and eggs", /\b(milk|butter|buttermilk|cream|cr(e|è)me fra(i|î)che|cheese|cheddar|mozzarella|parmesan|feta|halloumi|haloumi|ricotta|mascarpone|gruy(e|è)re|brie|paneer|quark|yogh?urt|eggs?|egg yolks?|egg whites?|margarine)\b/],
  ["Bakery", /\b(bread|rolls?|buns?|baps?|bagels?|tortillas?|wraps?|pitt?as?|naans?|ciabatta|baguettes?|brioche|croissants?|flatbreads?|crumpets?|muffins)\b/]
];
const FIRST = [
  ["Frozen", /\b(frozen|ice cream)\b/],
  ["Drinks", /\b(wine|beer|ale|stout|guinness|brandy|sherry|rum|vodka|tequila|port|cola|juice drink|sparkling water|tonic|coffee|tea ?bags?)\b/],
  ["Household", /\b(toilet|kitchen roll|foil|cling ?film|bin bags?|washing|dishwasher|detergent|bleach|shampoo|toothpaste|soap|cat food|cat litter|batteries|tissues)\b/],
  ["Store cupboard", /\b(stock|broth|bouillon|gravy|pur(e|é)e|paste|passata|tinned|tins?|cans?|canned|jars?|dried|ground|powder(ed)?|seasoning|flakes|granules|peanut butter|almond butter|coconut|butter ?beans|oil|vinegar|sauce|ketchup|mayo(nnaise)?|mustard|honey|syrup|sugar|flour|cornflour|cornstarch|baking|yeast|rice|pasta|spaghetti|penne|lasagne|noodles|breadcrumbs|panko|bread crumbs|oats|lentils|beans|chickpeas|salsa|jam|chocolate|cocoa|vanilla|sesame|nuts?|almonds?|pecans?|walnuts?|cashews?|cumin|paprika|turmeric|cinnamon|oregano|nutmeg|curry|garam|cayenne|bay lea(f|ves)|cloves|peppercorns|salt|pepper|sweetener|erythritol|allulose|inulin|xanthan|bicarbonate|cardamom|sriracha|raisins|sultanas|currants|spice|rub|ghee|tagliatelle|linguine|macaroni|fettuccine|capers|olives|miso|treacle|molasses|fennel seeds?|caraway|star anise|pesto|cornmeal|flax ?seeds?|linseed|pistachios|peanuts|hazelnuts?|pine nuts|cooking spray|crackers|dressing|swerve|psyllium|protein)\b/]
];
const ORDER = ["Fruit and veg", "Meat and fish", "Dairy and eggs", "Bakery", "Store cupboard", "Frozen", "Drinks", "Household", "Other"];
function aisle(t) {
  t = " " + t.toLowerCase().replace(/[^a-zà-ÿ ]/g, " ") + " ";
  if (/\b(garlic|spring onions?|bell|red|green|yellow|sweet) (cloves?|peppers?)\b|\bcloves? (of )?garlic\b|\b(red|green|yellow|bell|jalape(n|ñ)o|chilli) peppers?\b|\bpeppers\b/.test(t) && !/\b(jars?|powder|dried|flakes)\b/.test(t)) return "Fruit and veg";
  if (/\bground (beef|pork|turkey|chicken|lamb)\b/.test(t)) return "Meat and fish";
  if (/\b(cream cheese|cottage cheese|sour(ed)? cream|double cream|single cream|butter ?milk)\b/.test(t)) return "Dairy and eggs";
  for (const [n, r] of [...FIRST, ...AISLES]) if (r.test(t)) return n;
  return "Other";
}
/* Take "finely chopped" and similar off the end, and leave anything unclear alone. */
const PREP = /[,(–-]\s*(very |freshly |finely |roughly |thinly |thickly |coarsely |lightly |well |then |and |both )*(chopped|diced|sliced|minced|crushed|grated|shredded|peeled|cut|cored|halved|quartered|trimmed|deseeded|seeded|drained|rinsed|softened|melted|beaten|cubed|torn|crumbled|julienned|juiced|zested|mashed|pressed|divided|sifted|toasted|cooked and|skin removed|to taste|to serve|for serving|for garnish|to garnish|for dusting|for frying|for greasing|optional|plus (extra|more)|at room|room temp|cooled|defrosted|thawed|picked|washed|patted|leaves picked|about|approx|see note|or to taste|or more|if desired).*$/i;
function tidyLine(s) {
  s = String(s).replace(/\*\*|\[photo:[^\]]*\]/g, "").replace(/\[([^\]]+)\]\([^)]*\)/g, "$1").replace(/https?:\/\/\S+/g, "").replace(/^[\s•▢☐*·-]+/, "").replace(/\s+/g, " ").trim();
  const t = s.replace(PREP, "").trim();
  return (/[a-z]{3}/i.test(t) ? t : s).replace(/[,;:(\s]+$/, "").slice(0, 200);
}
const isHead = s => /:\s*$/.test(s) || /^(for the |ingredients?$|method$|to serve$|topping$|filling$|sauce$|glaze$)/i.test(s.trim()) && !/\d/.test(s);
const JUNK = /smart shopping list|turn this recipe into|powered by|add checked items|^servings?\b|^serves\b|^amount$|^ingredients? ?(methods?)?$|per portion when serving|^from your cupboard|^\(?optional\)?:?$|^1x 2x|us customary|ingredient checklist|^toppings?$|^garnish$|what.s in the kit/i;
/* Things most kitchens already have start unticked. */
const HAVE = s => /^(a |\d|½|¼|¾|\/|\.|-|–|to|\s|tsp|tbsp|teaspoons?|tablespoons?|pinch(es)?|dash(es)?|of|good|generous|large|small|little|freshly|ground|cracked|coarse|fine|sea|kosher|table|black|white|flaky|salt|and|&|pepper|cold|warm|hot|boiling|lukewarm|ice|tap|water|cups?|ml|l|litres?|fl|oz|g|to|taste|,|\(|\)|or|as|needed)+$/i.test(s) && /salt|pepper|water/i.test(s);
/* What to type into Tesco: no amounts, no instructions, and British names. */
const BRIT = [[/zucchinis?/g, "courgettes"], [/eggplants?/g, "aubergine"], [/(fresh )?cilantro( leaves)?/g, "fresh coriander"], [/scallions?|green onions?/g, "spring onions"], [/all[- ]purpose flour/g, "plain flour"], [/self[- ]rising/g, "self raising"], [/bread flour/g, "strong white bread flour"], [/(heavy|whipping|heavy whipping) cream/g, "double cream"], [/half (and|&) half/g, "single cream"], [/corn ?starch/g, "cornflour"], [/baking soda/g, "bicarbonate of soda"], [/shrimps?/g, "prawns"], [/arugula/g, "rocket"], [/(powdered|confectioners?'?) sugar/g, "icing sugar"], [/(white |granulated )+sugar/g, "granulated sugar"], [/kosher salt|coarse salt/g, "sea salt"], [/ground (beef|pork|turkey|chicken|lamb)/g, "$1 mince"], [/(chicken|beef|vegetable) broth/g, "$1 stock"], [/bell peppers?/g, "pepper"], [/tomato paste/g, "tomato puree"], [/tomato sauce/g, "passata"], [/garbanzo beans/g, "chickpeas"], [/navy beans/g, "haricot beans"], [/molasses/g, "treacle"], [/graham crackers?( crumbs)?/g, "digestive biscuits"], [/old[- ]fashioned( rolled)? oats/g, "rolled oats"], [/golden raisins/g, "sultanas"], [/canola oil/g, "rapeseed oil"], [/monterr?ey jack( cheese)?|colby jack( cheese)?/g, "monterey jack"], [/skim milk/g, "skimmed milk"], [/chil(i|e) powder/g, "chilli powder"], [/ground chuck/g, "beef mince"], [/yogh?urt/g, "yogurt"]];
function term(t) {
  let s = " " + t.toLowerCase().replace(/\([^)]*\)/g, " ").replace(/’/g, "'") + " ";
  s = s.split(/ or | \/ |;| such as | plus | see note/)[0].replace(/(\d|½|¼|¾|⅓|⅔|⅛)[\d\s½¼¾⅓⅔⅛./–x-]*(fl\.? ?oz|kg|g|ml|l|oz|lbs?|cups?|c|tsps?|tbsps?|tbs|pounds?|ounces?|teaspoons?|tablespoons?|litres?|pints?|cm|inch(es)?)?\b\.?/g, " ").replace(/[½¼¾⅓⅔⅛]/g, " ");
  for (const [a, b] of BRIT) s = s.replace(a, b);
  if (/\b(tins?|cans?|tinned|canned)\b/.test(s) && /\btomatoes\b/.test(s) && !/cherry|sundried|sun-dried/.test(s)) return "tinned chopped tomatoes";
  s = s.replace(/\b(yellow|white|sweet|brown|spanish) onions?/g, "brown onions").replace(/good-quality|good quality|best-quality/g, " ").replace(/extra[- ]virgin/g, "xvirgin").replace(/tblspn|tbspn/g, " ");
  if (/\bgarlic\b/.test(s) && !/granules|powder|salt|bread|paste/.test(s)) return "garlic";
  if (/^\s*(egg|free.range egg)s?\b/.test(s.replace(/\b(large|medium|beaten|free.range|x)\b/g, " ")) && !/noodle/.test(s)) return "free range eggs";
  s = s.replace(/^[^a-z]*(cups?|tbsps?|tsps?|teaspoons?|tablespoons?|ounces?|pounds?)\b/, " ").replace(/,.*$/, x => /boneless|skinless/.test(s.slice(0, s.indexOf(","))) ? x : " ");
  s = s.replace(/\b(a|an|of|the|few|good|handfuls?|bunch(es)?|sprigs?|stalks?|sticks?|cloves?(?! )|pinch(es)?|dash(es)?|drizzle|splash|knob|heaped|level|rounded|scant|about|approx|approximately|large|medium|small|big|thick|thin|thinly|finely|roughly|freshly|coarsely|lightly|packed|heads?|pieces?|slices?|rashers?|tins?|cans?|canned|tinned|jars?|packs?|packets?|packages?|bags?|cartons?|pots?|tubs?|each|cooked|uncooked|raw|chopped|diced|sliced|minced|crushed|grated|shredded|peeled|cubed|melted|softened|beaten|room temperature|cold|warm|ripe|extra|to taste|to serve|for frying|for dusting|for garnish|for greasing|optional|divided|ml|g|oz|x|fl|kg|lb|lbs|tbsp|tsp|and|with|into|chunks?|cubes?|strips?|your|i used|used|fresh)\b/g, " ");
  s = s.replace(/[^a-zà-ÿ' -]/g, " ").replace(/(^|\s)[-'&]+(?=\s|$)/g, " ").replace(/\s+/g, " ").trim();
  s = s.replace("xvirgin", "extra virgin").replace(/^[-\s]+/, "");
  return s.split(" ").slice(0, 5).join(" ") || tidyLine(t);
}
const same = t => term(t).split(" ").map(w => w.length > 3 ? w.replace(/(oes)$/, "o").replace(/ies$/, "y").replace(/([^s])s$/, "$1") : w).join(" ");
const tesco = t => "https://www.tesco.com/shop/en-GB/search?query=" + encodeURIComponent(t);

const store = { get(k, d) { try { return JSON.parse(localStorage.getItem(k)) ?? d; } catch { return store["_" + k] ?? d; } }, set(k, v) { store["_" + k] = v; try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* private window */ } } };
const newId = () => [...crypto.getRandomValues(new Uint8Array(16))].map(b => b.toString(16).padStart(2, "0")).join("");
let shopNote = "";
function apply(list, ops) {
  const m = new Map(list.map(i => [i.uid, { ...i }]));
  for (const o of ops) {
    if (o.do === "add" && !m.has(o.uid)) m.set(o.uid, { uid: o.uid, name: o.name, src: o.src, aisle: o.aisle, done: 0, by: S.me });
    else if (o.do === "tick" && m.has(o.uid)) m.get(o.uid).done = o.done ? 1 : 0;
    else if (o.do === "remove") m.delete(o.uid);
  }
  return [...m.values()];
}
const shopItems = () => apply(store.get("shop", []), store.get("shopq", []));
let sending = null;
function flush() {      /* one at a time, and anything added meanwhile stays queued */
  return sending = sending || (async () => {
    const q = store.get("shopq", []), stop = new AbortController(), t = setTimeout(() => stop.abort(), 7000);
    try {
      const r = await fetch("/api/shopping", { method: q.length ? "POST" : "GET", headers: { "X-Hub": "1", "Content-Type": "application/json" }, body: q.length ? JSON.stringify({ ops: q }) : undefined, signal: stop.signal });
      if (r.status === 401) { S = {}; start(); return; }
      if (!r.ok) throw 0;
      const list = await r.json();
      store.set("shopq", store.get("shopq", []).slice(q.length)); store.set("shop", list); shopNote = "";
    } catch { shopNote = "away"; }
    finally { clearTimeout(t); sending = null; }
  })();
}
async function change(ops) { store.set("shopq", [...store.get("shopq", []), ...ops]); paintShop(); await flush(); if (store.get("shopq", []).length && !shopNote) await flush(); paintShop(); }
function shopHtml() {
  const all = shopItems(), todo = all.filter(i => !i.done), got = all.filter(i => i.done), wait = store.get("shopq", []).length;
  const row = i => `<li class="${i.done ? "got" : ""}"><button class="tickit" data-tick="${i.uid}" aria-pressed="${!!i.done}"><span class="box">${i.done ? svg('<path d="M5 12.500l4.500 4.500L19 7.500"/>') : ""}</span><span>${esc(i.name)}${i.src ? `<small>${esc(i.src)}</small>` : ""}</span></button>${i.done ? "" : `<a class="tlink" href="${esc(tesco(term(i.name)))}" target="tesco" aria-label="Search Tesco for ${esc(term(i.name))}">Tesco</a>`}<button class="icon" data-unshop="${i.uid}" aria-label="Remove ${esc(i.name)}">${I.x}</button></li>`;
  return `${shopNote ? `<p class="note">You're away from the Hub. Carry on ticking and adding: ${wait ? "your changes are saved on this device and will sync when you're home." : "changes will sync when you're home."}</p>` : ""}
  ${ORDER.map((a, n) => { const x = todo.filter(i => (ORDER.includes(i.aisle) ? i.aisle : "Other") === a).sort((p, q) => same(p.name).localeCompare(same(q.name))); return x.length ? `<section class="card a a-${["mint", "pink", "sky", "sun", "orange", "lilac", "pink", "sky", "lilac"][n]} aisle"><h2>${a}</h2><ul class="shop">${x.map(row).join("")}</ul></section>` : ""; }).join("") || `<section class="card aisle wide"><h2>${got.length ? "All done" : "Nothing on the list"}</h2><p class="soft" style="margin-top:6px">${got.length ? "Everything is ticked off." : "Type something above, or open a recipe and choose Add to shopping list."}</p></section>`}
  ${got.length ? `<section class="card aisle"><div class="acts" style="align-items:center"><h2>Ticked off</h2><button class="btn" style="margin-left:auto" data-act="cleargot">Clear ticked</button></div><ul class="shop">${got.map(row).join("")}</ul></section>` : ""}
  ${all.length ? `<div class="acts wide" style="justify-content:center"><button class="btn" data-act="clearask">Clear the whole list</button></div>` : ""}`;
}
function paintShop() {
  const e = document.getElementById("shoplist"); if (!e) return;
  const h = shopHtml(); if (e.dataset.h !== h) { e.innerHTML = h; e.dataset.h = h; }
}
async function pShopping() {
  setTimeout(() => flush().then(paintShop), 0);
  return `<div class="head"><h1>Shopping</h1><button class="btn go" data-act="tescogo">Shop at Tesco</button><button class="btn" data-act="copylist">Copy list</button></div><form data-do="shop" class="addbar"><input name="name" required maxlength="200" autocomplete="off" enterkeyhint="done" placeholder="Add an item" aria-label="Add an item"><button class="btn go">Add</button></form><div id="shoplist">${shopHtml()}</div>`;
}
setInterval(() => { if (tab === "shopping" && !document.hidden && S.me) flush().then(paintShop); }, 8000);
window.addEventListener("online", () => S.me && flush().then(paintShop));

/* ---------- one search after another, for an online order ---------- */
let round = null;
const groups = () => { const m = new Map(); for (const i of shopItems().filter(i => !i.done)) { const k = same(i.name); m.has(k) ? m.get(k).push(i) : m.set(k, [i]); } return [...m.entries()].sort((a, b) => ORDER.indexOf(a[1][0].aisle) - ORDER.indexOf(b[1][0].aisle) || a[0].localeCompare(b[0])); };
function roundStep() {
  const g = round.list[round.at];
  if (!g) { round = null; open("All done", `<p>That's everything searched. ${shopItems().some(i => !i.done) ? "Anything you skipped is still on the list." : "Your whole list is ticked off."}</p><div class="acts"><a class="btn go" href="https://www.tesco.com/shop/en-GB" target="tesco">Go to Tesco</a><button class="btn" data-act="close">Close</button></div>`); return; }
  const t = term(g[1][0].name);
  open(`${round.at + 1} of ${round.list.length}`, `<div><h3 style="font-size:26px">${esc(t[0].toUpperCase() + t.slice(1))}</h3><p class="soft small" style="margin-top:4px">${g[1].length > 1 ? "You need:" : "For the list:"}</p><ul style="margin:6px 0 0;padding-left:20px">${g[1].map(i => `<li>${esc(i.name)}${i.src ? ` <span class="soft small">(${esc(i.src)})</span>` : ""}</li>`).join("")}</ul></div>
  <p class="soft small">Add it to your basket in the Tesco window, then come back here.</p>
  <div class="acts"><button class="btn go" data-act="tgot">In the basket, next</button><button class="btn" data-act="tskip">Skip</button><a class="btn" href="${esc(tesco(t))}" target="tesco">Search again</a></div>`);
}
const search = () => { const g = round.list[round.at]; if (g) openWindow(tesco(term(g[1][0].name)), "tesco"); };

async function shopForm(uids, title) {
  const rs = await api("ingredients", "POST", { uids }), on = new Set(shopItems().filter(i => !i.done).map(i => i.src));
  let n = 0;
  const parts = rs.map(r => {
    const lines = r.lines.map(x => x.trim()).filter(x => x && !JUNK.test(x));
    const html = lines.map(l => isHead(l) ? `<p class="soft small" style="font-weight:800;margin-top:6px">${esc(tidyLine(l))}</p>` : (t => /[a-z]/i.test(t) ? (n++, `<label class="tick"><input type="checkbox" name="i" data-src="${esc(r.name)}" value="${esc(t)}" ${HAVE(t) ? "" : "checked"}>${esc(t)}</label>`) : "")(tidyLine(l))).join("");
    return `<div style="display:grid;gap:9px">${rs.length > 1 ? `<h3>${esc(r.name)}</h3>` : ""}${on.has(r.name) ? `<p class="small" style="color:var(--gold);font-weight:700">Already on your list. Adding it again will double up.</p>` : ""}${html || `<p class="soft">Paprika has no ingredients saved for this one.</p>`}</div>`;
  });
  open(title, `<form data-do="shopadd">${n ? `<p class="soft">Untick anything you already have.</p>` : ""}${parts.join("")}<p class="err"></p>${n ? `<div class="acts sticky"><button class="btn go">Add to list</button><button type="button" class="btn" data-act="tickall">Tick or untick all</button></div>` : ""}</form>`);
}
Object.assign(ACT, {
  tescogo: () => { const l = groups(); if (!l.length) return toast("There's nothing on the list to search for"); round = { list: l, at: 0 }; search(); roundStep(); },
  tgot: () => { const g = round.list[round.at]; round.at++; search(); roundStep(); change(g[1].map(i => ({ do: "tick", uid: i.uid, done: true }))); },
  tskip: () => { round.at++; search(); roundStep(); },
  copylist: async () => { const l = groups().map(g => g[1].map(i => i.name).join(" + ")); if (!l.length) return toast("There's nothing on the list"); try { await navigator.clipboard.writeText(l.join("\n")); toast("List copied"); } catch { toast("Your browser wouldn't copy the list"); } },
  cleargot: () => change(shopItems().filter(i => i.done).map(i => ({ do: "remove", uid: i.uid }))),
  clearask: () => {
    const n = shopItems().length; if (!n) return;
    open("Clear the whole list?", `<p>This removes ${n === 1 ? "the 1 item" : `all ${n} items`} on the list, ticked or not, for both of you. It can't be undone.</p><div class="acts" style="margin-top:18px"><button class="btn bad" data-act="clearall">Clear the list</button><button class="btn" data-act="close">Keep it</button></div>`);
  },
  clearall: () => { dlg.close(); toast("Shopping list cleared"); return change(shopItems().map(i => ({ do: "remove", uid: i.uid }))); },
  tickall: () => { const b = [...dlg.querySelectorAll("[name=i]")], v = !b.every(x => x.checked); b.forEach(x => x.checked = v); },
  shopweek: async () => {
    const from = iso(week) < iso(new Date()) && iso(add(week, 7)) > iso(new Date()) ? iso(new Date()) : iso(week);
    const m = await api(`meals?from=${from}&to=${iso(add(week, 7))}`), u = [...new Set(m.filter(x => x.recipe).map(x => x.recipe))];
    if (!u.length) return toast("There are no recipes planned for the rest of this week");
    await shopForm(u, "Shop for the week");
  }
});
Object.assign(DO, {
  shop: async (f, el) => { el.reset(); el.name?.focus?.(); change([{ do: "add", uid: newId(), name: f.name.trim(), src: "", aisle: aisle(f.name) }]); el.querySelector("input").focus(); },
  shopadd: async (f, el) => {
    const x = [...el.querySelectorAll("[name=i]:checked")]; if (!x.length) throw Error("Tick at least one ingredient.");
    dlg.close(); toast(`Added ${x.length} item${x.length === 1 ? "" : "s"} to the shopping list`);
    await change(x.map(i => ({ do: "add", uid: newId(), name: i.value, src: i.dataset.src, aisle: aisle(i.value) })));
  }
});
PAGES.shopping = pShopping;
if ("serviceWorker" in navigator) navigator.serviceWorker.register("/sw.js").catch(() => {});
start();
