/* Aatrox — phone app for the Aatrox Capital scorecard.
   Reads the engine's output files from the private repo through GitHub's API with a read-only
   token that lives only on this device. Nothing in this public code contains data. */
"use strict";

const APP_VERSION = "v2";   // V2 beta; V1 lives one folder up
const REPO = "Kayzield909/aatrox-capital";
const API = `https://api.github.com/repos/${REPO}`;
// Which files the app reads, and each one's default: app/v2/fields.js (MANIFEST), shared with the engine.
const FILES = Object.fromEntries(Object.entries(MANIFEST.files).map(([k, f]) => [k, f.path]));
const LINKS = {
  sync: "https://github.com/Kayzield909/aatrox-capital/actions/workflows/t212-sync.yml",
  dashboard: "https://claude.ai/artifact/TcP9PAnqqYBuxmdXHWeQTT",
  t212: "https://app.trading212.com/",
  repo: "https://github.com/Kayzield909/aatrox-capital",
  secret: "https://github.com/Kayzield909/aatrox-capital/settings/secrets/actions/new",
  testPush: "https://github.com/Kayzield909/aatrox-capital/actions/workflows/test-push.yml",
  newToken: "https://github.com/settings/personal-access-tokens/new"
};
const TABS = { signals: "Signals", swing: "Swing", holdings: "Holdings", proof: "Proof", alerts: "Alerts", log: "Log" };

// ---------- tiny DOM helpers (textContent only: no data ever goes through innerHTML) ----------
const $ = (s, r = document) => r.querySelector(s);
function h(tag, attrs, ...kids) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v == null || v === false) continue;
    if (k === "class") el.className = v;
    else if (k.startsWith("on")) el.addEventListener(k.slice(2), v);
    else if (k === "style") for (const [p, val] of Object.entries(v)) el.style.setProperty(p, val);
    else el.setAttribute(k, v === true ? "" : v);
  }
  for (const k of kids.flat()) if (k != null && k !== false) el.append(k instanceof Node ? k : String(k));
  return el;
}
const SVGNS = "http://www.w3.org/2000/svg";
function s(tag, attrs, ...kids) {
  const el = document.createElementNS(SVGNS, tag);
  for (const [k, v] of Object.entries(attrs || {})) if (v != null) el.setAttribute(k, v);
  for (const k of kids.flat()) if (k != null) el.append(k instanceof Node ? k : document.createTextNode(String(k)));
  return el;
}
const store = {
  get(k) { try { return localStorage.getItem(k); } catch (e) { return null; } },
  set(k, v) { try { localStorage.setItem(k, v); } catch (e) {} },
  del(k) { try { localStorage.removeItem(k); } catch (e) {} }
};

// ---------- formatting ----------
const MON = ["Jan","Feb","Mar","Apr","May","Jun","Jul","Aug","Sep","Oct","Nov","Dec"];
const dShort = d => d ? `${Number(d.slice(8, 10))} ${MON[Number(d.slice(5, 7)) - 1]}` : "";
const dLong = d => d ? `${dShort(d)} ${d.slice(0, 4)}` : "";
function money(v, ccy) {
  if (v == null) return "n/a";
  const n = Math.abs(v) >= 1000 ? v.toLocaleString("en-GB", { maximumFractionDigits: 0 }) : v.toLocaleString("en-GB", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  if (ccy === "GBX" || ccy === "GBp") return n + "p";
  if (ccy === "GBP") return "£" + n;
  if (ccy === "EUR") return "€" + n;
  return "$" + n;
}
const num = (v, d = 1) => v == null ? "n/a" : Number(v).toFixed(d);
const pct = (v, d = 1) => v == null ? "" : (v > 0 ? "+" : "") + Number(v).toFixed(d) + "%";
const GROUP = {
  "BUY WINDOW": "buy", "WATCH": "watch", "HOLD": "hold", "WAIT": "hold",
  "TRIM REVIEW": "trim", "OVERPRICED": "trim", "SELL WARNING": "sell", "AVOID": "sell"
};
const COL = { buy: "#5fbf7a", watch: "#e9e2da", hold: "#8c7f77", trim: "#e4b550", sell: "#e5604a" };
const GROUP_LABEL = { buy: "Deep discount", watch: "Below sticker", hold: "Neutral", trim: "Above sticker", sell: "Red flags" };
const GROUP_ORDER = ["buy", "watch", "hold", "trim", "sell"];
// the scorecard signal is a Price level, not an instruction: only the Action uses verbs (V3.1)
const SIG_LABEL = s => ({ "BUY WINDOW": "Deep discount", "WATCH": "Below sticker", "HOLD": "Neutral", "WAIT": "Neutral", "TRIM REVIEW": "Above sticker",
  "OVERPRICED": "Above sticker", "SELL WARNING": "Red flags", "AVOID": "Red flags" }[s] || s);
const ACT_ORDER = ["sell", "trim", "add", "hold"];
const ACT_LABEL = { sell: "Sell / avoid", trim: "Trim", add: "Add / buy", hold: "Hold / wait" };
const ACT_BAR = { sell: "sell", trim: "trim", add: "buy", hold: "hold" };
const kindOf = r => { const a = actionOf(r.ticker); return a ? a.kind : ({ buy: "hold", watch: "hold", hold: "hold", trim: "trim", sell: "sell" })[GROUP[r.signal]] || "hold"; };
const pill = (signal) => h("span", { class: "pill g-" + (GROUP[signal] || "hold"), "data-input": "level" }, SIG_LABEL(signal));
const SCAN_GROUP = { "SELL WARNING": "sell", "ONE FLAG": "trim", "CLEAR": "buy", "NO DATA": "hold", "WATCHLIST": "watch" };
const SCAN_LABEL = { "SELL WARNING": "Sell warning", "ONE FLAG": "One flag", "CLEAR": "Clear", "NO DATA": "No data", "WATCHLIST": "On watchlist" };

// ---------- state ----------
const state = {
  token: store.get("aatrox-token"),
  data: null, fetchedAt: null, loading: false,
  tab: "signals", sigGroup: null, showHold: false, theme: "all", holdFilter: "flagged", holdQuery: "", pie: null
};
try {
  const c = JSON.parse(store.get("aatrox-data") || "null");
  if (c && c.files) { state.data = c.files; state.fetchedAt = c.fetchedAt; }
} catch (e) {}

// ---------- shortcuts that leave the app, and the V1/V2 switch ----------
(function () {
  const q = new URLSearchParams(location.search);
  const go = q.get("go");
  if (go && LINKS[go]) { location.replace(LINKS[go]); return; }
  const want = store.get("aatrox-version") || "v1";
  if (want !== APP_VERSION) location.replace((APP_VERSION === "v1" ? "v2/" : "../") + location.search + location.hash);
})();
function switchVersion(v) {
  store.set("aatrox-version", v);
  if (v !== APP_VERSION) location.href = (APP_VERSION === "v1" ? "v2/" : "../") + "#log";
}

// ---------- data ----------
async function gh(path, token) {
  const r = await fetch(`${API}/contents/${path}?ref=main`, {
    headers: { Authorization: `Bearer ${token}`, Accept: "application/vnd.github.raw+json", "X-GitHub-Api-Version": "2022-11-28" },
    cache: "no-store", referrerPolicy: "no-referrer"
  });
  if (r.status === 401) throw Object.assign(new Error("The token was refused. It may have expired or been revoked."), { auth: true });
  if (r.status === 403 || r.status === 404) throw Object.assign(new Error("The token can't read aatrox-capital. Check it has this repo and Contents: Read-only."), { auth: true });
  if (!r.ok) throw new Error(`GitHub returned ${r.status}`);
  return r.text();
}
async function loadAll(token) {
  const out = {};
  await Promise.all(Object.entries(FILES).map(async ([k, p]) => {
    try { out[k] = await gh(p, token); }
    catch (e) { if (e.auth || MANIFEST.files[k].required) throw e; out[k] = null; }
  }));
  // a required file is always there by now; any other file that is missing or empty gets its default
  return Object.fromEntries(Object.entries(MANIFEST.files).map(([k, f]) => [k,
    f.required || out[k] ? (f.text ? out[k] : JSON.parse(out[k])) : JSON.parse(JSON.stringify(f.default))]));
}
async function refresh(manual) {
  if (state.loading || !state.token) return;
  state.loading = true; $("#refresh").classList.add("spin");
  try {
    const before = unreadCount();
    const files = await loadAll(state.token);
    state.data = files; state.fetchedAt = new Date().toISOString();
    const after = unreadCount();
    if (after > before && before >= 0) playAlert(files.alerts.filter(a => tierOf(a) === "act").slice(0, after));
    store.set("aatrox-data", JSON.stringify({ files, fetchedAt: state.fetchedAt }));
    banner(null);
    render(false);
  } catch (e) {
    if (e.auth) { banner(e.message + " Open Log → Connection to replace it."); }
    else banner(state.data ? `Offline: showing data from ${fmtFetched()}.` : "Couldn't reach GitHub. Check your connection and pull down to retry.");
    if (!state.data) render(false);
  } finally {
    state.loading = false; $("#refresh").classList.remove("spin");
  }
}
function fmtFetched() {
  if (!state.fetchedAt) return "earlier";
  const d = new Date(state.fetchedAt);
  return `${dShort(state.fetchedAt.slice(0, 10))}, ${d.toTimeString().slice(0, 5)}`;
}
// Daily closes for one stock (5 years), fetched when its sheet opens; cached on the phone.
const seriesMem = {};
async function loadSeries(ticker) {
  const asof = state.data && state.data.scores[0] ? state.data.scores[0].as_of : "";
  if (seriesMem[ticker] && seriesMem[ticker].asof === asof) return seriesMem[ticker].rows;
  try {
    const c = JSON.parse(store.get("aatrox-series-" + ticker) || "null");
    if (c && c.asof === asof) { seriesMem[ticker] = c; return c.rows; }
  } catch (e) {}
  const txt = await gh(`data/daily/${ticker}.csv`, state.token);
  const rows = txt.trim().split("\n").map(l => l.split(",")).filter(p => p.length === 2)
    .map(([d, c]) => ({ d, c: Number(c) })).reverse();
  const entry = { asof, rows };
  seriesMem[ticker] = entry;
  store.set("aatrox-series-" + ticker, JSON.stringify(entry));
  return rows;
}
function banner(msg) { const b = $("#banner"); b.textContent = msg || ""; b.classList.toggle("hidden", !msg); }

// ---------- onboarding ----------
function showOnboarding(err) {
  $("#app").classList.add("hidden");
  const o = $("#onboard"); o.classList.remove("hidden"); o.textContent = "";
  const input = h("input", { type: "password", placeholder: "github_pat_…", autocomplete: "off", autocapitalize: "off", spellcheck: "false", "aria-label": "GitHub token" });
  const msg = h("div", { class: "err", role: "alert" }, err || "");
  const go = h("button", { class: "btn primary", type: "button" }, "Connect");
  go.addEventListener("click", async () => {
    const t = input.value.trim();
    if (!t) { msg.textContent = "Paste the token first."; return; }
    go.textContent = "Checking…"; go.disabled = true; msg.textContent = "";
    try {
      const files = await loadAll(t);
      state.token = t; store.set("aatrox-token", t);
      state.data = files; state.fetchedAt = new Date().toISOString();
      store.set("aatrox-data", JSON.stringify({ files, fetchedAt: state.fetchedAt }));
      o.classList.add("hidden"); showApp();
    } catch (e) { msg.textContent = e.message; go.textContent = "Connect"; go.disabled = false; }
  });
  o.append(
    markSvg("big"),
    h("h1", null, "Connect Aatrox"),
    h("p", null, "The app reads your scorecard straight from the private aatrox-capital repo. It needs a GitHub token that can only read that one repo."),
    h("ol", null,
      h("li", null, "Open ", h("a", { href: LINKS.newToken, target: "_blank", rel: "noopener" }, "GitHub → new fine-grained token"), "."),
      h("li", null, "Name ", h("b", null, "Aatrox phone"), ", expiry ", h("b", null, "1 year"), "."),
      h("li", null, "Repository access: ", h("b", null, "Only select repositories → aatrox-capital"), "."),
      h("li", null, "Permissions → Repository → ", h("b", null, "Contents: Read-only"), ". Nothing else."),
      h("li", null, "Generate, copy, paste below.")),
    input, msg, go,
    h("p", { class: "fine" }, "The token is stored only on this phone. It can't change anything, and you can revoke it on GitHub at any time. Not financial advice.")
  );
}

// ---------- shell ----------
function showApp() {
  $("#onboard").classList.add("hidden");
  $("#app").classList.remove("hidden");
  const t = (location.hash || "").slice(1);
  if (TABS[t]) state.tab = t;
  render(true);
  if (!state.fetchedAt || Date.now() - new Date(state.fetchedAt) > 60_000) refresh();
}
function setTab(t) {
  if (!TABS[t] || t === state.tab) { window.scrollTo({ top: 0, behavior: "smooth" }); return; }
  state.tab = t; history.replaceState(null, "", "#" + t);
  render(true); window.scrollTo(0, 0);
}
function render(animate) {
  document.querySelectorAll("nav#tabs button").forEach(b => b.setAttribute("aria-selected", String(b.dataset.tab === state.tab)));
  $("#title").textContent = TABS[state.tab];
  const v = $("#view"); v.textContent = "";
  const d = state.data;
  const asof = d && d.scores && d.scores[0] ? d.scores[0].as_of : null;
  $("#asof").textContent = "";
  if (asof) $("#asof").append("Run " + dShort(asof), h("br"), h("span", { class: "faint" }, "Synced " + fmtFetched()));
  if (!d) { for (let i = 0; i < 6; i++) v.append(h("div", { class: "skel" })); return; }
  ({ signals: viewSignals, swing: viewSwing, holdings: viewHoldings, proof: viewProof, alerts: viewAlerts, log: viewLog })[state.tab](v, d);
  const n = unreadCount(), badge = $("#alert-badge");
  if (badge) { badge.textContent = n > 9 ? "9+" : String(n); badge.classList.toggle("hidden", !n); }
  if (animate) { v.classList.remove("view-enter"); void v.offsetWidth; v.classList.add("view-enter"); }
}

// ---------- Signals ----------
function viewSignals(v, d) {
  const rows = d.scores;
  const inTheme = r => state.theme === "all" || (state.theme === "held" ? r.held : r.theme === state.theme || r.also_theme === state.theme);
  const themed = rows.filter(inTheme);
  // grouped by Action (V3.1): what needs you first, Hold / wait folded away
  const counts = h("div", { class: "counts four" });
  for (const g of ACT_ORDER) {
    const n = themed.filter(r => kindOf(r) === g).length;
    counts.append(h("button", { class: "count", "aria-pressed": String(state.sigGroup === g),
      onclick: () => { state.sigGroup = state.sigGroup === g ? null : g; render(false); } },
      h("div", { class: "bar bg-" + ACT_BAR[g] }), h("b", null, n), h("span", null, ACT_LABEL[g])));
  }
  const chips = h("div", { class: "chips" });
  for (const [k, label] of [["all", "All"], ["held", "Holdings"], ["Compulsory products", "Compulsory"], ["AI supply chain", "AI supply chain"], ["Both sides win", "Both sides win"], ["Fallen growth", "Fallen growth"]])
    chips.append(h("button", { class: "chip", "aria-pressed": String(state.theme === k), onclick: () => { state.theme = k; render(false); } }, label));
  const mm = marketMoodCard(d.mood && d.mood.market);
  if (mm) v.append(mm);
  const ix = d.levels && d.levels.indexes;
  if (ix && Object.values(ix).some(x => x.drawdown_pct <= -5)) v.append(h("div", { class: "card" },
    h("div", { class: "sub" }, "Correction plan · a third of spare cash at each S&P step"),
    ...Object.values(ix).map(x => h("div", { class: "hab" }, h("span", null, x.name),
      h("b", { class: x.drawdown_pct <= -10 ? "down" : "faint" }, `${x.drawdown_pct}% from high`),
      h("small", null, x.levels.map(l => `${l.pct}% at ${Math.round(l.level).toLocaleString("en-GB")}` + (x.close <= l.level ? " ✓" : "")).join(" · ")))),
    (() => { const gs = (d.gate && d.gate.stocks) || {}, soft = Object.entries(gs).filter(([, g]) => g.soft || g.exempt).map(([t, g]) => t + (g.exempt ? " (exempt now)" : ""));
      return soft.length ? h("div", { class: "hab" }, h("span", null, "Gate soft-closed, quality 35+"), h("b", { class: "faint" }, String(soft.length)),
        h("small", null, soft.join(" · ") + (d.gate.correction.exempt_active ? "" : " · buyable from the correction list once the S&P step at −10% is hit"))) : null; })(),
    h("div", { class: "note" }, "You get an alert with the buy list at each step. Quality 35+ first, and from −10% those can be bought even with the trend gate closed; nothing under 25.")));
  const due = Object.values((d.trims && d.trims.plans) || {}).filter(r => r.plan && (r.plan.stage_now === 1 || r.plan.stage_now === 2 || r.plan.stop_hit));
  if (due.length) v.append(h("div", { class: "card trimdue" }, h("div", { class: "sub" }, "Trims due"),
    ...due.map(r => h("button", { class: "trow", type: "button", onclick: () => openStock(r.ticker) }, logo(r.ticker),
      h("b", null, r.ticker), h("span", says(r.plan.stop_hit ? "Sell" : "Trim", r.ticker), r.plan.stop_hit ? "Core third: sell warning" : `Stage ${r.plan.stage_now}: sell ⅓`),
      h("span", { class: "pill g-" + VB[r.valuation], ...inp("valuation") }, r.valuation)))));
  v.append(counts, chips);

  const list = themed.filter(r => !state.sigGroup || kindOf(r) === state.sigGroup)
    .sort((a, b) => ACT_ORDER.indexOf(kindOf(a)) - ACT_ORDER.indexOf(kindOf(b)) || b.score - a.score);

  v.append(h("div", { class: "h2" }, "Price vs sticker"));
  const card = h("div", { class: "card" });
  v.append(card);
  card.append(stickerChart(list.filter(r => r.price_to_sticker != null), card));
  card.append(h("div", { class: "legend" },
    h("span", null, h("i", { class: "bg-buy" }), "≤ 0.5 buy line"), h("span", null, h("i", { class: "bg-watch" }), "≤ 1.0 below sticker"),
    h("span", null, h("i", { class: "bg-trim" }), "> 1.3 above sticker")));
  const missing = list.filter(r => r.price_to_sticker == null).map(r => r.ticker);
  if (missing.length) card.append(h("div", { class: "note" }, "No sticker price: " + missing.join(", ")));

  const act = list.filter(r => kindOf(r) !== "hold"), quiet = list.filter(r => kindOf(r) === "hold");
  const open = state.sigGroup === "hold" || state.showHold || !act.length;
  v.append(h("div", { class: "h2" }, act.length ? `${act.length} to act on` : "Nothing to act on"));
  const L = h("div", { class: "list" });
  if (!list.length) L.append(h("div", { class: "empty" }, "Nothing in this filter."));
  for (const r of open ? list : act) {
    if (r === quiet[0] && act.length) L.append(h("div", { class: "h2" }, `Hold / wait · ${quiet.length}`));
    const sp = (d.sparks || {})[r.ticker];
    L.append(h("button", { class: "row", onclick: () => openStock(r.ticker) },
      h("div", { class: "l1 tl" }, logo(r.ticker),
        h("div", { class: "who" }, h("div", null, h("span", { class: "tk" }, r.ticker), r.held ? h("span", { class: "held" }, "HELD") : null, newsFlag(r.ticker)),
          h("div", { class: "nm" }, r.name)),
        sp ? Sparkline(sp.closes) : null,
        h("div", { class: "px" }, h("b", null, money(r.price, r.ccy)),
          sp ? h("span", { class: sp.chg1d_pct >= 0 ? "up" : "down" }, pct(sp.chg1d_pct, 2)) : null)),
      h("div", { class: "l2" },
        actionOf(r.ticker) ? actChip(r.ticker) : pill(r.signal), gateChip(r.ticker),
        actionOf(r.ticker) ? priceLine(r.ticker) : h("span", null, "P/sticker ", h("b", null, r.price_to_sticker == null ? "n/a" : num(r.price_to_sticker, 2) + "×")),
        r.peg != null ? h("span", null, "PEG ", h("b", null, num(r.peg, 2))) : null,
        r.vs_cost_pct != null ? h("span", { class: r.vs_cost_pct >= 0 ? "up" : "down" }, pct(r.vs_cost_pct) + " vs cost") : null,
        h("span", { class: "score" }, r.score, h("i", { style: { "--w": r.score + "%" } }))),
      actionOf(r.ticker) ? h("div", { class: "why" }, actionOf(r.ticker).reason) : null,
      r.warnings && kindOf(r) !== "sell" ? h("div", { class: "flags" }, r.warnings) : null,
      (() => { const mc = moodChips(r.ticker); return mc.length ? h("div", { class: "mchips" }, ...mc) : null; })()));
  }
  if (quiet.length && act.length && state.sigGroup !== "hold") L.append(h("button", { class: "btn ghost fold", type: "button", "aria-expanded": String(open),
    onclick: () => { state.showHold = !state.showHold; render(false); } }, open ? "Fold Hold / wait away" : `Show Hold / wait · ${quiet.length}`));
  v.append(L);
}

function stickerChart(rows, host) {
  const data = rows.slice().sort((a, b) => a.price_to_sticker - b.price_to_sticker);
  const W = Math.max(300, (host.clientWidth || 340) - 28), rowH = 24, top = 24, left = 50, right = 46;
  const H = top + rowH * Math.max(1, data.length) + 6;
  const lo = Math.log(0.15), hi = Math.log(8);
  const x = v => left + (Math.log(Math.min(8, Math.max(0.15, v))) - lo) / (hi - lo) * (W - left - right);
  const g = s("svg", { class: "chart", viewBox: `0 0 ${W} ${H}`, width: "100%", role: "img", "aria-label": "Price divided by sticker price" });
  g.append(s("rect", { x: x(0.15), y: top - 6, width: x(0.5) - x(0.15), height: H - top, fill: COL.buy, opacity: .08 }));
  g.append(s("rect", { x: x(1.3), y: top - 6, width: x(8) - x(1.3), height: H - top, fill: COL.trim, opacity: .07 }));
  for (const [v, l, anchor, dx] of [[0.5, "0.5×", "middle", 0], [1, "1.0×", "end", -3], [1.3, "1.3×", "start", 3]]) {
    g.append(s("line", { class: "ref", x1: x(v), x2: x(v), y1: top - 8, y2: H }));
    g.append(s("text", { x: x(v) + dx, y: 12, "text-anchor": anchor }, l));
  }
  data.forEach((r, i) => {
    const y = top + i * rowH + rowH / 2, grp = GROUP[r.signal] || "hold";
    g.append(s("line", { class: "grid", x1: left, x2: x(r.price_to_sticker), y1: y, y2: y }));
    g.append(s("text", { class: "tk", x: left - 8, y: y + 4, "text-anchor": "end" }, r.ticker));
    g.append(s("circle", { cx: x(r.price_to_sticker), cy: y, r: 5.5, fill: COL[grp] }));
    g.append(s("text", { x: W - 2, y: y + 4, "text-anchor": "end" }, num(r.price_to_sticker, 2) + "×"));
    const hit = s("rect", { class: "hit", x: 0, y: y - rowH / 2, width: W, height: rowH });
    hit.addEventListener("click", () => openStock(r.ticker));
    g.append(hit);
  });
  return g;
}

// ---------- Swing ----------
const SETUP_ORDER = ["AT SUPPORT", "APPROACHING", "EXTENDED", "NO SUPPORT NEAR", "SUPPORT BROKEN", "NO DATA"];
function viewSwing(v, d) {
  const rows = d.setups;
  const enter = rows.filter(r => r.swing === "ENTER").length, ready = rows.filter(r => r.swing === "READY").length;
  const at = rows.filter(r => r.setup === "AT SUPPORT").length;
  v.append(h("div", { class: "counts four" },
    countTile("buy", enter, "Enter"), countTile("watch", ready, "Ready"), countTile("trim", at, "At support"),
    countTile("hold", rows.length - enter - ready, "No trade")));
  v.append(h("p", { class: "sub" }, "A trade needs quality 25+, no sell warning, no downtrend, price at support and reward ÷ risk of 3 or more."));
  const list = rows.filter(r => r.support != null || r.target != null)
    .sort((a, b) => (a.dist_support_pct ?? 999) - (b.dist_support_pct ?? 999));
  v.append(h("div", { class: "h2" }, "Distance to stop, support and target"));
  const card = h("div", { class: "card" }); v.append(card);
  card.append(ladder(list, card));
  card.append(h("div", { class: "legend" },
    h("span", null, h("i", { class: "bg-sell" }), "stop"), h("span", null, h("i", { class: "bg-buy" }), "buy zone / target"),
    h("span", null, h("i", { class: "bg-watch" }), "price today")));
  v.append(h("div", { class: "h2" }, "Setups"));
  const L = h("div", { class: "list" });
  for (const r of rows.slice().sort((a, b) => SETUP_ORDER.indexOf(a.setup) - SETUP_ORDER.indexOf(b.setup) || (a.dist_support_pct ?? 999) - (b.dist_support_pct ?? 999))) {
    L.append(h("button", { class: "row", onclick: () => openStock(r.ticker) },
      h("div", { class: "l1" }, logo(r.ticker), h("span", { class: "tk" }, r.ticker), newsFlag(r.ticker), h("span", { class: "nm" }, r.name),
        swingPill(r)),
      h("div", { class: "l2" }, h("span", null, h("b", null, setupLabel(r.setup))),
        r.support != null ? h("span", null, "support ", h("b", null, money(r.support, r.ccy)), r.support_touches ? ` ×${r.support_touches}` : "") : null,
        r.rr != null ? h("span", null, "R:R ", h("b", null, num(r.rr, 1))) : null),
      r.swing_reason ? h("div", { class: "note" }, r.swing_reason) : null));
  }
  v.append(L);
}
const setupLabel = s => ({ "AT SUPPORT": "At support", "APPROACHING": "Approaching", "EXTENDED": "Extended", "NO SUPPORT NEAR": "No support near",
  "SUPPORT BROKEN": "Support broken", "NO DATA": "No data" }[s] || s);
function countTile(g, n, label) { return h("div", { class: "count" }, h("div", { class: "bar bg-" + g }), h("b", null, n), h("span", null, label)); }

function ladder(rows, host) {
  const W = Math.max(300, (host.clientWidth || 340) - 28), rowH = 26, top = 22, left = 50, right = 36;
  const H = top + rowH * Math.max(1, rows.length) + 4, lim = 40;
  const x = p => left + (Math.max(-lim, Math.min(lim, p)) + lim) / (2 * lim) * (W - left - right);
  const rel = (v, p) => v == null ? null : (v - p) / p * 100;
  const g = s("svg", { class: "chart", viewBox: `0 0 ${W} ${H}`, width: "100%", role: "img", "aria-label": "Swing ladder" });
  for (const p of [-30, -15, 0, 15, 30]) {
    g.append(s("line", { class: p ? "grid" : "ref", x1: x(p), x2: x(p), y1: top - 6, y2: H }));
    g.append(s("text", { x: x(p), y: 12, "text-anchor": "middle" }, (p > 0 ? "+" : "") + p + "%"));
  }
  rows.forEach((r, i) => {
    const y = top + i * rowH + rowH / 2, P = r.price;
    const st = rel(r.stop, P), su = rel(r.support, P), bz = rel(r.buy_zone_top, P), tg = rel(r.target, P);
    g.append(s("text", { class: "tk", x: left - 8, y: y + 4, "text-anchor": "end" }, r.ticker));
    if (su != null && bz != null) g.append(s("rect", { x: Math.min(x(su), x(bz)), y: y - 5, width: Math.max(2, Math.abs(x(bz) - x(su))), height: 10, rx: 3, fill: COL.buy, opacity: .35 }));
    if (st != null) g.append(s("rect", { x: x(st) - 1.5, y: y - 7, width: 3, height: 14, rx: 1, fill: COL.sell }));
    if (tg != null) g.append(s("rect", { x: x(tg) - 1.5, y: y - 7, width: 3, height: 14, rx: 1, fill: COL.buy }));
    g.append(s("circle", { cx: x(0), cy: y, r: 3.5, fill: COL.watch }));
    g.append(s("text", { x: W - 2, y: y + 4, "text-anchor": "end", class: r.rr >= 3 ? "good" : null }, r.rr == null ? "–" : num(r.rr, 1)));
    const hit = s("rect", { class: "hit", x: 0, y: y - rowH / 2, width: W, height: rowH });
    hit.addEventListener("click", () => openStock(r.ticker));
    g.append(hit);
  });
  return g;
}

// ---------- Holdings ----------
function viewHoldings(v, d) {
  const rows = d.holdings;
  const n = k => rows.filter(r => r.scan === k).length;
  const tile = (k, g, label) => h("button", { class: "count", "aria-pressed": String(state.holdFilter === k),
    onclick: () => { state.holdFilter = state.holdFilter === k ? "flagged" : k; render(false); } },
    h("div", { class: "bar bg-" + g }), h("b", null, n(k)), h("span", null, label));
  v.append(h("div", { class: "counts four" },
    tile("SELL WARNING", "sell", "Sell warning"), tile("ONE FLAG", "trim", "One flag"), tile("CLEAR", "buy", "Clear"), tile("WATCHLIST", "watch", "Watchlist")));
  const chips = h("div", { class: "chips" });
  for (const [k, label] of [["flagged", "Flagged"], ["all", "All " + rows.length]])
    chips.append(h("button", { class: "chip", "aria-pressed": String(state.holdFilter === k), onclick: () => { state.holdFilter = k; render(false); } }, label));
  v.append(chips);
  const pies = (d.cleanup && d.cleanup.pies) || [];
  if (pies.length) {
    const pc = h("div", { class: "chips" });
    const short = n => n.replace(/\s*-\s*custom$/i, "").replace(/^\(Almost\) /, "");
    for (const [k, label] of [[null, "All holdings"], ...pies.map(p => [p.name, "🥧 " + short(p.name)]), ["__none", "Not in a pie"]])
      pc.append(h("button", { class: "chip", "aria-pressed": String(state.pie === k), onclick: () => { state.pie = k; if (k) state.holdFilter = "all"; render(false); } }, label));
    v.append(pc);
    const pie = pies.find(p => p.name === state.pie);
    if (pie) v.append(...pieCleanup(pie));
  }
  for (const c of (d.cleanup && d.cleanup.closed) || [])
    v.append(h("div", { class: "note" }, `✓ ${c.name.replace(/\s*-\s*custom$/i, "")} pie closed ${dLong(c.closed)}: ${c.sold.length} sold` +
      (c.kept_as_holdings.length ? `, ${c.kept_as_holdings.length} kept as single holdings (${c.kept_as_holdings.join(", ")}).` : ".")));
  const search = h("input", { class: "search", type: "search", placeholder: "Search ticker, company, flag", value: state.holdQuery, "aria-label": "Search holdings" });
  v.append(search);
  const L = h("div", { class: "list", style: { "margin-top": "12px" } });
  v.append(L);
  const order = { "SELL WARNING": 0, "ONE FLAG": 1, "NO DATA": 2, "WATCHLIST": 3, "CLEAR": 4 };
  const draw = () => {
    L.textContent = "";
    const q = state.holdQuery.toLowerCase();
    // a search looks across every holding; the status and pie filters only apply when the box is empty
    const list = rows.filter(r => q || state.holdFilter === "all" ? true : state.holdFilter === "flagged" ? (r.scan === "SELL WARNING" || r.scan === "ONE FLAG") : r.scan === state.holdFilter)
      .filter(r => q || !state.pie || (state.pie === "__none" ? !(r.pies || []).length : (r.pies || []).includes(state.pie)))
      .filter(r => !q || [r.ticker, r.name, r.flags, r.sector].join(" ").toLowerCase().includes(q))
      .sort((a, b) => order[a.scan] - order[b.scan] || (b.n_flags || 0) - (a.n_flags || 0) || a.ticker.localeCompare(b.ticker));
    if (!list.length) L.append(h("div", { class: "empty" }, "No holdings match."));
    for (const r of list.slice(0, 150)) {
      L.append(h("button", { class: "row", onclick: () => r.scan === "WATCHLIST" ? openStock(r.ticker) : openHolding(r) },
        h("div", { class: "l1" }, logo(r.ticker), h("span", { class: "tk" }, r.ticker), h("span", { class: "nm" }, r.name || ""),
          h("span", { class: "pill g-" + SCAN_GROUP[r.scan], ...inp("scan") }, SCAN_LABEL[r.scan])),
        h("div", { class: "l2" }, actChip(r.ticker), gateChip(r.ticker), r.sector ? h("span", null, r.sector) : null, r.first_buy ? h("span", null, "since " + dShort(r.first_buy) + " " + r.first_buy.slice(0, 4)) : null,
          r.vs_cost_pct != null ? h("span", { class: r.vs_cost_pct >= 0 ? "up" : "down" }, pct(r.vs_cost_pct) + " vs cost") : r.cost_note ? h("span", null, "spin-off, no cost") : null,
          r.scan === "WATCHLIST" ? h("span", null, r.checks.replace("full scorer: ", "")) : null,
          (() => { const q = (d.reviews && d.reviews.scores || {})[r.ticker]; return q && !q.error && r.scan !== "WATCHLIST" ? h("span", { class: "g-" + (GROUP[q.signal] || "hold") }, "Scorecard: " + SIG_LABEL(q.signal)) : null; })(),
          (() => { const u = ((d.unitecon || {}).holdings || {})[r.ticker]; return u && u.verdict && u.verdict !== "Profitable" && r.scan !== "WATCHLIST" ? h("span", null, "Growth: " + u.verdict) : null; })()),
        r.flags ? h("div", { class: "flags" }, r.flags) : null));
    }
  };
  search.addEventListener("input", () => { state.holdQuery = search.value; draw(); });
  draw();
}

// ---------- Logos (company site icons from the private repo; monogram when there's none) ----------
function logo(t, big) {
  const src = state.data && state.data.logos ? state.data.logos[t] : null;
  if (src && /^data:image\/(png|x-icon);base64,/.test(src)) return h("img", { class: "logo" + (big ? " big" : ""), src, alt: "", loading: "lazy" });
  let hash = 0; for (const ch of t) hash = (hash * 31 + ch.charCodeAt(0)) % 360;
  return h("span", { class: "logo mono" + (big ? " big" : ""), style: { "--hue": String(hash) } }, t.replace(/[^A-Z]/g, "").slice(0, 2));
}

// ---------- Pie cleanup ----------
// a pie cleanup step as an Instruction mark: removals and sells say Sell, trim to target says Trim, keep says Hold;
// the review steps are questions, not instructions
const CLEANUP_SAYS = { removed: "Sell", sell: "Sell", sell_score: "Sell", write_off: "Sell", trim: "Trim", review_keep: "Hold" };
const CLEANUP_WHY = { removed: "the pie sells it at its next rebalance, nothing for you to do",
  trim: "lower its target weight in the pie; its own price isn't at a trim stage" };
function cleanupPill(c, t) {
  const [label, col] = ACT[c.action] || [c.label, "hold"], instr = CLEANUP_SAYS[c.action];
  if (!instr) return h("span", { class: "pill g-" + col, ...inp("pie-review") }, label);
  const why = agrees(instr, t) ? null : CLEANUP_WHY[c.action] || `today's Action is ${actionOf(t).action}: ${actionOf(t).reason}`;
  return h("span", null, h("span", { class: "pill g-" + col, ...says(instr, t, why) }, label), why ? h("span", { class: "mwhy" }, " · " + why) : null);
}
const ACT = { removed: ["Removed: sells at next rebalance", "trim"], sell: ["Sell: red flags", "sell"], sell_score: ["Sell: scorecard wouldn't buy", "sell"], yield_trap: ["Review: yield trap?", "trim"],
  write_off: ["Write off: delisted", "hold"], review: ["Review: couldn't score", "trim"], trim: ["Trim to target", "watch"],
  review_keep: ["Keep: scorecard would buy", "buy"], small: ["Top up or remove", "hold"] };
function cleanupDone() { try { return JSON.parse(store.get("aatrox-cleanup") || "{}"); } catch (e) { return {}; } }
function pieCleanup(pie) {
  const done = cleanupDone();
  const todo = pie.rows.filter(r => r.action !== "keep");
  const key = r => `${pie.name}|${r.ticker}|${r.action}`;
  const n = todo.filter(r => done[key(r)]).length;
  const verdict = { close: ["Close this pie", "sell"], prune: ["Prune", "trim"], keep: ["Keep", "buy"] }[pie.verdict] || ["", "hold"];
  const sum = h("div", { class: "card pie-sum" },
    h("div", { class: "pie-top" }, h("b", null, pie.name), h("span", { class: "pill g-" + verdict[1], ...inp("pie") }, verdict[0])),
    h("div", { class: "kpis" },
      kpi("Pie return", pie.return_pct == null ? "n/a" : pct(pie.return_pct), pie.source || ""),
      kpi("Median slice", pie.median_return_pct == null ? "n/a" : pct(pie.median_return_pct), `${pie.up} up · ${pie.down} down of ${pie.slices}`),
      kpi("Sell warnings", String(pie.sell_warnings), "slices with 2+ red flags"),
      kpi("Top 2 slices", pie.top2_share_pct + "%", "of the pie's value")),
    h("div", { class: "prog" }, h("i", { style: { width: (todo.length ? n / todo.length * 100 : 100) + "%" } })),
    h("div", { class: "note" }, todo.length ? `${n} of ${todo.length} cleanup steps done. Tick them off as you go; this phone remembers.` : "Nothing to clean up."),
    pie.sold ? h("div", { class: "note" }, `✓ Sold ${dLong(pie.sold.date)}: ${pie.sold.tickers.length} slices (${pie.sold.tickers.join(", ")}), confirmed by the Trading 212 sync.`) : null);
  const groups = [];
  for (const a of ["removed", "sell", "sell_score", "yield_trap", "write_off", "review", "trim", "review_keep", "small"]) {
    const items = todo.filter(r => r.action === a);
    if (!items.length) continue;
    const box = h("div", { class: "card ck" }, h("div", { class: "ckh" }, h("span", { class: "pill g-" + ACT[a][1], ...inp("pie-cleanup-group") }, ACT[a][0]), h("span", { class: "faint" }, `${items.length}`)));
    for (const r of items) {
      const k = key(r);
      const cb = h("input", { type: "checkbox", "aria-label": `Done: ${r.label} ${r.ticker}` }); cb.checked = !!done[k];
      const row = h("div", { class: "ckrow" + (done[k] ? " done" : "") }, cb, logo(r.ticker),
        h("button", { class: "ckt", type: "button", onclick: () => {
          const w = state.data.scores.find(x => x.ticker === r.ticker);
          if (w) openStock(r.ticker); else { const hh = state.data.holdings.find(x => x.ticker === r.ticker); if (hh) openHolding(hh); } } },
          h("span", null, h("b", null, r.ticker), " ", h("span", { class: r.return_pct >= 0 ? "up" : "down" }, r.return_pct == null ? "" : pct(r.return_pct, 0)), h("span", { class: "faint" }, ` · ${Number(r.share_pct).toFixed(1)}% of pie`)),
          h("small", null, r.why)));
      cb.addEventListener("change", () => {
        const dd = cleanupDone(); if (cb.checked) dd[k] = new Date().toISOString().slice(0, 10); else delete dd[k];
        store.set("aatrox-cleanup", JSON.stringify(dd)); row.classList.toggle("done", cb.checked); render(false);
      });
      box.append(row);
    }
    groups.push(box);
  }
  return [h("div", { class: "h2" }, "Pie cleanup"), sum, ...groups,
    h("div", { class: "note" }, "Rules: sell warnings go; 3%+ yield on a falling price is a trap; anything down 50%+ and off the watchlist is run through the scorecard: sell if it wouldn't buy today, watch it if it would; trim anything over 2× its target weight or on Trim review; slices under 1% are noise. Your rules, not financial advice."),
    h("div", { class: "h2" }, "Slices")];
}

// ---------- Mood ----------
const CAT = { management: "Management", legal: "Legal / regulatory", earnings: "Earnings", analyst: "Analyst",
  competition: "Competition", deals: "Deals", capital: "Capital", trade: "Trade war" };
const LENS = { management: "Management", legal: "Management", competition: "Moat", trade: "Moat", deals: "Meaning", earnings: "Numbers", analyst: "Numbers", capital: "Numbers" };
const SUBS = [
  ["wallstreetbets", "Retail euphoria and panic", "Contrarian at extremes only"],
  ["stocks", "Mainstream retail reaction to news", "Medium: is the crowd scared?"],
  ["StockMarket", "News-driven reactions", "Medium"],
  ["investing", "Buy-and-hold crowd mood", "Slow; useful when it turns"],
  ["ValueInvesting", "Value cases and bear cases", "Closest to Rule 1"],
  ["SecurityAnalysis", "Deep fundamental write-ups", "Quality over quantity"],
  ["options", "Positioning and squeeze talk", "Early warning of options-driven moves"],
  ["semiconductors", "AI supply chain news", "Industry context"],
  ["UKInvesting", "UK stocks: Aviva, Domino's, Admiral", "UK context"],
  ["dividends", "Income crowd", "Dividend context"],
  ["NVDA_Stock", "Nvidia holders", "Echo chamber: read contrarian"],
  ["AMD_Stock", "AMD holders", "Echo chamber: read contrarian"]
];
function moodOf(t) { return state.data && state.data.mood && state.data.mood.stocks ? state.data.mood.stocks[t] : null; }
function moodChips(t) {
  const m = moodOf(t); if (!m) return [];
  const out = [];
  if ((m.event_3d || []).length) out.push(h("span", { class: "mchip ev" }, "⚑ " + m.event_3d.map(x => CAT[x]).join(" · ")));
  const a = m.attention || {};
  if ((a.spike_x || 0) >= 2 && (a.mentions || 0) >= 20) out.push(h("span", { class: "mchip at" }, `Reddit ×${a.spike_x}`));
  if (m.tone_7d != null && m.tone_28d != null && Math.abs(m.tone_7d - m.tone_28d) >= 0.3)
    out.push(h("span", { class: "mchip " + (m.tone_7d < m.tone_28d ? "dn" : "upc") }, `Tone ${m.tone_7d < m.tone_28d ? "↓" : "↑"}`));
  return out;
}
function marketMoodCard(mk) {
  if (!mk) return null;
  const f = mk.facts || {};
  const col = mk.score < 25 ? "var(--sell)" : mk.score < 45 ? "#e98b5a" : mk.score <= 55 ? "var(--hold)" : mk.score <= 75 ? "#9fcf7a" : "var(--buy)";
  return h("div", { class: "card mood-mk" },
    h("div", { class: "mk-top" }, h("span", { class: "sub" }, "Market mood"), h("b", { style: { color: col } }, `${mk.score} · ${mk.label}`)),
    h("div", { class: "mk-bar" }, h("i", { style: { left: Math.max(1, Math.min(99, mk.score)) + "%" } })),
    h("div", { class: "mk-scale" }, h("span", null, "Extreme fear"), h("span", null, "Neutral"), h("span", null, "Extreme greed")),
    h("div", { class: "note" }, `VIX ${f.vix} (higher than ${f.vix_1y_percentile}% of the past year) · S&P ${f.spx_vs_200d_pct > 0 ? "+" : ""}${f.spx_vs_200d_pct}% vs 200-day · ${f.spx_1m_pct > 0 ? "+" : ""}${f.spx_1m_pct}% in a month · ${f.sectors_above_200d} sectors above 200-day`));
}
function moodSection(r) {
  const m = moodOf(r.ticker);
  if (!m) return [];
  const notes = state.data.notes && state.data.notes.notes ? state.data.notes.notes[r.ticker] : null;
  const card = h("div", { class: "card" });
  const ev = m.event_3d || [];
  if (m.trade_week) card.append(h("div", { class: "lens" }, h("b", null, "Rule 1 lens: Moat. "),
    `${Math.round((m.trade_share || 0) * 100)}% of this week's ${m.news_7d} headlines are about tariffs, export controls or sanctions. Ask whether it changes where the company can sell, or is noise.`));
  if (ev.length) card.append(h("div", { class: "lens" }, h("b", null, "Rule 1 lens: Management. "),
    `${Math.round((m.event_share || 0) * 100)}% of this week's ${m.news_7d} headlines are about ${ev.map(x => CAT[x].toLowerCase()).join(" and ")}. That's one of the four Ms, so check it before acting on the price.`));
  if (notes && notes.text) {
    card.append(h("div", { class: "mnote" }, h("div", { class: "faint" }, "Friday note · " + dShort(state.data.notes.as_of)), notes.text));
    if ((notes.sources || []).length) card.append(h("div", { class: "msrc" }, ...notes.sources.slice(0, 3).map(s => h("a", { href: s.url, target: "_blank", rel: "noopener" }, s.title))));
  }
  const a = m.attention || {}, c = m.crowd || {};
  const toneTxt = m.tone_7d == null ? "n/a" : (m.tone_7d > 0 ? "+" : "") + m.tone_7d.toFixed(2);
  const shift = m.tone_7d != null && m.tone_28d != null ? m.tone_7d - m.tone_28d : null;
  card.append(h("div", { class: "kpis mk-kpis" },
    kpi("Headline tone (week)", toneTxt, shift == null ? "no 3-week baseline" : `${shift >= 0 ? "▲" : "▼"} ${Math.abs(shift).toFixed(2)} vs prior 3 weeks`),
    kpi("News volume", `${m.news_7d} this week`, m.news_spike_x ? `×${m.news_spike_x} the usual` : "busy week, no baseline"),
    kpi("Reddit", a.rank ? `#${a.rank}` : "not ranked", a.rank ? `${a.mentions} mentions · ×${a.spike_x} vs ${a.baseline}` : "few or no mentions"),
    kpi("Stocktwits crowd", c.bull_pct == null ? "n/a" : `${c.bull_pct}% bullish`, c.posts ? `${c.bull + c.bear} tagged of ${c.posts} posts` : "US listings only")));
  const hl = m.headlines || [];
  if (hl.length) {
    const ul = h("div", { class: "hl" });
    for (const x of hl) ul.append(h("a", { class: "hli", href: x.url, target: "_blank", rel: "noopener" },
      h("i", { class: "tdot " + (x.tone > 0.2 ? "bg-buy" : x.tone < -0.2 ? "bg-sell" : "bg-hold") }),
      h("span", null, h("span", { class: "hlt" }, x.title),
        h("span", { class: "hlm" }, `${x.source} · ${dShort(x.date)}`, ...(x.types || []).map(ty => h("span", { class: "tchip" + (ty === "management" || ty === "legal" ? " ev" : "") }, CAT[ty] + (LENS[ty] ? "" : ""))))))); 
    card.append(ul);
  } else card.append(h("div", { class: "note" }, "No headlines this week."));
  card.append(h("div", { class: "note" }, "Context, not a signal: following Reddit picks hasn't beaten the market since GameStop. Mood matters most at extremes, when it lines up with a level your rules already flag."));
  return section("Catalysts & mood", card);
}
function subredditCard() {
  return h("div", { class: "card links" }, ...SUBS.map(([s, what, q]) => h("a", { href: `https://www.reddit.com/r/${s}/`, target: "_blank", rel: "noopener" },
    h("span", { class: "sr" }, h("b", null, "r/" + s), h("small", null, `${what} · ${q}`)), h("span", null, "↗"))));
}

// ---------- Proof: your record and which signals have earned trust ----------
const sgn = (v, d = 1) => v == null ? "n/a" : (v > 0 ? "+" : "") + Number(v).toFixed(d) + "%";
function habitRow(b, small) {
  const x = b.median_vs_spx12, w = x == null ? 0 : Math.min(50, Math.abs(x) / 40 * 50);
  return h("div", { class: "hab" }, h("span", null, b.bucket),
    h("b", { class: x == null ? "faint" : x >= 0 ? "up" : "down" }, x == null ? "n/a" : sgn(x) + " vs S&P"),
    h("div", { class: "hb" }, h("i", { class: x >= 0 ? "bg-buy" : "bg-sell", style: { left: (x >= 0 ? 50 : 50 - w) + "%", width: w + "%" } })),
    h("small", null, small || `${b.n12} buys with 12 months since · median ${sgn(b.median_ret12)} · beat the S&P ${b.beat_spx12_pct ?? "n/a"}% of the time`));
}
function takeaways(j, p) {
  const out = [];
  const all = Object.values(j.habits || {}).flat().filter(b => b.n12 >= 8 && b.median_vs_spx12 != null);
  if (all.length) {
    const best = all.reduce((a, b) => b.median_vs_spx12 > a.median_vs_spx12 ? b : a), worst = all.reduce((a, b) => b.median_vs_spx12 < a.median_vs_spx12 ? b : a);
    out.push(`Your worst habit: buying "${worst.bucket}". Those buys trailed the S&P 500 by ${Math.abs(worst.median_vs_spx12).toFixed(0)}% over the next year (median of ${worst.n12}).`);
    out.push(`Your best: "${best.bucket}", ${sgn(best.median_vs_spx12, 0)} vs the S&P over 12 months (${best.n12} buys).`);
  }
  const sl = j.selling || {};
  if (sl.n) out.push(`After you sold, the stock rose a further ${sgn(sl.median_after12, 0)} over the next year (median of ${sl.n} sells); ${sl.rose_20_pct}% went up another 20%+. You tend to sell winners early.`);
  const c = j.closed_own;
  if (c && c.median_days_winners != null && c.median_days_losers != null) out.push(c.median_days_losers > c.median_days_winners * 1.5
    ? `You sold winners after a median ${c.median_days_winners} days but held losers for ${c.median_days_losers}. That's why ${c.win_rate}% winners still only made ${c.profit_factor}× what the losers cost. The trim plan's thirds and stops are built to flip that.`
    : `Own picks: ${c.win_rate}% of closed trades made money; winners held ${c.median_days_winners} days, losers ${c.median_days_losers}.`);
  const b = p && p.backtest;
  if (b && b.monthly_stop && b.avg_r != null) out.push(`Swing rule backtest: stops on daily closes lost ${b.avg_r}R a trade; judged at month-end with a daily disaster stop (the rule since 15 Nov) it made ${b.monthly_stop.avg_r > 0 ? "+" : ""}${b.monthly_stop.avg_r}R. It only works on quality stocks: on your other traded names the rule lost money with any stop.`);
  return out;
}
function viewProof(v, d) {
  const j = d.journal, p = d.proof;
  v.append(selfTestCard(d));
  if (!j && !p) { v.append(h("div", { class: "card sub" }, "The trade journal and signal scorecard arrive with the next weekly run.")); return; }
  if (j) {
    const tk = takeaways(j, p);
    if (tk.length) v.append(h("div", { class: "h2" }, "What the record says"), h("div", { class: "card" }, ...tk.map(t => h("div", { class: "take" }, t))));
    const o = j.orders, c = j.closed_own, pc = j.closed_pie;
    v.append(h("div", { class: "h2" }, "Your trades"), h("div", { class: "card" },
      h("div", { class: "sub" }, `${o.total.toLocaleString("en-GB")} orders, ${dLong(o.first)} to ${dLong(o.last)}: ${o.own_buys} buys you picked, ${o.pie_buys.toLocaleString("en-GB")} pie buys (auto-invest days with 10+ orders).`),
      c ? h("div", { class: "kpis" },
        kpi("Own picks: winners", `${c.win_rate}%`, `${c.n} closed trades`),
        kpi("Median result", sgn(c.median_ret), `win ${sgn(c.median_win)} · loss ${sgn(c.median_loss)}`),
        kpi("Gains ÷ losses", c.profit_factor == null ? "n/a" : c.profit_factor + "×", "money made per £1 lost"),
        kpi("Median hold", `${c.median_days} days`, `winners ${c.median_days_winners} · losers ${c.median_days_losers}`)) : null,
      pc ? h("div", { class: "note" }, `Pie sells, for comparison: ${pc.n} closed, ${pc.win_rate}% winners, median ${sgn(pc.median_ret)}, held a median ${pc.median_days} days. That's mostly the Ark pie.`) : null));
    v.append(h("div", { class: "h2" }, "Entry habits: 12 months after you bought"));
    const hc = h("div", { class: "card" }, h("div", { class: "sub" }, `${j.habit_n} of your own buys had the price history to grade. You followed the swing rule on ${j.rule_followed_pct}% of them.`));
    const label = { gate: "Trend gate (a rule since 25 Nov 2026)", rule: "Swing rule", buyline: "Rule 1 buy line (logged since 10 Nov 2026)", trend200: "Trend", high52: "Distance from the 52-week high", rsi: "Momentum (RSI)" };
    for (const k of ["gate", "rule", "buyline", "trend200", "high52", "rsi"]) {
      const bs = (j.habits[k] || []).slice().sort((a, b) => (b.median_vs_spx12 ?? -999) - (a.median_vs_spx12 ?? -999));
      if (!bs.length) continue;
      hc.append(h("div", { class: "faint", style: { "margin-top": "12px", "font-size": ".76rem", "text-transform": "uppercase", "letter-spacing": ".06em" } }, label[k]), ...bs.map(b => habitRow(b)));
    }
    hc.append(h("div", { class: "note" }, "Small groups (under about 10 buys) can swing a lot; read them as hints."));
    v.append(hc);
    const sl = j.selling;
    if (sl && sl.n) v.append(h("div", { class: "h2" }, "After you sold"), h("div", { class: "card" },
      h("div", { class: "kpis" },
        kpi("Next 12 months", sgn(sl.median_after12), `median of ${sl.n} sells`),
        kpi("Vs the S&P", sgn(sl.median_vs_spx12), "same 12 months"),
        kpi("Rose 20%+ after", `${sl.rose_20_pct}%`, "sold too early"),
        kpi("Fell 20%+ after", `${sl.fell_20_pct}%`, "good exits")),
      h("div", { class: "note" }, "Biggest misses: " + sl.biggest_misses.map(a => `${a.ticker} ${sgn(a.after12, 0)} (sold ${dShort(a.date)} ${a.date.slice(0, 4)})`).join(", ") + "."),
      h("div", { class: "note" }, "Best exits: " + sl.best_exits.map(a => `${a.ticker} ${sgn(a.after12, 0)}`).join(", ") + ".")));
    const tl = (rows) => h("div", { class: "tlist" }, ...rows.flatMap(t => [logo(t.ticker), h("span", null, `${t.ticker} · ${t.buy_kind === "pie" ? "pie" : "own pick"}`),
      h("span", { class: "num faint" }, `${t.days}d`), h("b", { class: "num " + (t.ret >= 0 ? "up" : "down") }, sgn(t.ret, 0))]));
    v.append(h("div", { class: "h2" }, "Best and worst closed trades"), h("div", { class: "card" }, tl(j.best), h("div", { style: { height: "14px" } }), tl(j.worst)));
  }
  if (p) {
    const b = p.backtest;
    if (b) {
      const row = (lbl, a) => h("div", { class: "hab" }, h("span", null, lbl), h("b", { class: (a.m6.median_vs_spx ?? 0) >= 0 ? "up" : "down" }, sgn(a.m6.median_vs_spx) + " · 6m"),
        h("small", null, `${a.n} signals · 3m ${sgn(a.m3.median_vs_spx)} · 12m ${sgn(a.m12.median_vs_spx)} vs S&P · beat it ${a.m6.beat_pct ?? "n/a"}% at 6m`));
      v.append(h("div", { class: "h2" }, "Swing rule backtest since 2020"), h("div", { class: "card" },
        h("div", { class: "sub" }, `The swing engine replayed at every month-end on today's ${b.stocks} watchlist stocks (${b.month_ends.toLocaleString("en-GB")} month-ends). The rule fired ${b.signals} times.`),
        row("Enter (support held, closed higher)", b.enter), row("Ready (at support)", b.ready), row("Every month-end (baseline)", b.baseline),
        h("div", { class: "kpis" },
          kpi("Stop on daily closes", `${b.avg_r > 0 ? "+" : ""}${b.avg_r}R`, `${b.win_pct}% winners · ${b.outcomes.stop} stopped of ${b.closed}`),
          kpi("Month-end + disaster stop (the rule now)", `${b.monthly_stop.avg_r > 0 ? "+" : ""}${b.monthly_stop.avg_r}R`, `${b.monthly_stop.win_pct}% winners · ${b.monthly_stop.outcomes.stop} stopped of ${b.monthly_stop.closed}`)),
        h("div", { class: "note" }, "R is the result per trade in units of the risk taken (1R = the distance to the stop). Price-only: past fundamentals weren't stored, so the quality gate isn't in the test. Today's watchlist was chosen with hindsight, so all returns look better than they would have; compare the rule with the baseline, not with zero.")));
    }
    const dt = d.diptest, gl = p.gauge_live;
    if (dt) {
      const o = dt.test.out, base = o["Any uptrend day (baseline)"], gs = o["Gauge signal, draft"], yb = dt.your_buys, g26 = dt.gate_dips_10pct["2023-26"];
      const pc = x => Math.round(x * 100) + "%";
      v.append(h("div", { class: "h2" }, "Trend gate and pullback gauge"), h("div", { class: "card" },
        h("div", { class: "sub" }, `Backtest ${dLong(dt.as_of)} (${dt.cr}): ${dt.universe}. Tuned on 2019–22, judged on 2023–26.`),
        h("div", { class: "kpis" },
          kpi("Your buys, gate closed", pc(yb.gate_closed.beat12), `beat the S&P over 12 months · median ${sgn(yb.gate_closed.med12, 0)}`),
          kpi("Your buys, gate open", pc(yb.gate_open.beat12), `beat the S&P · median ${sgn(yb.gate_open.med12, 0)}`),
          kpi("10% dips 2023–26", `${pc(g26.open.beat12)} vs ${pc(g26.closed.beat12)}`, "beat the S&P at 12m, gate open vs closed"),
          kpi("Gauge vs any uptrend day", `${pc(gs.x60_beat)} vs ${pc(base.x60_beat)}`, "beat the S&P at 60 days, 2023–26")),
        h("div", { class: "note" }, `So the gate is a rule and the gauge is information only. Waiting for the "first green candle" bought ${dt.trigger_cost_pct}% higher than buying at the dip start, with no better result.`),
        gl ? h("div", { class: "hab" }, h("span", null, `Live: ${gl.signals.n} gauge signals vs ${gl.baseline.n} gate-open stock-days since ${dLong(gl.since)}`),
          h("b", { class: "faint" }, "review " + dShort(gl.review)), h("small", null, gl.verdict + " The gauge needs +2 points at 3 months over the baseline to earn a say.")) : null));
    }
    const tt = d.trimtest;
    if (tt && tt.signal) {
      const order = ["Undervalued", "Normal", "Stretched", "Very stretched"];
      const P = tt.plans;
      v.append(h("div", { class: "h2" }, "Trim plan backtest"), h("div", { class: "card" },
        h("div", { class: "sub" }, `Valuation against each stock's own P/E history, replayed monthly ${dShort(tt.window[0])} ${tt.window[0].slice(0, 4)} to ${dShort(tt.window[1])} ${tt.window[1].slice(0, 4)} with only what was known at the time. What came next:`),
        ...order.map(k => habitRow({ bucket: k, median_vs_spx12: tt.signal[k].median_vs_spx12 },
          `${tt.signal[k].n12} stock-months with 12 months since · beat the S&P ${tt.signal[k].beat12_pct ?? "n/a"}% of the time · 6m ${sgn(tt.signal[k].median_vs_spx6)}`)),
        h("div", { class: "kpis" },
          kpi("Plan beat holding", `${P.plan_beat_hold} of ${P.trimmed}`, "stocks it trimmed"),
          kpi("Median difference", (P.median_diff_pts > 0 ? "+" : "") + Math.round(P.median_diff_pts) + " pts", "plan minus hold, to today")),
        h("div", { class: "note" }, "Proceeds from each third went into the S&P 500. The last third is kept as a core holding: a price stop on it made the worst case worse (Taiwan Semi 2025). Short window, mostly a rising market: a first read, re-run every Friday.")));
    }
    const L = p.live;
    if (L) {
      const lab = { signals: "Price level", swing: "Swing", valuation: "Valuation", actions: "Action" };
      const gs = L.groups.filter(g => g.value !== "NO TRADE");
      v.append(h("div", { class: "h2" }, "Live signal record"), h("div", { class: "card" },
        h("div", { class: "sub" }, `Every signal change since ${dLong(L.since)}, priced on the day it appeared and scored against the S&P 500 as time passes.`),
        ...gs.map(g => h("div", { class: "hab" }, h("span", null, `${lab[g.kind]}: ${g.kind === "signals" ? SIG_LABEL(g.value) : g.value}`),
          h("b", { class: g.m1.n ? ((g.m1.median_vs_spx ?? 0) >= 0 ? "up" : "down") : "faint" }, g.m1.n ? sgn(g.m1.median_vs_spx) + " · 1m" : `${g.n} waiting`),
          h("small", null, g.m1.n ? `${g.n} entries · 3m ${sgn(g.m3.median_vs_spx)} · 6m ${sgn(g.m6.median_vs_spx)} · 12m ${sgn(g.m12.median_vs_spx)} vs S&P` : `${g.n} entries; first 1-month results about a month after each`))),
        h("div", { class: "note" }, "This is the test that counts: no hindsight, real signals as they fired. It fills in over the next year.")));
    }
  }
  const A = p.alerts_live;
  if (A) {
    // alert scorecard (V3.2): each alert kind, scored in its direction against the S&P 500
    const RULE = { action: "Action", trim: "Trim", holding_flag: "Holding sell warning", plan: "Trade plan", market_level: "Correction step",
      news: "Big news", support_broken: "Below support", cross_10m: "10-month average", earnings: "Earnings", results: "Results",
      catalyst: "Catalyst", trade: "Trade war", market: "Market mood", growth: "Growth test", research: "Research claim", signal: "Old signal change",
      buy_zone: "Buy zone (retired)", swing: "Swing (retired)", fear_buy: "Fear at a buy level (retired)", gate_open: "Gate reopened (retired)",
      attention: "Reddit attention (retired)", euphoria: "Euphoria (retired)" };
    const dir = g => g.direction || "info";
    const gs = A.groups.slice().sort((a, b) => (a.tier === b.tier ? b.n - a.n : a.tier === "act" ? -1 : 1));
    const row = g => {
      const m = g.m3.n ? g.m3 : g.m1;
      const hz = g.m3.n ? "3m" : "1m";
      return h("div", { class: "hab" }, h("span", null, `${RULE[g.rule] || g.rule} · ${dir(g)} · ${g.tier === "act" ? "Act" : "FYI"}`),
        h("b", { class: m.n ? (m.right_pct == null ? "faint" : m.right_pct >= 50 ? "up" : "down") : "faint" },
          m.n ? (m.right_pct == null ? sgn(m.median_vs_spx) + " · " + hz : `${m.right_pct}% right · ${hz}`) : `${g.n} waiting`),
        h("small", null, m.n ? `${g.n} alerts · median ${sgn(m.median_vs_spx)} vs S&P at ${hz}` + (g.waiting_1m ? ` · ${g.waiting_1m} waiting` : "") : `${g.n} alerts; first 1-month results about a month after each`));
    };
    v.append(h("div", { class: "h2" }, "Alert scorecard"), h("div", { class: "card", id: "proof-alerts" },
      h("div", { class: "sub" }, `${A.alerts} alerts since ${dLong(A.since)}, priced on the day and scored against the S&P 500. Buy alerts are right when the stock then beats it, exit alerts when it lags.`),
      ...gs.filter(g => g.tier === "act").map(row),
      h("details", { class: "fyi" }, h("summary", null, `FYI kinds · ${gs.filter(g => g.tier !== "act").length}`), ...gs.filter(g => g.tier !== "act").map(row)),
      h("div", { class: "note" }, A.proposals.length
        ? (A.review_due ? "Review due: " : `Preview of the ${dLong(A.review)} review: `) + A.proposals.map(x => `${RULE[x.rule] || x.rule} ${x.kind} ${x.move} (${sgn(x.edge_3m)} in its direction, ${x.n} alerts)`).join("; ") + ". Proposals only; you decide."
        : `Review on ${dLong(A.review)}: a kind with ${A.min_alerts}+ alerts scored at 3 months that misses the S&P by ${A.bar_pts}+ points in its direction is proposed for a move between Act and FYI. Nothing moves by itself.`)));
  }
  v.append(h("p", { class: "note", style: { "text-align": "center", "margin-top": "18px" } }, "Percentages and counts only. Returns in each stock's own currency, before FX and fees."));
}

// ---------- Alerts ----------
const SOUND = { chime: "../sounds/aatrox-chime.mp3", warn: "../sounds/aatrox-warn.mp3" };
function playSound(which) {
  if (store.get("aatrox-sound") === "off") return;
  try { const a = new Audio(SOUND[which] || SOUND.chime); a.volume = 0.9; a.play().catch(() => {}); } catch (e) {}
}
function playAlert(list) { playSound((list || []).some(a => a.kind === "warn") && !(list || []).some(a => a.kind === "buy") ? "warn" : "chime"); }
// Act or FYI (V3.2): the engine writes each alert's tier; alerts from before it are tiered by the same mapping
// (engine/alerts.py tier()).
const ACT_RULES = new Set(["action", "trim", "holding_flag", "plan", "market_level", "news", "selftest"]);
function tierOf(a) {
  // Self-test due (V3.3) leaves To act once you've taken that month's test
  if (a.rule === "selftest") return selfTestDone(String(a.date).slice(0, 7)) ? "fyi" : "act";
  if (a.tier) return a.tier;
  if (a.rule === "market_level") return a.kind === "info" ? "fyi" : "act";
  if (a.rule === "signal") return a.kind === "warn" ? "act" : "fyi";
  return ACT_RULES.has(a.rule) ? "act" : "fyi";
}
// new = Act alerts above the last one you saw. The V3.2 marker starts at the newest alert, so the badge starts at zero.
const SEEN = "aatrox-alerts-seen-v32";
function unreadCount() {
  const list = (state.data && state.data.alerts) || [];
  if (!list.length) return 0;
  const seen = store.get(SEEN);
  if (!seen) { store.set(SEEN, list[0].id); return 0; }
  const i = list.findIndex(a => a.id === seen);
  return (i < 0 ? list : list.slice(0, i)).filter(a => tierOf(a) === "act").length;
}
const b64u = buf => btoa(String.fromCharCode(...new Uint8Array(buf))).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
const fromB64u = s => Uint8Array.from(atob(s.replace(/-/g, "+").replace(/_/g, "/") + "=".repeat((4 - s.length % 4) % 4)), c => c.charCodeAt(0));

async function pushStatus() {
  if (!("serviceWorker" in navigator) || !("PushManager" in window) || !("Notification" in window)) return "unsupported";
  if (Notification.permission === "denied") return "denied";
  const reg = await navigator.serviceWorker.ready;
  const sub = await reg.pushManager.getSubscription();
  return sub && store.get("aatrox-vapid") ? "on" : "off";
}
async function pushConfig() {
  const perm = await Notification.requestPermission();
  if (perm !== "granted") throw new Error("Notifications weren't allowed. Allow them for Aatrox in Android settings, then try again.");
  const reg = await navigator.serviceWorker.ready;
  let keys = null;
  try { keys = JSON.parse(store.get("aatrox-vapid") || "null"); } catch (e) {}
  if (!keys) {
    // this phone's own signing key: it leaves the phone only inside the code you paste into GitHub
    const kp = await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign", "verify"]);
    const jwk = await crypto.subtle.exportKey("jwk", kp.privateKey);
    keys = { d: jwk.d, x: jwk.x, y: jwk.y, pub: b64u(await crypto.subtle.exportKey("raw", kp.publicKey)) };
    store.set("aatrox-vapid", JSON.stringify(keys));
  }
  let sub = await reg.pushManager.getSubscription();
  if (sub && sub.options && sub.options.applicationServerKey && b64u(sub.options.applicationServerKey) !== keys.pub) { await sub.unsubscribe(); sub = null; }
  if (!sub) sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: fromB64u(keys.pub) });
  return JSON.stringify({ v: 1, vapid: { d: keys.d, x: keys.x, y: keys.y }, subs: [sub.toJSON()] });
}

function viewAlerts(v, d) {
  const list = d.alerts || [];
  const unread = unreadCount();
  const top = h("div");                 // the alerts come first; notification and sound settings below them
  v.append(top);
  const nc = h("div", { class: "card" });
  v.append(h("div", { class: "h2" }, "Notifications"), nc);
  (async () => {
    const st = await pushStatus().catch(() => "unsupported");
    if (st === "unsupported") { nc.append(h("div", { class: "sub" }, "This browser can't receive notifications. Open Aatrox from its home-screen icon in Chrome.")); return; }
    if (st === "denied") { nc.append(h("div", { class: "sub" }, "Notifications are blocked for Aatrox. Allow them in Android Settings → Apps → Aatrox → Notifications, then come back.")); return; }
    const dot = h("i", { class: st === "on" ? "bg-buy" : "bg-hold" }), label = h("span", null, st === "on" ? "On for this phone" : "Off");
    nc.append(h("div", { class: "nstate" }, dot, label),
      h("div", { class: "note" }, "Alerts are checked after every weekday close and on Friday nights. Only alerts to act on reach your phone, at most one notification per run."));
    const out = h("div");
    const btn = h("button", { class: "btn primary", type: "button" }, st === "on" ? "Show set-up code again" : "Turn on notifications");
    btn.addEventListener("click", async () => {
      btn.disabled = true; btn.textContent = "Setting up…"; out.textContent = "";
      try {
        const cfg = await pushConfig();
        const ta = h("textarea", { class: "code", readonly: true, rows: 5, "aria-label": "Set-up code" }); ta.value = cfg;
        const copy = h("button", { class: "btn", type: "button" }, "Copy set-up code");
        copy.addEventListener("click", async () => {
          try { await navigator.clipboard.writeText(cfg); copy.textContent = "Copied ✓"; } catch (e) { ta.select(); copy.textContent = "Select and copy the text above"; }
        });
        out.append(
          h("ol", { class: "steps" },
            h("li", null, "Copy the set-up code."),
            h("li", null, "Open ", h("a", { href: LINKS.secret, target: "_blank", rel: "noopener" }, "GitHub → new repository secret"), ", name it ", h("b", null, "PUSH_CONFIG"), ", paste, save."),
            h("li", null, "Run ", h("a", { href: LINKS.testPush, target: "_blank", rel: "noopener" }, "Test push"), " to check it arrives.")),
          ta, copy,
          h("div", { class: "note" }, "The code holds this phone's push address and a signing key the phone just made. Keep it in GitHub's secret only; paste it nowhere else."));
        dot.className = "bg-buy"; label.textContent = "On for this phone";
        btn.textContent = "Show set-up code again"; btn.disabled = false;
      } catch (e) { out.append(h("div", { class: "warn note" }, e.message)); btn.textContent = "Try again"; btn.disabled = false; }
    });
    nc.append(btn, out);
  })();

  const sc = h("div", { class: "card" });
  const tog = h("input", { type: "checkbox", "aria-label": "Play the Aatrox chime in the app" }); tog.checked = store.get("aatrox-sound") !== "off";
  tog.addEventListener("change", () => store.set("aatrox-sound", tog.checked ? "on" : "off"));
  const playBtn = (cls, which, name, sub) => h("button", { class: "play " + cls, type: "button", onclick: () => { store.set("aatrox-sound", "on"); tog.checked = true; playSound(which); } },
    "▶", h("span", null, h("b", null, name), h("small", null, sub)));
  sc.append(
    h("div", { class: "sounds" }, playBtn("", "chime", "Aatrox chime", "Buy-side alerts · touch, bounce, peak"), playBtn("warnc", "warn", "Aatrox warning", "Stops broken, sell warnings")),
    h("label", { class: "toggle" }, h("span", null, "Play the chime when alerts arrive with the app open"), tog),
    h("a", { class: "btn", href: "../sounds/aatrox-chime.ogg", download: "Aatrox chime.ogg" }, "Download chime for Android notifications"),
    h("div", { class: "note" }, "Android picks the sound for app notifications, not the app. To hear the chime on your lock screen: download it, then Settings → Apps → Aatrox → Notifications → tap the alerts category → Sound → choose “Aatrox chime”. If it isn't listed, move the file into your phone's Notifications folder with the Files app first. Menus vary a little by phone."));
  v.append(h("div", { class: "h2" }, "Sound"), sc);

  const act = list.filter(a => tierOf(a) === "act"), fyi = list.filter(a => tierOf(a) !== "act");
  const alertRow = (a, isNew) => {
    const inScores = d.scores.some(r => r.ticker === a.ticker);
    return h("button", { class: "row alert" + (isNew ? " unread" : ""), "data-tier": tierOf(a), onclick: () => {
      if (a.rule === "selftest") return openSelfTest(d);
      if (inScores) openStock(a.ticker); else { const hh = d.holdings.find(x => x.ticker === a.ticker); if (hh) openHolding(hh); } } },
      h("div", { class: "l1" }, a.ticker === "MARKET" || a.ticker === "SELFTEST" ? null : logo(a.ticker), h("i", { class: "kdot bg-" + (a.kind === "buy" ? "buy" : a.kind === "warn" ? "sell" : "hold") }), h("span", { class: "atitle" }, a.title)),
      h("div", { class: "note" }, a.body));
  };
  const byDay = (L, items, isNew) => {
    let day = null;
    items.forEach((a, i) => {
      if (a.date !== day) { day = a.date; L.append(h("div", { class: "aday" }, dLong(day))); }
      L.append(alertRow(a, isNew(i)));
    });
  };
  top.append(h("div", { class: "h2" }, act.length ? `To act · ${unread ? unread + " new" : "all read"}` : "To act"));
  const L = h("div", { class: "list", id: "alerts-act" });
  if (!act.length) L.append(h("div", { class: "empty" }, list.length ? "Nothing to act on." : "No alerts yet. The first ones arrive after tonight's close."));
  byDay(L, act.slice(0, 60), i => i < unread);
  top.append(L);
  if (fyi.length) {
    const F = h("details", { class: "fyi", id: "alerts-fyi" }, h("summary", null, `FYI · ${fyi.length} for context, never pushed`));
    const FL = h("div", { class: "list" });
    byDay(FL, fyi.slice(0, 120), () => false);
    F.append(FL);
    top.append(F);
  }
  if (list.length) store.set(SEEN, list[0].id);
  const badge = $("#alert-badge"); if (badge) badge.classList.add("hidden");
}

// ---------- Log ----------
function viewLog(v, d) {
  const sync = parseMd(d.sync);
  v.append(h("div", { class: "h2" }, "Trading 212 sync"));
  const sc = h("div", { class: "card" });
  if (sync.title) sc.append(h("div", { style: { "font-weight": "650" } }, "Last sync " + dLong(sync.title.replace("Last Trading 212 sync: ", "").trim())));
  const ul = h("ul", { class: "note", style: { "padding-left": "18px", "margin": "6px 0 0" } });
  for (const l of sync.items.filter(l => !l.startsWith("Trading 212 sync using"))) ul.append(h("li", null, ...inline(l.replace(/ \(see data\/[^)]+\)/, ""))));
  sc.append(ul);
  sc.append(h("a", { class: "btn", href: LINKS.sync, target: "_blank", rel: "noopener" }, "Run sync now"));
  v.append(sc);

  v.append(h("div", { class: "h2" }, "Signal changes"));
  const lc = h("div", { class: "card" });
  const days = (d.log || "").split("\n## ").slice(1);
  if (!days.length) lc.append(h("div", { class: "sub" }, "No runs logged yet."));
  for (const day of days.slice(0, 12)) {
    const [head, ...rest] = day.split("\n");
    const items = rest.filter(l => l.startsWith("- ")).map(l => l.slice(2));
    const plain = rest.filter(l => l.trim() && !l.startsWith("- ")).join(" ");
    const box = h("div", { class: "logday" }, h("h3", null, dLong(head.trim())));
    if (items.length) { const u = h("ul"); items.forEach(i => u.append(h("li", null, ...inline(i)))); box.append(u); }
    else box.append(h("div", { class: "sub" }, plain || "No changes."));
    lc.append(box);
  }
  v.append(lc);

  v.append(...researchLibrary(d));
  v.append(h("div", { class: "h2" }, "Where to read the crowd"), subredditCard());
  v.append(h("div", { class: "h2" }, "Shortcuts"));
  v.append(h("div", { class: "card links" },
    ...[["Trading 212", LINKS.t212], ["Dashboard on claude.ai", LINKS.dashboard], ["Repository", LINKS.repo]]
      .map(([t, u]) => h("a", { href: u, target: "_blank", rel: "noopener" }, t, h("span", null, "↗")))));

  v.append(h("div", { class: "h2" }, "App version"));
  const vc = h("div", { class: "card" });
  const seg = h("div", { class: "chips", style: { margin: "0" } });
  for (const [k, label] of [["v1", "V1 · stable"], ["v2", "V2 · beta"]])
    seg.append(h("button", { class: "chip", "aria-pressed": String(APP_VERSION === k), onclick: () => switchVersion(k) }, label));
  vc.append(seg, h("div", { class: "note" }, APP_VERSION === "v1"
    ? "V2 is where new features land first. Switch back any time; both use the same token and data."
    : "You're on the V2 beta. The home-screen icon opens V2 until you switch back."));
  v.append(vc);

  v.append(h("div", { class: "h2" }, "Connection"));
  const cc = h("div", { class: "card" });
  cc.append(h("div", { class: "sub" }, `Reading ${REPO} with a read-only token stored on this phone. Last synced ${fmtFetched()}.`));
  cc.append(h("button", { class: "btn", type: "button", onclick: () => { showOnboarding(); } }, "Replace token"));
  cc.append(h("button", { class: "btn ghost", type: "button", onclick: () => {
    store.del("aatrox-token"); store.del("aatrox-data"); state.token = null; state.data = null; showOnboarding("Token removed from this phone. Revoke it on GitHub too if you're done with it.");
  } }, "Forget token and data on this phone"));
  v.append(cc);
  v.append(h("p", { class: "note", style: { "text-align": "center", "margin-top": "18px" } }, "Applying your own rules, not financial advice."));
}
function parseMd(md) {
  const lines = (md || "").split("\n");
  return { title: (lines.find(l => l.startsWith("# ")) || "").slice(2), items: lines.filter(l => l.startsWith("- ")).map(l => l.slice(2)) };
}
function inline(text) {
  return text.split(/(\*\*[^*]+\*\*)/).filter(Boolean).map(p => p.startsWith("**") ? h("b", null, p.slice(2, -2)) : p);
}

// ---------- sheets ----------
let sheetOpen = false;
function openSheet(build) {
  const sh = $("#sheet"), sc = $("#scrim");
  sh.textContent = ""; sh.append(h("div", { class: "grab" })); build(sh); markLearnable(sh);
  sh.classList.remove("hidden"); sc.classList.remove("hidden"); sh.scrollTop = 0;
  requestAnimationFrame(() => { sh.classList.add("open"); sc.classList.add("open"); });
  if (!sheetOpen) history.pushState({ sheet: 1 }, "");
  sheetOpen = true;
}
function closeSheet(fromPop) {
  if (!sheetOpen) return;
  sheetOpen = false; closeExplainer();
  const sh = $("#sheet"), sc = $("#scrim");
  sh.classList.remove("open"); sc.classList.remove("open");
  setTimeout(() => { if (!sheetOpen) { sh.classList.add("hidden"); sc.classList.add("hidden"); } }, 320);
  if (!fromPop) history.back();
}
window.addEventListener("popstate", () => closeSheet(true));

// ---------- Self-test (V3.3) ----------
// the month by the latest close the data was scored on, as the alerts run judges month starts
const dataMonth = d => String((d.actions && d.actions.as_of) || new Date().toISOString()).slice(0, 7);
function selfTestCard(d) {
  const month = dataMonth(d), hist = selfTestHistory(), last = hist[hist.length - 1], done = selfTestDone(month);
  return h("button", { class: "card stcard", id: "selftest-open", type: "button", onclick: () => openSelfTest(d) },
    h("div", { class: "stc-l" }, h("b", null, "Self-test"), h("span", { class: "sub" }, done ? `Done this month · ${last.score}/${last.of}` : "Due this month · 5 questions, untimed")),
    h("span", { class: "pill " + (done ? "g-hold" : "g-watch"), ...inp("selftest") }, done ? "Done" : "Take it"));
}
function openSelfTest(d) {
  const month = dataMonth(d);
  openSheet(sh => {
    sh.append(h("div", { class: "sh-head" }, h("div", null, h("h2", null, "Self-test"), h("div", { class: "nm" }, "Read the app like an investor: five questions from today's data"))));
    const body = h("div", { id: "st-body" }); sh.append(body);
    const intro = () => {
      body.textContent = "";
      const hist = selfTestHistory().slice().reverse(), trips = selfTestTrips();
      body.append(h("div", { class: "card" }, h("div", { class: "mnote" }, `One question each: predict an Action, the reason a stock isn't a buy, what would make it one, the best swing setup of three, and one fundamental. Untimed. ${SELFTEST_PASS} of 5 passes. An explanation follows every answer.`),
        h("button", { class: "btn primary", id: "st-start", type: "button", onclick: start }, "Start")));
      if (hist.length) body.append(...section("Your results", h("div", { class: "card" }, ...hist.slice(0, 12).map(r =>
        h("div", { class: "st-hist" }, h("span", null, r.date), h("b", { class: r.score >= SELFTEST_PASS ? "up" : "down" }, `${r.score}/${r.of}`), h("span", { class: "faint" }, `${Math.round(r.secs / 60)} min`))))));
      if (trips.length) body.append(...section("Screens that trip you up", h("div", { class: "card" }, ...trips.map(([sc, n]) => h("div", { class: "st-hist" }, h("span", null, sc), h("b", null, `${n} miss${n === 1 ? "" : "es"}`))))));
    };
    const start = () => {
      const qs = buildSelfTest(state.data), t0 = Date.now(), misses = [];
      state.selfTest = qs;
      let i = 0, score = 0;
      const show = () => {
        body.textContent = "";
        if (i >= qs.length) {
          const rec = { month, date: new Date().toISOString().slice(0, 10), score, of: qs.length, secs: Math.round((Date.now() - t0) / 1000), misses };
          saveSelfTest(rec);
          body.append(h("div", { class: "card", id: "st-done" }, h("div", { class: "st-score " + (score >= SELFTEST_PASS ? "up" : "down") }, `${score}/${qs.length}`),
            h("div", { class: "mnote" }, score >= SELFTEST_PASS ? "Pass. You read the app the way it's meant to be read." : `Under ${SELFTEST_PASS}: worth a look at the screens below, then try again next month.`),
            misses.length ? h("div", { class: "sub" }, "Missed: " + misses.map(m => m.screen).join(" · ")) : null,
            h("button", { class: "btn", type: "button", onclick: intro }, "See your results")));
          render(false);
          return;
        }
        const q = qs[i];
        const card = h("div", { class: "card st-q", "data-kind": q.kind }, h("div", { class: "faint" }, `Question ${i + 1} of ${qs.length}`), h("div", { class: "st-prompt" }, q.prompt),
          h("dl", { class: "st-facts" }, ...q.facts.flatMap(([k, v]) => [h("dt", null, k), h("dd", null, v)])));
        const opts = h("div", { class: "st-opts" });
        for (const o of q.options) opts.append(h("button", { class: "btn st-opt", type: "button", onclick: ev => answer(o, ev.currentTarget) }, o));
        card.append(opts); body.append(card);
        function answer(o, btn) {
          if (card.classList.contains("answered")) return;
          card.classList.add("answered");
          const right = o === q.answer;
          if (right) score++; else misses.push({ kind: q.kind, ticker: q.ticker, screen: SELFTEST_SCREEN[q.kind] });
          for (const b of opts.children) b.classList.add(b.textContent === q.answer ? "right" : b === btn ? "wrong" : "dim");
          card.append(h("div", { class: "st-why " + (right ? "up" : "down") }, (right ? "Right. " : `The answer: ${q.answer}. `)), h("div", { class: "mnote" }, q.explain),
            h("button", { class: "btn primary", id: "st-next", type: "button", onclick: () => { i++; show(); } }, i + 1 < qs.length ? "Next" : "Finish"));
        }
      };
      show();
    };
    intro();
  });
}

// ---------- Explainers (V3.3) ----------
// every number's label on a sheet opens a card from learn.js on top of the sheet; the sheet keeps its place
const LEARN_LABELS = "dl.kv dt, .kpi > span:first-child, .sbar > span:first-child";
function labelValue(el) {
  if (el.tagName === "DT") return (el.nextElementSibling || {}).textContent || "";
  return (el.parentElement.querySelector("b") || {}).textContent || "";
}
function markLearnable(root) {
  for (const el of root.querySelectorAll(LEARN_LABELS)) if (LEARN[learnKey(el.textContent)]) { el.classList.add("learn"); el.setAttribute("role", "button"); el.tabIndex = 0; }
}
function openExplainer(label, value) {
  const e = explain(label, value);
  if (!e) return;
  closeExplainer();
  const card = h("div", { id: "learn", role: "dialog", "aria-modal": "true", "aria-label": e.title },
    h("div", { class: "learn-card" },
      h("div", { class: "learn-top" }, h("b", null, e.title), h("button", { class: "learn-x", type: "button", "aria-label": "Close", onclick: closeExplainer }, "×")),
      e.value ? h("div", { class: "learn-val" }, "This stock: ", h("b", null, e.value)) : null,
      e.means ? h("div", { class: "learn-means" }, e.means) : null,
      h("p", null, e.what), h("p", { class: "learn-good" }, h("b", null, "What good looks like: "), e.good)));
  card.addEventListener("click", ev => { if (ev.target === card) closeExplainer(); });
  document.body.append(card);
}
function closeExplainer() { const c = document.getElementById("learn"); if (c) c.remove(); }
document.addEventListener("click", ev => {
  const el = ev.target.closest && ev.target.closest("#sheet .learn");
  if (el) { ev.stopPropagation(); openExplainer(el.textContent.trim(), labelValue(el).trim()); }
}, true);
document.addEventListener("keydown", ev => { if (ev.key === "Escape") closeExplainer();
  if (ev.key === "Enter" && ev.target.classList && ev.target.classList.contains("learn")) openExplainer(ev.target.textContent.trim(), labelValue(ev.target).trim()); });

function section(title, ...kids) { return [h("div", { class: "h2" }, title), ...kids]; }
function kv(pairs) {
  const dl = h("dl", { class: "kv" });
  for (const [k, val] of pairs) if (val != null && val !== "") dl.append(h("dt", null, k), h("dd", null, val));
  return h("div", { class: "card" }, dl);
}
function saUrl(r) {
  const t = r.ticker;
  if (r.url) return r.url.replace("statistics/", "");
  if (r.ccy === "GBX" || r.ccy === "GBp" || r.ccy === "GBP") return `https://stockanalysis.com/quote/lon/${t}/`;
  if (r.ccy === "EUR") return `https://stockanalysis.com/quote/epa/${t}/`;
  return `https://stockanalysis.com/stocks/${t.toLowerCase()}/`;
}

function openStock(ticker) {
  const d = state.data, r = d.scores.find(x => x.ticker === ticker);
  if (!r) return;
  const w = d.setups.find(x => x.ticker === ticker);
  openSheet(sh => {
    sh.append(h("div", { class: "sh-head" }, logo(r.ticker, true),
      h("div", null, h("h2", null, r.ticker), h("div", { class: "nm" }, `${r.name} · ${r.theme}`)), actionOf(r.ticker) ? actChip(r.ticker) : pill(r.signal)));
    if (actionOf(r.ticker)) sh.append(h("div", { class: "why sh-why" }, actionOf(r.ticker).reason), h("div", { class: "sh-price" }, priceLine(r.ticker)));
    const chartHost = h("div", { class: "pc" }, h("div", { class: "skel", style: { height: "300px" } }));
    sh.append(chartHost);
    // a stock just added to the watchlist has no price file until the next Daily prices run (no sparkline either)
    if (d.sparks && !d.sparks[r.ticker]) { chartHost.textContent = ""; chartHost.append(h("div", { class: "note" }, "No price history yet: the chart arrives with the next daily prices run.")); }
    else loadSeries(r.ticker).then(rows => {
      if (!chartHost.isConnected) return;
      PriceChart(chartHost, { rows, ccy: r.ccy, money, levels: {
        support: w ? w.support : null, buyZoneTop: w ? w.buy_zone_top : null, stop: w ? w.stop : null, target: w ? w.target : null,
        sticker: r.sticker, mos: r.mos, cost: r.avg_cost } });
    }).catch(e => { chartHost.textContent = ""; chartHost.append(h("div", { class: "note" }, "Chart unavailable: " + e.message)); });
    sh.append(h("div", { class: "kpis" },
      kpi("Score", `${r.score}/100`),
      kpi("52-week", r.chg52 == null ? "n/a" : pct(r.chg52), r.price_date ? "to " + dShort(r.price_date) : null),
      kpi("Sticker", money(r.sticker, r.ccy)),
      kpi("Buy below", money(r.mos, r.ccy)),
      kpi("Price ÷ sticker", r.price_to_sticker == null ? "n/a" : num(r.price_to_sticker, 2) + "×"),
      kpi("PEG", r.peg == null ? "n/a" : `${num(r.peg, 2)} · ${r.pe_signal}`)));
    if (r.buy_hold) sh.append(h("div", { class: "card", style: { "margin-top": "10px" } },
      h("div", { class: "warn" }, `⏸ On hold for buying since ${dLong(r.buy_hold.since)}: ${r.buy_hold.reason}.`),
      h("div", { class: "note" }, `No buy alerts until: ${r.buy_hold.clear_when}. Holding is fine; adding waits.`)));
    if (r.warnings || r.alerts) sh.append(h("div", { class: "card", style: { "margin-top": "10px" } },
      r.warnings ? h("div", { class: "warn" }, "⚠ " + r.warnings) : null, r.alerts ? h("div", { class: "note" }, r.alerts) : null));
    sh.append(...newsSection(r.ticker), ...moodSection(r));
    if (r.avg_cost != null) sh.append(...section("Your position", kv([
      ["Average cost", money(r.avg_cost, r.ccy)], ["vs cost", pct(r.vs_cost_pct)], ["Entry", r.entry_grade],
      ["Cost ÷ today's sticker", r.cost_to_sticker == null ? null : num(r.cost_to_sticker, 2) + "×"], ["First bought", dLong(r.first_buy)]])));
    sh.append(...section("Score breakdown", h("div", { class: "card bars" },
      sbar("Quality", r.quality, 40), sbar("Value", r.value, 35), sbar("Timing", r.timing, 15), sbar("Physics", r.physics, 10))));
    sh.append(...section("Valuation", kv([
      ["Trailing P/E", r.pe == null ? "loss" : num(r.pe)], ["Forward P/E", num(r.fwd_pe)], ["EPS growth forecast", r.eps_g3y == null ? null : num(r.eps_g3y) + "%"],
      ["5-yr median P/E", r.hist_pe == null ? "n/a" : num(r.hist_pe)], ["P/E vs history", r.pe_vs_hist == null ? r.pe_hist_signal : `${r.pe_hist_signal} (${num(r.pe_vs_hist, 2)}×)`],
      ["Earnings trend", r.earnings_trend], ["Sticker basis", r.sticker_basis],
      ["Vs its own history", trimOf(r.ticker) ? valLine(trimOf(r.ticker)) : null]])));
    sh.append(...trimSection(r.ticker));
    if (r.pe_note) sh.append(h("div", { class: "note" }, "PEG caution: " + r.pe_note));
    const vals = (r.pe_hist_vals || []).filter(v => v > 0);
    if (vals.length >= 2) {
      const band = PeBand(vals, r.pe && r.pe > 0 ? r.pe : null, r.hist_pe);
      if (band) sh.append(...section("P/E against its last 5 years", h("div", { class: "card" }, band,
        h("div", { class: "note" }, r.pe && r.pe > 0 ? `Grey dots are the last five fiscal-year P/Es. Today's ${num(r.pe)} is ${r.pe_hist_signal.toLowerCase()}.` : "Loss-making now, so no current P/E."))));
    }
    const rsiTxt = r.rsi == null ? null : `${num(r.rsi, 0)}${r.rsi >= 70 ? " · overbought" : r.rsi <= 30 ? " · oversold" : ""}`;
    sh.append(...section("Technicals", kv([
      ["Trend (10-month average)", w ? w.trend : null],
      ["50-day average", r.ma50 == null ? null : money(r.ma50, r.ccy)],
      ["200-day average", r.ma200 == null ? null : money(r.ma200, r.ccy)],
      ["Price vs 200-day", r.ma200 ? pct((r.price / r.ma200 - 1) * 100) : null],
      ["50-day vs 200-day", r.ma50 && r.ma200 ? (r.ma50 > r.ma200 ? "Above (uptrend)" : "Below (downtrend)") : null],
      ["RSI (14-day)", rsiTxt],
      ["Dip rule", (() => { const g = gateOf(r.ticker); const q = r.quality >= 25;
        if (g && g.soft) return `Gate soft-closed: don't buy yet; buyable from the correction list once the S&P is 10% off its high`;
        if (g && g.gate_open === false && !g.exempt) return `Trend gate closed: don't buy${q ? "" : ", and quality " + r.quality + "/40 is under 25"}`;
        if (g && g.exempt) return `Gate closed, but a correction step is on: quality ${r.quality}/40 can be bought from the correction list`;
        return r.ma200 && r.price < r.ma200 ? (q ? `Below its 200-day average: quality ${r.quality}/40 passes and the trend gate is open` : `Below its 200-day average: quality ${r.quality}/40 is under 25, so don't buy this dip`) : (q ? "Gate open, quality passes" : `Quality ${r.quality}/40 is under 25: don't buy dips`); })()]])));
    sh.append(...gateSection(r.ticker, r));
    sh.append(...(BALANCE_KINDS.includes(r.kind) ? finQuality(r) : section("Quality", kv([
      ["ROIC", r.roic == null ? null : num(r.roic) + "%"], ["FCF margin", r.fcf_margin == null ? null : num(r.fcf_margin) + "%"],
      ["Debt ÷ FCF", r.debt_fcf == null ? "n/a" : num(r.debt_fcf) + " yrs"], ["Piotroski", r.piotroski == null ? null : r.piotroski + "/9"],
      ["Gross margin", r.gross_margin == null ? null : num(r.gross_margin) + "%"], ["Need", r.need]].concat(r.kind === "fee" ? [["Type", "Fee-based financial: real free cash flow, scored like any company (no Altman Z)"]] : [])))));
    sh.append(...growthSection("watchlist", r.ticker), ...researchSection("watchlist", r.ticker));
    if (w) sh.append(...section("Swing setup", kv([
      ["Verdict", swingPill(w)], ["Setup", setupLabel(w.setup)], ["Trend", w.trend],
      ["Support", w.support == null ? null : `${money(w.support, w.ccy)}${w.support_touches ? " · " + w.support_touches + " touches" : ""}`],
      ["Buy zone up to", w.buy_zone_top == null ? null : money(w.buy_zone_top, w.ccy)],
      ["Stop (month-end close)", w.stop == null ? null : `${money(w.stop, w.ccy)} (−${num(w.risk_pct)}%)`],
      ["Disaster stop (any daily close)", w.disaster_stop == null ? null : money(w.disaster_stop, w.ccy)],
      ["Target", w.target == null ? null : `${money(w.target, w.ccy)} (+${num(w.reward_pct)}%)`],
      ["Reward ÷ risk", w.rr == null ? null : num(w.rr, 1)]])),
      w.swing_reason ? h("div", { class: "note" }, w.swing_reason) : null);
    sh.append(...section("Dates", kv([["Next earnings", dLong(r.next_earnings)], ["Scored", dLong(r.as_of)]])));
    if (r.note) sh.append(h("div", { class: "note" }, r.note));
    sh.append(h("a", { class: "btn", href: saUrl(r), target: "_blank", rel: "noopener" }, "Open on stockanalysis.com ↗"));
  });
}
// "Would the scorecard buy it today? Yes" is an Instruction mark (Add); when the Action isn't Add it says why
function reviewAnswer(q, t) {
  if (q.verdict !== "buy") return h("b", null, "No");
  const a = actionOf(t);
  const why = agrees("Add", t) ? null : /buy line/.test(a.reason) ? "at or under sticker, but Add waits for the 0.5x buy line" : `today's Action is ${a.action}: ${a.reason}`;
  return h("span", null, h("b", says("Add", t, why), "Yes"), why ? h("span", { class: "mwhy" }, " · " + why) : null);
}
function openHolding(r) {
  openSheet(sh => {
    sh.append(h("div", { class: "sh-head" }, logo(r.ticker, true),
      h("div", null, h("h2", null, r.ticker), h("div", { class: "nm" }, [r.name, r.sector].filter(Boolean).join(" · "))),
      actionOf(r.ticker) ? actChip(r.ticker) : h("span", { class: "pill g-" + SCAN_GROUP[r.scan], ...inp("scan") }, SCAN_LABEL[r.scan])));
    if (actionOf(r.ticker)) sh.append(h("div", { class: "why sh-why" }, actionOf(r.ticker).reason), h("div", { class: "sh-price" }, priceLine(r.ticker)));
    // why it's in the pie cleanup, if it is
    for (const p of (state.data.cleanup && state.data.cleanup.pies) || []) {
      const c = p.rows.find(x => x.ticker === r.ticker && x.action !== "keep");
      if (c) sh.append(...section("Pie cleanup · " + p.name.replace(/\s*-\s*custom$/i, ""), h("div", { class: "card" },
        cleanupPill(c, r.ticker),
        h("div", { class: "mnote", style: { "margin-top": "8px" } }, c.why),
        h("div", { class: "faint" }, `${pct(c.return_pct, 0)} since bought · ${Number(c.share_pct).toFixed(1)}% of the pie`))));
    }
    sh.append(...newsSection(r.ticker));
    const q = state.data.reviews && state.data.reviews.scores ? state.data.reviews.scores[r.ticker] : null;
    if (q && !q.error) sh.append(...section("Would the scorecard buy it today?", h("div", { class: "card" },
      h("div", { class: "sh-q" }, pill(q.signal), reviewAnswer(q, r.ticker)),
      h("div", { class: "kpis" },
        kpi("Quality", `${q.quality}/40`, "25+ needed to buy"),
        kpi("Price ÷ sticker", q.price_to_sticker == null ? "n/a" : q.price_to_sticker + "×", "1.0 or less to buy"),
        kpi("Sticker", q.sticker == null ? "n/a" : money(q.sticker, "USD"), "buy below " + (q.mos == null ? "n/a" : money(q.mos, "USD"))),
        kpi("PEG", q.peg == null ? "n/a" : `${num(q.peg, 2)} · ${q.pe_signal}`)),
      h("div", { class: "note" }, q.why + ". " + (q.sticker_basis ? "Sticker: " + q.sticker_basis + "." : "")),
      BALANCE_KINDS.includes(q.kind) ? h("div", { class: "note" }, `${FIN_LABEL[q.kind] || "Bank, insurer, REIT or utility"}: scored the Rule #1 way for banks, on return on equity (10%+ and not dropping), 3-year earnings growth and the earnings trend${q.q_parts ? ` (${q.q_parts.roe} + ${q.q_parts.eps_growth} + ${q.q_parts.trend})` : ""}. Free cash flow, debt ÷ FCF, Piotroski and Altman Z don't apply: debt is the raw material.`) : q.kind === "fee" ? h("div", { class: "note" }, "Fee-based financial: real free cash flow, so it's scored like any company, minus the Altman Z test.") : null,
      h("div", { class: "note" }, "Scored with the same Rule 1 maths as the watchlist, from this week's stockanalysis data. One-off profits can flatten the picture; without a 5-year P/E history the sticker uses a P/E cap of 20."))));
    const flags = (r.flags || "").split("; ").filter(Boolean);
    sh.append(...section("Red flags", h("div", { class: "card" },
      flags.length ? h("ul", { style: { margin: "0", "padding-left": "18px" } }, flags.map(f => h("li", { class: "warn" }, f))) : h("div", { class: "sub" }, "Clear: the business checks pass. This is about price and growth, not a failing business."),
      h("div", { class: "note" }, r.checks === "full" ? "Full checks: ROIC, free cash flow, debt, Piotroski, Altman Z, gross margin. Two or more flags = sell warning." : "Checks " + r.checks + "."))));
    sh.append(...gateSection(r.ticker, null));
    sh.append(...growthSection("holdings", r.ticker), ...researchSection("holdings", r.ticker));
    sh.append(...section("Your position", kv([["First bought", dLong(r.first_buy)], ["vs cost", r.cost_note ? r.cost_note : r.vs_cost_pct == null ? "after next sync" : pct(r.vs_cost_pct)]])));
    if (!q) sh.append(h("p", { class: "note" }, "Not on the watchlist, so there's no sticker price or swing setup. Add it to the watchlist for the full score."));
    sh.append(h("a", { class: "btn", href: `https://stockanalysis.com/stocks/${r.ticker.toLowerCase()}/statistics/`, target: "_blank", rel: "noopener" }, "Open statistics ↗"));
  });
}
// ---------- financials (V2.5b): banks, insurers and lenders scored on ROE ----------
const BALANCE_KINDS = ["bank", "insurer", "lender"];
const FIN_LABEL = { bank: "Bank", insurer: "Insurer", lender: "Lender", fee: "Fee-based financial" };
function finQuality(r) {
  const qp = r.q_parts || {};
  return section("Quality", h("div", { class: "card" },
    kv([["Type", FIN_LABEL[r.kind]], ["Return on equity", r.roe == null ? null : `${num(r.roe)}% · ${qp.roe ?? "?"}/25`],
      ["3-year EPS growth", r.eps_g3y == null ? null : `${num(r.eps_g3y)}% a year · ${qp.eps_growth ?? "?"}/10`],
      ["Earnings trend", `${r.fwd_pe != null && r.pe != null && r.fwd_pe < r.pe ? "forward above trailing" : "not rising"} · ${qp.trend ?? "?"}/5`], ["Need", r.need]]),
    h("div", { class: "note" }, "Rule #1 for banks: use return on equity, 10% and not dropping, instead of ROIC. Debt is the raw material here (deposits, premiums, borrowed capital), so free cash flow, debt ÷ FCF, Piotroski and Altman Z aren't scored. The reported ROE is statutory: one-off investment swings and deal amortisation can push it below a company's own operating figure.")));
}

// ---------- trend gate and pullback gauge (V2.5a) ----------
// One Action per stock (V3.1): the engine decides, the app only shows it
function actionOf(t) { const a = state.data && state.data.actions; return a && a.stocks ? a.stocks[t] || null : null; }
function actChip(t) {
  const a = actionOf(t);
  // Wait (a stock you don't own) is an outlined grey chip; Hold (one you do) is filled. A soft Trim (V3.4, a pie
  // rebalance, not a sell signal) is outlined amber and reads SOFT TRIM, so it never looks like a hard Trim
  if (!a) return null;
  if (a.soft) return h("span", { class: "act act-trim soft", "data-action": a.action, "data-soft": "1", title: "Soft trim: lower its pie target weight, not a sell signal",
    "aria-label": "Soft trim: a pie rebalance, not a sell signal", ...says(a.action, t) }, "SOFT TRIM");
  return h("span", { class: "act act-" + (a.action === "Wait" ? "wait" : a.kind), "data-action": a.action, ...says(a.action, t) }, a.action.toUpperCase());
}
// Instruction marks (V3.3): anything that tells you what to do with a stock carries data-says (in Action words) and
// data-ticker, and the UX check holds it to the stock's Action. One that disagrees must say why on itself (data-why,
// shown). Coloured pills that only describe an input carry data-input instead.
const FAMILY = { Buy: "buy", Add: "buy", Hold: "keep", Wait: "keep", Trim: "trim", Sell: "sell", Avoid: "sell" };
const AGREES = { buy: ["buy"], keep: ["keep"], trim: ["trim", "sell"], sell: ["sell"] };
function says(instr, t, why) { return { "data-says": instr, "data-ticker": t, "data-why": why || null }; }
function agrees(instr, t) { const a = actionOf(t); return !a || (AGREES[FAMILY[instr]] || []).includes(FAMILY[a.action]); }
const inp = kind => ({ "data-input": kind });
// Price level as four $ (V3.1): fill and colour both grow with the distance from fair value
const mixHex = (a, b, t) => { const p = x => [1, 3, 5].map(i => parseInt(x.slice(i, i + 2), 16)), A = p(a), B = p(b);
  return "rgb(" + A.map((v, i) => Math.round(v + (B[i] - v) * t)).join(",") + ")"; };
function priceMark(t) {
  const a = actionOf(t);
  if (!a) return null;
  const col = a.side === "cheap" ? mixHex(COL.hold, COL.buy, a.strength) : a.side === "dear" ? mixHex(COL.hold, COL.trim, a.strength) : COL.hold;
  const label = a.level ? `${num(a.ratio, 2)} times sticker, ${a.level}` : "No sticker price";
  return h("span", { class: "pmark", role: "img", "aria-label": label }, "$$$$",
    h("span", { class: "pmark-lit", "aria-hidden": "true", style: { width: (a.strength * 100).toFixed(1) + "%", color: col } }, "$$$$"));
}
function priceLine(t) {
  const a = actionOf(t);
  if (!a) return null;
  return h("span", { class: "pline" }, priceMark(t), a.level ? h("span", null, h("b", null, num(a.ratio, 2) + "×"), " · " + a.level) : h("span", null, "No sticker price"));
}
// News flag (V3.1): something is happening; it never changes the Action
function newsFlag(t) {
  const n = (actionOf(t) || {}).news;
  return n ? h("span", { class: "newsflag" + (n.tone === "negative" ? " neg" : ""), title: n.why },
    s("svg", { viewBox: "0 0 16 16", width: "11", height: "11", fill: "none", stroke: "currentColor", "stroke-width": "2", "stroke-linecap": "round", "stroke-linejoin": "round", "aria-hidden": "true" },
      s("path", { d: "M9 1.5 3.5 9H8l-1 5.5L12.5 7H8z" })), "NEWS") : null;
}
function newsSection(t) {
  const a = actionOf(t), n = a && a.news;
  if (!n) return [];
  return section("What's happening", h("div", { class: "card" },
    n.summary ? h("div", { class: "mnote" }, n.summary) : null,
    h("div", { class: "faint", style: { "margin-top": "6px" } }, n.why),
    ...(n.headlines || []).map(x => h(/^https:\/\//.test(x.url || "") ? "a" : "div", { class: "nhead", href: /^https:\/\//.test(x.url || "") ? x.url : null, target: "_blank", rel: "noopener" }, x.title, h("small", null, [x.source, x.date && dShort(x.date)].filter(Boolean).join(" · ")))),
    h("a", { class: "btn", href: `https://finance.yahoo.com/quote/${encodeURIComponent(a.yahoo || t)}/news`, target: "_blank", rel: "noopener" }, "Open on Yahoo Finance ↗")));
}
function gateOf(t) { const g = state.data && state.data.gate; return g && g.stocks ? g.stocks[t] || null : null; }
function gateChip(t) {
  const g = gateOf(t);
  if (!g || g.gate_open !== false) return null;
  return h("span", { class: "pill " + (g.exempt ? "g-watch" : g.soft ? "g-soft" : "g-sell"), ...inp("gate") }, g.exempt ? "Gate closed · exempt" : g.soft ? "Gate soft-closed" : "Gate closed");
}
function gaugeBar(g) {
  const p = g.parts || {}, w = (g.gate_open ? [40 * (p.depth || 0), 40 * (p.exhaust || 0), 20 * (p.trigger ? 1 : 0)] : [0, 0, 0]);
  return h("div", { class: "gauge", role: "img", "aria-label": g.gate_open ? `Pullback gauge ${g.gauge} of 100` : "Gauge off: gate closed" },
    h("i", { class: "gd", style: { width: w[0] + "%" } }), h("i", { class: "ge", style: { width: w[1] + "%" } }), h("i", { class: "gt", style: { width: w[2] + "%" } }));
}
function gateSection(t, r) {
  const g = gateOf(t), G = state.data.gate;
  if (!g) return [];
  if (g.gate_open == null) return section("Trend gate", h("div", { class: "card" }, h("div", { class: "sub" }, "Not enough price history: " + g.why + "."),
    h("div", { class: "note" }, "New listings have no 200-day average. Buying one is a thesis call, not a dip buy.")));
  const ccy = r && r.ccy, p = g.parts || {};
  const C = G.correction || {};
  const head = g.gate_open ? h("span", { class: "pill g-buy", ...inp("gate") }, "Gate open") : g.exempt ? h("span", { class: "pill g-watch", ...inp("gate") }, "Gate closed · correction exemption")
    : g.soft ? h("span", { class: "pill g-soft", ...inp("gate") }, "Gate soft-closed") : h("span", { class: "pill g-sell", ...inp("gate") }, "Gate closed");
  const card = h("div", { class: "card" },
    h("div", { class: "sh-q" }, head, h("span", { class: "sub" }, g.gate_since ? `since ${dLong(g.gate_since)}` : "")),
    h("div", { class: "mnote" }, g.gate_open ? "50-day average is above a rising 200-day, so own-pick and dip buys are allowed (quality 25+ still applies)."
      : g.exempt ? `${g.why}. The S&P is in a correction step, so quality 35+ can still be bought from the correction plan's list.`
      : g.soft ? `${g.why}. Soft close: quality ${r ? r.quality + "/40" : "35+"} clears the correction plan's 35 bar, so if the S&P falls 10% from its high${C.spx_step ? ` (to ${Math.round(C.spx_step).toLocaleString("en-GB")}, now ${Math.round(C.spx_close).toLocaleString("en-GB")}, ${C.spx_drawdown_pct}%)` : ""}, it can be bought from the correction list with the gate still closed. Until then, no own-pick buys.`
      : `${g.why}. No own-pick buys and no dip-buy alerts until it reopens; you'll get an alert when it does.`),
    kv([["50-day average", ccy ? money(g.ma50, ccy) : num(g.ma50, 2)], ["200-day average", `${ccy ? money(g.ma200, ccy) : num(g.ma200, 2)} · ${g.ma200_rising ? "rising" : "falling"}`],
      ["Prices", g.source === "daily closes" ? "daily closes" : "weekly history plus today's Trading 212 price"]]));
  if (g.gate_open) card.append(h("div", { class: "faint", style: { "margin-top": "12px", "font-size": ".76rem", "text-transform": "uppercase", "letter-spacing": ".06em" } }, "Pullback gauge · information only"),
    h("div", { class: "sh-q" }, h("b", null, `${g.gauge}/100`), h("span", { class: "sub" }, g.gauge_label)), gaugeBar(g),
    h("div", { class: "glegend" }, h("span", null, h("i", { class: "gd" }), `Depth ${p.depth_atr} ATRs`), h("span", null, h("i", { class: "ge" }), `RSI low ${p.rsi_min5}${p.speeding ? ", drops speeding up" : ""}`),
      h("span", null, h("i", { class: "gt" }), p.trigger ? "Closed above the last 3 days" : "No turn yet")),
    h("div", { class: "note" }, `Not a buy signal: tested on 138 stocks 2019–26, buying on the gauge did no better than buying on any uptrend day. Tracked live in Proof; review ${dLong(G.review)}.`));
  return section("Trend gate", card);
}

// ---------- trim plans: valuation against the stock's own history ----------
const VB = { "Undervalued": "buy", "Normal": "watch", "Stretched": "trim", "Very stretched": "sell" };
function trimOf(t) { const p = (state.data.trims || {}).plans || {}; return p[t] || null; }
function valLine(v) {
  if (!v || !v.valuation) return null;
  const parts = [];
  if (v.trailing_vs_hist != null) parts.push(`trailing P/E ${num(v.trailing_vs_hist, 2)}×`);
  if (v.forward_vs_hist != null) parts.push(`forward P/E ${num(v.forward_vs_hist, 2)}×`);
  return `${v.valuation}` + (v.stretch != null ? ` · ${num(v.stretch, 2)}× its usual P/E` : "") + (parts.length ? ` (${parts.join(", ")} its 5-yr median ${num(v.hist_pe)})` : "")
    + (v.peg != null ? `, PEG ${num(v.peg, 2)}` : "");
}
function trimSection(t) {
  const v = trimOf(t);
  if (!v || !v.plan) return [];
  const pl = v.plan, ccy = v.ccy;
  const steps = [["1", "Sell ⅓", "when Stretched against its own history"], ["2", "Sell ⅓", "Very stretched, or Stretched with RSI 70+"],
    ["3", "Keep ⅓ as core", "sold only on a sell warning, not on price"]];
  const track = h("div", { class: "stages" }, ...steps.map(([n, what, when]) => {
    const k = Number(n), st = pl.stage_done >= k ? "done" : pl.stage_now === k ? "now" : "next";
    return h("div", { class: "stage " + st }, h("i", null, st === "done" ? "✓" : n), h("b", null, `Stage ${n} · ${what}`), h("span", st === "now" ? says("Trim", t) : null, st === "done" ? "Done" : st === "now" ? "Due now" : when));
  }));
  return section("Trim plan", h("div", { class: "card" },
    h("div", { class: "sh-q" }, h("span", { class: "pill g-" + (VB[v.valuation] || "hold"), ...inp("valuation") }, v.valuation || "No valuation"), h("span", { class: "sub" }, pl.start ? `Plan since ${dLong(pl.start)} · ${pl.sold_pct}% sold` : "No plan running")),
    h("div", { class: "mnote" }, pl.action), track,
    v.note ? h("div", { class: "note" }, v.note + ".") : null,
    h("div", { class: "note" }, "Judged against this stock's own 5-year P/E (the mean of trailing and forward) and its PEG, not the sticker price. Stages are read from your Trading 212 sells since the plan started; each is a third of the position at the start. Backtested 2024–26 on the watchlist: the plan beat holding in 14 of 19 trimmed stocks. % of position only.")));
}

// ---------- growth test and research library ----------
const GV = { "Profitable": "buy", "Scales to profit": "watch", "Doesn't scale": "sell", "Unclear": "hold", "n/a": "hold" };
const CUR = c => ({ USD: ["$", "¢"], GBP: ["£", "p"], EUR: ["€", "c"] }[c] || ["", "%"]);
function amtM(v, ccy) {
  if (v == null) return "n/a";
  const sym = CUR(ccy)[0] || (ccy ? ccy + " " : "");
  const a = Math.abs(v), sign = v < 0 ? "−" : "";
  return sign + (a >= 1000 ? `${sym}${(a / 1000).toFixed(1)}bn` : `${sym}${Math.round(a)}m`);
}
function growthOf(group, t) { const u = state.data.unitecon || {}; return (u[group] || {})[t] || null; }
function growthChart(u) {
  const q = (u.quarters || []).filter(x => x.rev != null && x.costs != null).slice().reverse();
  const f = u.total_fit;
  if (q.length < 4) return null;
  const W = 320, H = 190, L = 8, R = 8, T = 10, B = 26;
  const xs = q.map(x => x.rev), ys = q.map(x => x.costs);
  let x1 = Math.max(...xs) * 1.08;
  const be = u.breakeven_rev;
  const showBe = be && be <= Math.max(...xs) * 2.6 && u.verdict !== "Profitable";
  if (showBe) x1 = Math.max(x1, be * 1.08);
  const x0 = 0, y0 = 0, y1 = Math.max(x1, ...ys) * 1.05;
  const X = v => L + (v - x0) / (x1 - x0) * (W - L - R), Y = v => H - B - (v - y0) / (y1 - y0) * (H - T - B);
  const g = s("svg", { class: "gchart", viewBox: `0 0 ${W} ${H}`, role: "img", "aria-label": "Quarterly revenue against total costs, with the cost line fitted through them" });
  // y1 >= x1, so the loss side of the diagonal is the quad (0,0) (x1,x1) (x1,y1) (0,y1)
  g.append(s("polygon", { class: "gc-loss", points: `${X(0)},${Y(0)} ${X(x1)},${Y(x1)} ${X(x1)},${Y(y1)} ${X(0)},${Y(y1)}` }));
  g.append(s("line", { class: "gc-even", x1: X(0), y1: Y(0), x2: X(x1), y2: Y(x1) }));
  g.append(s("text", { class: "gc-lab", x: X(x1) - 4, y: Y(x1) + 14, "text-anchor": "end" }, "costs = revenue"));
  g.append(s("text", { class: "gc-lab loss", x: X(0) + 6, y: T + 12 }, "loss"), s("text", { class: "gc-lab prof", x: X(x1) - 6, y: H - B - 6, "text-anchor": "end" }, "profit"));
  if (f && f.per1 > 0 && f.fixed > 0) {
    const xe = showBe ? Math.max(be, Math.max(...xs)) : x1;
    g.append(s("line", { class: "gc-fit", x1: X(0), y1: Y(f.fixed), x2: X(xe), y2: Y(f.fixed + f.per1 * xe) }));
    if (showBe) g.append(s("circle", { class: "gc-be", cx: X(be), cy: Y(be), r: 4 }));
  }
  q.forEach((p, i) => g.append(s("circle", { class: "gc-pt" + (p.costs > p.rev ? " loss" : ""), cx: X(p.rev), cy: Y(p.costs), r: i === q.length - 1 ? 5 : 3.2 })));
  const last = q[q.length - 1];
  const nearEdge = X(last.rev) > W - 70;
  g.append(s("text", { class: "gc-lab", x: X(last.rev) + (nearEdge ? -9 : 9), y: Y(last.costs) + (nearEdge ? -9 : 4), "text-anchor": nearEdge ? "end" : "start" }, last.q));
  g.append(s("line", { class: "gc-ax", x1: L, y1: H - B, x2: W - R, y2: H - B }));
  g.append(s("text", { class: "gc-lab", x: W - R, y: H - 8, "text-anchor": "end" }, `revenue a ${u.period || "quarter"} → ${amtM(x1, u.ccy)}`));
  g.append(s("text", { class: "gc-lab", x: L, y: H - 8 }, "0"));
  return g;
}
function growthSection(group, t) {
  const u = growthOf(group, t);
  if (!u) return [];
  const [, sub] = CUR(u.ccy), one = CUR(u.ccy)[0] ? CUR(u.ccy)[0] + "1" : "unit";
  const card = h("div", { class: "card" },
    h("div", { class: "sh-q" }, h("span", { class: "pill g-" + (GV[u.verdict] || "hold"), ...inp("growth") }, u.verdict),
      u.latest && u.latest.om != null ? h("span", { class: "sub" }, `Operating margin ${pct(u.latest.om)} in ${u.latest.q}`) : null),
    h("div", { class: "mnote", style: { "margin-top": "8px" } }, u.why || ""));
  const tf = u.total_fit, gf = u.gross_fit;
  if (tf && u.verdict !== "n/a") {
    const ch = growthChart(u);
    if (ch) card.append(ch, h("div", { class: "note" }, "Each dot is a " + (u.period || "quarter") + ": revenue across, total costs up. Above the diagonal is a loss. The dashed line is the fitted cost line: where it starts on the left is the fixed cost, its slope is the cost of each extra sale" + (u.breakeven_rev && u.breakeven_x <= 2.6 && u.verdict !== "Profitable" ? "; the ring is breakeven." : ".")));
    card.append(h("div", { class: "kpis" },
      kpi(`Per extra ${one} of sales`, `${tf.cents}${sub}`, "after all costs"),
      kpi("Gross, per extra " + one, gf ? `${gf.cents}${sub}` : "n/a", gf ? "before overheads" : (u.gross_note ? "source data jumps" : "no gross line")),
      kpi("Fixed costs", amtM(tf.fixed, u.ccy), `a ${u.period || "quarter"} · fit R² ${tf.r2}`),
      u.verdict === "Profitable" ? kpi("Breakeven", "Past it", u.breakeven_x == null ? "already profitable" : `at ${u.breakeven_x}× today's revenue`)
        : kpi("Breakeven", u.breakeven_x == null ? "n/a" : `${u.breakeven_x}× revenue`, u.breakeven_rev == null ? "" : amtM(u.breakeven_rev, u.ccy) + " a " + (u.period || "quarter"))));
    const facts = [];
    if (u.ttm_fcf != null) facts.push(`Free cash flow, last 12 months: ${amtM(u.ttm_fcf, u.ccy)}`);
    if (u.shares_yoy != null) facts.push(`Share count ${pct(u.shares_yoy)} on a year ago`);
    if (facts.length) card.append(h("div", { class: "note" }, facts.join(" · ")));
  }
  card.append(h("div", { class: "note" }, `A straight line through the last ${u.n || 8} ${u.period || "quarter"}s of reported results, re-fitted every Friday. Cost cuts and one-offs move it, so read it as what the last 2 years say. `,
    u.source ? h("a", { href: u.source, target: "_blank", rel: "noopener" }, "Quarterly results ↗") : null));
  return section("Does growth fix it?", card);
}
const CL = { holds: ["✓", "buy", "Still holds"], broken: ["✗", "sell", "Broken"], unchecked: ["?", "hold", "Not testable yet"],
  watch: ["⏳", "hold", "Watching"], overdue: ["!", "trim", "Deadline passed"] };
function researchCard(e, withTicker) {
  const since = c => !c.since ? "" : c.first_check ? ` · first checked ${dLong(c.since)}` : /^\d{4}-\d{2}-\d{2}$/.test(c.since) ? ` · since ${dLong(c.since)}` : ` · since ${c.since}`;
  return h("div", { class: "card rcard" },
    h("a", { class: "rt", href: e.url, target: "_blank", rel: "noopener" }, withTicker ? e.ticker + " · " : "", e.title, " ↗"),
    h("div", { class: "faint" }, `${e.source} · ${dLong(e.date)} · ${e.stance}` + (e.data_to ? ` · data to ${dLong(e.data_to)}` : "")),
    h("div", { class: "rscore" }, h("b", { class: e.broken ? "g-trim" : "g-buy" }, `${e.holds} of ${e.holds + e.broken} testable claims still hold`), " against today's numbers",
      e.claims.length > e.holds + e.broken ? ` · ${e.claims.length - e.holds - e.broken} dated promises to watch` : ""),
    ...e.claims.map(c => h("div", { class: "claim" },
      h("i", { class: "cmark bg-" + CL[c.status][1] }, CL[c.status][0]),
      h("div", null, h("div", null, c.text), h("div", { class: "note" }, `${CL[c.status][2]}${since(c)}. ${c.detail || ""}`)))),
    e.method ? h("details", null, h("summary", null, "Method and caveats"), h("div", { class: "note" }, e.method), e.caveats ? h("div", { class: "note" }, e.caveats) : null) : null);
}
function researchSection(group, t) {
  const list = ((state.data.research || {}).entries || []).filter(e => e.ticker === t && (!e.group || e.group === group));
  if (!list.length) return [];
  return section("Research", ...list.map(e => researchCard(e, false)),
    h("div", { class: "note" }, "Outside research, saved with its date. Each claim is re-checked every Friday, so you can see what still stands. Send Claude a link or transcript to add one."));
}
function researchLibrary(d) {
  const list = (d.research || {}).entries || [];
  const head = h("div", { class: "h2" }, "Research library");
  if (!list.length) return [head, h("div", { class: "card sub" }, "Nothing saved yet. Send Claude a link or transcript and the claims that the numbers can test.")];
  return [head, ...list.map(e => {
    const c = researchCard(e, true);
    c.classList.add("tap");
    c.addEventListener("click", ev => {
      if (ev.target.closest("a,details")) return;
      if (d.scores.some(r => r.ticker === e.ticker) && e.group !== "holdings") openStock(e.ticker);
      else { const hh = d.holdings.find(x => x.ticker === e.ticker); if (hh) openHolding(hh); }
    });
    return c;
  })];
}
function swingPill(r) {
  const cls = "pill " + (r.swing === "ENTER" ? "g-buy" : r.swing === "READY" ? "g-watch" : "g-hold");
  const held = (actionOf(r.ticker) || {}).held;
  return h("span", { class: cls, ...(r.swing === "ENTER" ? says(held ? "Add" : "Buy", r.ticker) : inp("swing")) }, swingLabel(r.swing));
}
function swingLabel(v) { return { "NO TRADE": "No trade", "ENTER": "Enter", "READY": "Ready", "COUNTER-TREND": "Counter-trend (test)" }[v] || v; }
function kpi(label, value, sub) { return h("div", { class: "kpi" }, h("span", null, label), h("b", null, value), sub ? h("span", null, sub) : null); }
function sbar(label, v, max) {
  return h("div", { class: "sbar" }, h("span", null, label), h("i", { style: { "--w": Math.max(0, Math.min(100, v / max * 100)) + "%" } }), h("b", null, `${num(v, v % 1 ? 1 : 0)}/${max}`));
}

// ---------- marks ----------
function markSvg(cls) {
  return s("svg", { class: cls, viewBox: "0 0 100 100", "aria-hidden": "true" },
    s("line", { class: "mk-sup", x1: 15, y1: 63, x2: 85, y2: 63 }),
    s("polyline", { class: "mk-chart", points: "26,78 37,50 43,63 50,22 74,78" }),
    s("circle", { class: "mk-dot", cx: 43, cy: 63, r: 4.6 }));
}

// ---------- gestures ----------
function setupPullToRefresh() {
  const ptr = $("#ptr"); let y0 = null, dy = 0;
  window.addEventListener("touchstart", e => { y0 = (window.scrollY <= 0 && !sheetOpen && !$("#app").classList.contains("hidden")) ? e.touches[0].clientY : null; dy = 0; }, { passive: true });
  window.addEventListener("touchmove", e => {
    if (y0 == null) return;
    dy = Math.max(0, e.touches[0].clientY - y0);
    const p = Math.min(1, dy / 80);
    ptr.style.transform = `translateY(${-80 + p * 90}px) rotate(${p * 180}deg)`; ptr.style.opacity = String(p);
  }, { passive: true });
  window.addEventListener("touchend", () => {
    if (y0 != null && dy > 80) refresh(true);
    ptr.style.transform = ""; ptr.style.opacity = ""; y0 = null;
  });
  // swipe the sheet down to close
  const sh = $("#sheet"); let sy = null;
  sh.addEventListener("touchstart", e => { sy = sh.scrollTop <= 0 && !e.target.closest(".pc") ? e.touches[0].clientY : null; }, { passive: true });
  sh.addEventListener("touchmove", e => { if (sy != null) { const d = Math.max(0, e.touches[0].clientY - sy); sh.style.transform = d ? `translateY(${d}px)` : ""; } }, { passive: true });
  sh.addEventListener("touchend", e => {
    if (sy == null) return;
    const d = e.changedTouches[0].clientY - sy; sh.style.transform = ""; sy = null;
    if (d > 110) closeSheet(false);
  });
}

// ---------- boot ----------
document.addEventListener("DOMContentLoaded", () => {
  document.querySelectorAll("nav#tabs button").forEach(b => b.addEventListener("click", () => setTab(b.dataset.tab)));
  $("#refresh").addEventListener("click", () => refresh(true));
  $("#scrim").addEventListener("click", () => closeSheet(false));
  window.addEventListener("scroll", () => $("#top").classList.toggle("scrolled", window.scrollY > 4), { passive: true });
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible" && state.token && (!state.fetchedAt || Date.now() - new Date(state.fetchedAt) > 10 * 60_000)) refresh();
  });
  // Redraw on a real width change (rotation) only. The on-screen keyboard changes the height, and redrawing then
  // replaced the focused search box, which closed the keyboard straight away.
  let rt, lastW = window.innerWidth;
  window.addEventListener("resize", () => {
    if (window.innerWidth === lastW) return;
    const el = document.activeElement;
    if (el && (el.tagName === "INPUT" || el.tagName === "TEXTAREA")) return;
    lastW = window.innerWidth;
    clearTimeout(rt); rt = setTimeout(() => state.data && !$("#app").classList.contains("hidden") && render(false), 200);
  });
  setupPullToRefresh();
  if ("serviceWorker" in navigator) navigator.serviceWorker.addEventListener("message", e => {
    if (e.data && e.data.type === "aatrox-alert") refresh(true);
  });
  if (new URLSearchParams(location.search).get("from") === "push") setTimeout(() => playSound("chime"), 1400);
  if ("serviceWorker" in navigator) navigator.serviceWorker.register("../sw.js").catch(() => {});

  const start = () => (state.token ? showApp() : showOnboarding());
  const intro = $("#intro");
  if (matchMedia("(prefers-reduced-motion: reduce)").matches) { intro.remove(); start(); return; }
  setTimeout(() => {
    start();
    const target = state.token ? $("#top .brand") : $("#onboard svg.big");
    const svg = intro.querySelector("svg");
    if (target) {
      const a = svg.getBoundingClientRect(), b = target.getBoundingClientRect();
      svg.style.transform = `translate(${b.left + b.width / 2 - (a.left + a.width / 2)}px, ${b.top + b.height / 2 - (a.top + a.height / 2)}px) scale(${b.width / a.width})`;
    }
    setTimeout(() => intro.classList.add("done"), 280);
    setTimeout(() => intro.remove(), 760);
  }, 1250);
});
