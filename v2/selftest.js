// Self-test (V3.3): five questions built from the day's own data, once a month, to check you can read the app like an
// investor and swing trader, not that you remember numbers. One of each kind, in this order:
//   action    predict a stock's Action from its inputs
//   reason    pick the check that keeps a stock from being a Buy
//   unlock    say what would have to change for a Wait to become a Buy
//   swing     pick the best swing setup of three
//   fund      read one fundamental of a live stock
// Every question is multiple choice, with one right answer and a one-line explanation from learn.js or the Action's
// own reason. Results stay on this phone (localStorage "aatrox-selftest"), one record per attempt.

const SELFTEST_KEY = "aatrox-selftest";
const SELFTEST_PASS = 4;
// the screen each kind of question reads, so misses point at the screen that confused you
const SELFTEST_SCREEN = { action: "Signals row (Action chip)", reason: "Stock sheet header (Action reason)",
  unlock: "Stock sheet: trend gate and Price level", swing: "Swing tab", fund: "Stock sheet: Quality and Valuation" };

function shuffle(a, rnd) { a = a.slice(); for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(rnd() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; }
const pick = (a, rnd) => a.length ? a[Math.floor(rnd() * a.length)] : null;
const fx = (v, d = 2) => v == null ? "n/a" : Number(v).toFixed(d).replace(/\.?0+$/, "");

// what stands between a stock and Buy/Add, in the Action's order (sell warning, buy hold, quality, gate, price)
function blockers(r, a, g) {
  const b = [];
  if (/Sell warning/i.test(a.reason || "")) b.push("sell");
  if (r.buy_hold) b.push("hold");
  if (r.quality != null && r.quality < 25) b.push("quality");
  if (g && g.gate_open === false && !g.exempt) b.push("gate");
  if (r.price_to_sticker == null || r.price_to_sticker > 0.5) b.push("price");
  return b;
}
const BLOCK_TEXT = { sell: "Red flags: a sell warning on the business", hold: "A buy hold until an event clears",
  quality: "Quality under 25/40", gate: "The trend gate is closed", price: "Price above the 0.5x buy line" };
const UNLOCK_TEXT = {
  quality: () => "Quality rising to 25/40 or more",
  gate: () => "The 50-day average crossing above a rising 200-day (the trend gate opening)",
  price: r => `The price falling to the buy line${r.mos != null ? ` (about ${fx(r.mos)} ${r.ccy || ""})`.replace(/ \)/, ")") : ""}` };
const UNLOCK_WRONG = ["A big jump in news headlines (a News flag)", "An analyst upgrade to Buy", "The price rising above its 52-week high", "RSI climbing over 70"];

function inputsOf(r, a, g) {
  return [
    ["Owned", a.held ? "Yes, a holding" : "No, watchlist only"],
    ["Price ÷ sticker", r.price_to_sticker == null ? "No sticker price" : `${fx(r.price_to_sticker)}× (buy line 0.5×)`],
    ["Quality", `${r.quality}/40`],
    ["Trend gate", !g || g.gate_open == null ? "Not enough history" : g.gate_open ? "Open" : g.exempt ? "Closed, correction exemption" : g.soft ? "Soft-closed" : "Closed"],
    ["Red flags", /Sell warning/i.test(a.reason || "") ? "Sell warning" : "None that decide it"],
    ["Buy hold", r.buy_hold ? "Yes" : "No"]];
}

function qAction(d, rnd) {
  const acts = d.actions.stocks, gate = (d.gate && d.gate.stocks) || {};
  const pool = d.scores.filter(r => acts[r.ticker] && r.quality != null && !/swing|trim|stop|correction/i.test(acts[r.ticker].reason || ""));
  // favour stocks whose Action isn't the most common answer, so the question has teeth
  const rare = pool.filter(r => !["Hold", "Wait"].includes(acts[r.ticker].action));
  const r = pick(rare.length && rnd() < 0.5 ? rare : pool, rnd);
  if (!r) return null;
  const a = acts[r.ticker];
  const options = a.held ? ["Add", "Hold", "Trim", "Sell"] : ["Buy", "Wait", "Avoid"];
  return { kind: "action", ticker: r.ticker, prompt: `${r.ticker} (${r.name}). From these inputs alone, what's today's Action?`,
    facts: inputsOf(r, a, gate[r.ticker]), options, answer: a.action,
    explain: `${a.action}: ${a.reason}. The first rule that matches decides: red flags, then a buy hold, quality under 25 or a closed gate, then price at the buy line.` };
}

function qReason(d, rnd) {
  const acts = d.actions.stocks, gate = (d.gate && d.gate.stocks) || {};
  const all = d.scores.filter(r => acts[r.ticker] && !["Buy", "Add"].includes(acts[r.ticker].action));
  const clean = all.map(r => ({ r, b: blockers(r, acts[r.ticker], gate[r.ticker]) })).filter(x => x.b.length);
  const single = clean.filter(x => x.b.length === 1);
  const x = pick(single.length ? single : clean, rnd);
  if (!x) return null;
  const a = acts[x.r.ticker], right = x.b[0];
  const wrong = shuffle(Object.keys(BLOCK_TEXT).filter(k => !x.b.includes(k)), rnd).slice(0, 3);
  return { kind: "reason", ticker: x.r.ticker, prompt: x.b.length === 1 ? `${x.r.ticker} is ${a.action}, not a buy. What's the reason?` : `${x.r.ticker} is ${a.action}. Several checks fail; which one decides it first?`,
    facts: inputsOf(x.r, a, gate[x.r.ticker]), options: shuffle([BLOCK_TEXT[right], ...wrong.map(k => BLOCK_TEXT[k])], rnd), answer: BLOCK_TEXT[right],
    explain: `The deciding reason on its sheet: "${a.reason}". ${x.b.length > 1 ? "Order matters: red flags, buy hold, quality, gate, then price." : "Everything else already passes."}` };
}

function qUnlock(d, rnd) {
  const acts = d.actions.stocks, gate = (d.gate && d.gate.stocks) || {};
  const pool = d.scores.filter(r => acts[r.ticker] && ["Wait", "Hold"].includes(acts[r.ticker].action))
    .map(r => ({ r, b: blockers(r, acts[r.ticker], gate[r.ticker]) })).filter(x => x.b.length === 1 && UNLOCK_TEXT[x.b[0]]);
  const x = pick(pool, rnd);
  if (!x) return null;
  const a = acts[x.r.ticker], right = UNLOCK_TEXT[x.b[0]](x.r);
  const others = Object.keys(UNLOCK_TEXT).filter(k => k !== x.b[0]).map(k => UNLOCK_TEXT[k](x.r));
  const wrong = shuffle([...shuffle(UNLOCK_WRONG, rnd).slice(0, 2), ...others], rnd).slice(0, 3);
  const verb = a.held ? "Add" : "Buy";
  return { kind: "unlock", ticker: x.r.ticker, prompt: `${x.r.ticker} is ${a.action} today. Which one change would make it ${verb}?`,
    facts: inputsOf(x.r, a, gate[x.r.ticker]), options: shuffle([right, ...wrong], rnd), answer: right,
    explain: `Only one check fails for ${x.r.ticker}: ${BLOCK_TEXT[x.b[0]].toLowerCase()}. News flags and analyst calls never change an Action.` };
}

// the swing rule's ideal: quality 25+, uptrend, a confirmed bounce at monthly support, reward at least twice the risk
function swingPoints(w) {
  return (w.quality >= 25 ? 4 : 0) + (w.trend === "Up" ? 3 : w.trend === "Sideways" ? 1 : 0)
    + ({ "CONFIRMED BOUNCE": 3, "AT SUPPORT": 2, "APPROACHING": 1 }[w.setup] || 0) + (w.rr >= 2 ? 1 : 0);
}
const SETUP_WORDS = { "CONFIRMED BOUNCE": "Confirmed bounce at support", "AT SUPPORT": "At support", "APPROACHING": "Approaching support",
  "EXTENDED": "Extended, well above support", "SUPPORT BROKEN": "Support broken" };
function qSwing(d, rnd) {
  const pool = (d.setups || []).filter(w => w.quality != null && w.trend && w.setup);
  for (let tries = 0; tries < 40; tries++) {
    const three = shuffle(pool, rnd).slice(0, 3);
    if (three.length < 3) return null;
    const pts = three.map(swingPoints), best = Math.max(...pts);
    if (pts.filter(p => p === best).length !== 1 || best - [...pts].sort((a, b) => b - a)[1] < 2) continue;
    const win = three[pts.indexOf(best)];
    if (win.quality < 25 || !["CONFIRMED BOUNCE", "AT SUPPORT", "APPROACHING"].includes(win.setup)) continue;
    const line = w => `quality ${w.quality}/40 · ${w.trend} trend · ${SETUP_WORDS[w.setup] || w.setup} · reward ÷ risk ${w.rr == null ? "n/a" : fx(w.rr, 1)}`;
    const fault = w => [w.quality < 25 ? "quality under 25" : null, w.trend === "Down" ? "a downtrend" : null,
      w.setup === "SUPPORT BROKEN" ? "support broken" : w.setup === "EXTENDED" ? "too far above support" : null,
      w.rr != null && w.rr < 2 ? "reward under twice the risk" : null].filter(Boolean);
    const others = three.filter(w => w !== win).map(w => `${w.ticker} has ${fault(w).join(", ") || "a weaker setup"}`).join("; ");
    const weak = fault(win).filter(f => f !== "a downtrend");
    const caveat = (weak.length ? ` Its own weak spot: ${weak.join(", ")}.` : "") + (win.trend === "Up" ? "" : win.trend === "Down"
      ? ` And it's in a downtrend, so the rule wouldn't say Enter: a bounce there is only logged as a test.` : ` And it isn't in an uptrend yet, so the rule wouldn't say Enter.`);
    return { kind: "swing", ticker: win.ticker, prompt: "Which of these three is the best swing setup?",
      facts: three.map(w => [w.ticker, line(w)]), options: three.map(w => w.ticker), answer: win.ticker,
      explain: `${win.ticker}: ${line(win)}. The ideal is a quality business (25+) bouncing off monthly support in an uptrend, paying at least twice its risk. ${others}.${caveat}` };
  }
  return null;
}

// a fundamental of a live stock, read through its Explainer; the options are that Explainer's own readings
const FUND = [["ROIC", "roic", "%", [-5, 5, 12, 20]], ["Debt ÷ FCF", "debt_fcf", " yrs", [-1, 2, 4, 8]], ["Piotroski", "piotroski", "/9", [2, 5, 8]],
  ["FCF margin", "fcf_margin", "%", [-5, 5, 20]], ["PEG", "peg", "", [-1, 0.8, 1.5, 3]], ["Price ÷ sticker", "price_to_sticker", "×", [0.4, 0.8, 1.2, 2]],
  ["Gross margin", "gross_margin", "%", [-5, 25, 60]], ["P/E vs history", "pe_vs_hist", "×", [0.8, 1.1, 1.4, 2]]];
function qFund(d, rnd) {
  for (const [label, key, unit, probes] of shuffle(FUND, rnd)) {
    const e = LEARN[label];
    const r = pick(d.scores.filter(x => x[key] != null && !(x.kind && ["bank", "insurer", "reit", "utility"].includes(x.kind))), rnd);
    if (!e || !e.means || !r) continue;
    const right = e.means(Number(r[key]), "");
    const options = [...new Set(probes.map(p => e.means(p, "")).concat(right))].filter(Boolean);
    if (!right || options.length < 3) continue;
    return { kind: "fund", ticker: r.ticker, prompt: `${r.ticker}'s ${label} is ${fx(r[key], unit === "%" ? 1 : 2)}${unit}. What does that tell you?`,
      facts: [["What it is", e.what]], options: shuffle(options, rnd), answer: right, explain: `${e.good}` };
  }
  return null;
}

// five questions, one of each kind; a kind today's data can't support is skipped rather than faked
function buildSelfTest(d, rnd = Math.random) {
  if (!d || !d.scores || !d.actions || !d.actions.stocks) return [];
  return [qAction, qReason, qUnlock, qSwing, qFund].map(f => f(d, rnd)).filter(Boolean);
}

function selfTestHistory() { try { return JSON.parse(localStorage.getItem(SELFTEST_KEY) || "[]"); } catch (e) { return []; } }
function saveSelfTest(rec) { const h = selfTestHistory(); h.push(rec); try { localStorage.setItem(SELFTEST_KEY, JSON.stringify(h.slice(-60))); } catch (e) {} }
// taken this month (by this phone's calendar)?
function selfTestDone(month) { return selfTestHistory().some(r => r.month === month); }
// how often each screen tripped you up, most first
function selfTestTrips() {
  const n = {};
  for (const r of selfTestHistory()) for (const m of r.misses || []) n[m.screen] = (n[m.screen] || 0) + 1;
  return Object.entries(n).sort((a, b) => b[1] - a[1]);
}
