// Explainers (V3.3): one home for what every number on a stock sheet means. Tap a label on a sheet to read its card;
// the Self-test's explanations come from here too. Keyed by the label as the sheet shows it, with the currency taken
// out ("Per extra $1 of sales" and "Per extra £1 of sales" share one entry). Each entry says what the number is, what
// good looks like (the engine's own thresholds where it has them), and, where it can, what this stock's value means.
// The UX check fails if a label on any sheet has no entry here and isn't in LEARN_SKIP.

// labels that are dates or facts about you, not numbers to learn
const LEARN_SKIP = ["First bought", "Next earnings", "Scored", "Sticker basis", "Type", "Need", "Entry"];

const learnKey = label => String(label || "").trim().replace(/[$£€]1\b/g, "1").replace(/\bunit\b/g, "1");

// n: the first number in the value as shown, text: the value as shown; returns a line about this stock, or null to just show the value
const band = (n, steps) => { if (n == null) return null; for (const [lim, txt] of steps) if (n <= lim) return txt; return steps[steps.length - 1][1]; };

const LEARN = {
  // ---------- price and the Rule 1 sticker ----------
  "Sticker": { what: "The Rule 1 sticker price: what the business is worth today, from its earnings, a growth rate it can keep up, and a 15% yearly return you want back.",
    good: "Nothing is good or bad on its own. It's the yardstick every price is measured against." },
  "Buy below": { what: "Half the sticker price. The gap is your margin of safety: room to be wrong about growth and still do well.",
    good: "Buying at or under this line is the Rule 1 entry. The Action only says Buy or Add here, unless a confirmed swing setup or a correction step applies.",
    means: (n, text) => text ? `The line for this stock is ${text}. Compare it with today's price at the top of the sheet.` : null },
  "Price ÷ sticker": { what: "Today's price divided by the sticker price. 1.0 means priced at fair value.",
    good: "0.5 or less is a deep discount (the buy line). Under 1.0 is below sticker. Over 1.3 is expensive.",
    means: n => band(n, [[0.5, "At or under the buy line: a deep discount."], [1, "Below sticker but above the buy line: worth watching, not yet a Rule 1 buy."], [1.3, "Around fair value."], [Infinity, "Above sticker: you'd be paying for growth that hasn't happened yet."]]) },
  "Cost ÷ today's sticker": { what: "What you paid, divided by today's sticker price.",
    good: "Under 1.0 means you bought below what the business is worth today.",
    means: n => band(n, [[0.5, "You bought at a deep discount to today's value."], [1, "You bought below today's value."], [Infinity, "You paid more than today's value; the business needs to grow into it."]]) },
  "Score": { what: "The scorecard total out of 100: quality 40, value 35, timing 15, physics 10.",
    good: "Higher is better, but the Action, not the score, says what to do. A high score with the gate closed is still a Wait." },
  "52-week": { what: "How far the price moved over the past year.",
    good: "Neither. A big fall in a quality business can be an opportunity; in a weak one it's a warning." },
  "Average cost": { what: "The average price you paid per share, from your Trading 212 trades.", good: "Lower than today's price means the position is in profit." },
  "vs cost": { what: "How far today's price is above or below what you paid.", good: "Neither on its own: Rule 1 judges against the sticker, not your cost.",
    means: n => n == null ? null : n >= 0 ? "In profit on this position." : "Below what you paid. Ask whether the business changed, not the price." },
  "Buy zone up to": { what: "The top of the swing buy zone: a little above monthly support, where a bounce entry still has a good reward for its risk.",
    good: "It's a price level, not an instruction. A swing buy also needs quality 25+, the gate open and a confirmed bounce." },

  // ---------- the score breakdown ----------
  "Quality": { what: "Quality out of 40: ROIC (15), FCF margin (10), Debt ÷ FCF (10) and Piotroski (5). Banks and insurers are scored on return on equity, earnings growth and earnings trend instead.",
    good: "25+ is needed for any buy or dip-buy. 35+ can be bought from the correction list even with the trend gate closed.",
    means: n => band(n, [[24, "Under 25: no buys, however cheap. The 15 Nov backtest found the swing rule lost money on stocks like this."], [34, "25 to 34: good enough to buy when price and trend agree."], [Infinity, "35+: a top-quality business; buyable in a correction even with the gate closed."]]) },
  "Value": { what: "Value out of 35: how cheap the price is against the sticker, and how the P/E compares with growth (PEG).", good: "Higher means cheaper." },
  "Timing": { what: "Timing out of 15: how far the price is under the sticker, whether RSI shows selling is done, and whether it's turning up.", good: "Higher means a better moment, but timing never overrides the trend gate." },
  "Physics": { what: "Physics out of 10: the business's real-world momentum, like demand and capacity in its industry.", good: "Higher is better. It's the smallest part of the score." },

  // ---------- valuation ----------
  "Trailing P/E": { what: "Price ÷ earnings per share over the last 12 months: how many years of today's profit you pay for.",
    good: "Only meaningful against the stock's own history and its growth. A P/E of 30 can be cheap for a fast grower and dear for a slow one.",
    means: n => n == null ? null : n <= 0 ? "Negative: the company lost money over the last year." : `You pay about ${Math.round(n)} years of last year's profit.` },
  "Forward P/E": { what: "Price ÷ the earnings analysts expect over the next 12 months.", good: "Lower than the trailing P/E means profit is expected to grow." },
  "5-yr median P/E": { what: "The stock's typical P/E over the last five years.", good: "It's the stock's own normal. Today's P/E well above it means the market is paying more than usual." },
  "P/E vs history": { what: "Today's P/E against the stock's own 5-year median, as a ratio. 1.0 means its usual valuation.",
    good: "Under 1.0 is cheaper than usual. Over 1.5 is stretched.",
    means: n => band(n, [[0.9, "Cheaper than its usual P/E."], [1.2, "About its usual P/E."], [1.5, "Somewhat above its usual P/E."], [Infinity, "Well above its usual P/E: stretched."]]) },
  "Vs its own history": { what: "How today's valuation compares with the stock's last five years.", good: "Undervalued or Normal are fine. Stretched and Very stretched mean more risk if growth disappoints." },
  "PEG": { what: "P/E divided by the expected yearly earnings growth. It asks: is the P/E paid for by growth?",
    good: "1 or less is cheap for its growth, 1 to 2 fair, over 2 expensive.",
    means: n => band(n, [[0, "Not meaningful: earnings are negative or shrinking."], [1, "Cheap for the growth expected."], [2, "Fair for the growth expected."], [Infinity, "Expensive: the P/E runs ahead of the growth expected."]]) },
  "EPS growth forecast": { what: "Analysts' expected yearly growth in earnings per share (EPS: profit divided by the number of shares).",
    good: "10%+ is solid. Over 25% rarely lasts, so the app flags it.", means: n => band(n, [[0, "Earnings expected to shrink."], [10, "Modest growth."], [25, "Solid growth."], [Infinity, "Very fast growth: check it can last."]]) },
  "3-year EPS growth": { what: "How fast earnings per share actually grew per year over the last three years.", good: "10%+ a year is the Rule 1 bar for a growing business." },
  "Earnings trend": { what: "Whether earnings per share are rising, flat or falling over recent years.", good: "Rising. Falling earnings make a low P/E a trap rather than a bargain." },

  // ---------- quality and the balance sheet ----------
  "ROIC": { what: "Return on invested capital: profit earned on every pound the business has put to work, debt and equity together. The clearest sign of a moat is a high ROIC held for years.",
    good: "15%+ scores full marks, 10% is the Rule 1 minimum, negative is a red flag.",
    means: n => band(n, [[-0.0001, "Negative: the business destroys capital. A red flag."], [9.999, "Under 10%: no sign of a moat."], [14.999, "10 to 15%: a decent business."], [Infinity, "15%+: a strong sign of a moat, if it has held for years."]]) },
  "Return on equity": { what: "Profit earned on shareholders' money. Used instead of ROIC for banks and insurers, whose debt is their raw material.",
    good: "10%+ and not dropping.", means: n => band(n, [[9.999, "Under 10%."], [Infinity, "10%+: meets the bar."]]) },
  "FCF margin": { what: "Free cash flow as a share of sales: the cash left after running and investing in the business.",
    good: "Over 10% scores full marks; anything above 0 means it funds itself.", means: n => band(n, [[0, "Burns cash."], [10, "Funds itself, with a thin margin."], [Infinity, "Strong cash generation."]]) },
  "Gross margin": { what: "Sales minus the direct cost of what was sold, as a share of sales. Pricing power shows up here.",
    good: "40%+ often means a brand or moat. Negative is a red flag.", means: n => band(n, [[0, "Negative: sells below cost. A red flag."], [40, "Ordinary pricing power."], [Infinity, "High: a sign of pricing power."]]) },
  "Debt ÷ FCF": { what: "How many years of free cash flow it would take to pay off all debt.",
    good: "3 years or less is Rule 1 safe. Over 5 is a red flag.", means: n => band(n, [[0, "No net debt."], [3, "Could clear its debt within 3 years: safe."], [5, "3 to 5 years: watch it."], [Infinity, "Over 5 years: a red flag."]]) },
  "Piotroski": { what: "A 0 to 9 checklist of financial health: profits, cash flow, debt, share dilution and efficiency, each improving or not.",
    good: "7+ is strong. 3 or less is a red flag.", means: n => band(n, [[3, "3 or less: weak and getting weaker. A red flag."], [6, "Middling health."], [Infinity, "7+: strong and improving."]]) },
  "Dip rule": { what: "Whether this stock may be bought below its 200-day average.", good: "Only quality 25+ stocks may be dip-bought; your own dip-buys in weaker stocks trailed the S&P by 22%." },

  // ---------- trend and technicals ----------
  "50-day average": { what: "The average closing price over the last 50 trading days: the short trend.", good: "Above the 200-day average means the short trend is up." },
  "200-day average": { what: "The average closing price over the last 200 trading days: the long trend.", good: "Rising is what the trend gate wants." },
  "50-day vs 200-day": { what: "The 50-day average against the 200-day.", good: "50-day above a rising 200-day opens the trend gate." },
  "Prices": { what: "Which closing prices the trend averages are built from.", good: "The trend gate reads daily closes. Stops, support breaks and the 10-month trend are judged on month-end closes, which cut false alarms." },
  "Price vs 200-day": { what: "How far the price is above or below its 200-day average.", good: "Below it is a dip; only quality 25+ stocks may be bought there.",
    means: n => n == null ? null : n < 0 ? "Below the long trend: a dip." : "Above the long trend." },
  "Trend (10-month average)": { what: "The price against its 10-month average, judged on month-end closes.", good: "Above it is an uptrend. A month-end close below it is a warning for a holding." },
  "Trend": { what: "The direction of the monthly trend: up, sideways or down.", good: "Up. Swing trades in a downtrend are only logged as a test." },
  "RSI (14-day)": { what: "Relative Strength Index: how hard the price has been pushed up or down over 14 days, on a 0 to 100 scale.",
    good: "Under 40 means selling may be exhausted (a better entry); over 70 means overbought.",
    means: n => band(n, [[30, "Oversold: heavy selling lately."], [40, "Selling may be done: a timing plus."], [70, "Neutral."], [Infinity, "Overbought: buyers have run ahead."]]) },

  // ---------- swing setup ----------
  "Verdict": { what: "The swing rule's call: Enter, Ready, No trade, or Counter-trend (test).", good: "Enter needs quality 25+, the trend gate open and a confirmed bounce at monthly support. Then the Action becomes Buy or Add." },
  "Setup": { what: "Where the price is against monthly support: approaching, at support, confirmed bounce, extended, or support broken.", good: "A confirmed bounce at support in an uptrend is the swing entry." },
  "Support": { what: "A price level the stock has bounced from on several month-end closes.", good: "More touches make it more reliable." },
  "Stop (month-end close)": { what: "Where the swing trade is wrong: a month-end close below it means exit.", good: "Judged on month-end closes: +0.57R a trade in the backtest, against −0.19R on daily closes." },
  "Disaster stop (any daily close)": { what: "Twice the stop distance, judged on any daily close.", good: "A safety net for a crash between month ends." },
  "Target": { what: "The price where the swing trade takes profit, usually the last high or resistance.", good: "Far enough away to pay at least twice the risk." },
  "Reward ÷ risk": { what: "Distance to the target divided by distance to the stop.", good: "2 or more is worth taking.",
    means: n => band(n, [[1.999, "Under 2: the reward doesn't pay for the risk."], [Infinity, "2+: worth the risk if the setup confirms."]]) },

  // ---------- growth and unit economics ----------
  "Per extra 1 of sales": { what: "How much operating profit each extra unit of sales has added recently.", good: "More than the operating margin means profit grows faster than sales: the business scales." },
  "Gross, per extra 1": { what: "How much gross profit each extra unit of sales has added.", good: "Steady or rising means pricing power holds as it grows." },
  "Fixed costs": { what: "Costs that don't move with sales, estimated from how profit tracks revenue.", good: "Large fixed costs with rising sales give operating leverage: profit grows faster than sales." },
  "Breakeven": { what: "The sales level where operating profit is zero, estimated from fixed costs and margin.", good: "Sales well above breakeven mean a safety cushion." },

  // ---------- news and mood ----------
  "News volume": { what: "This week's headline count against the stock's normal.", good: "Around 1x is normal. 10x or more raises the News flag, a prompt to look, never a change of Action." },
  "Headline tone (week)": { what: "How positive or negative this week's headlines read, from −1 to +1.", good: "Mood, not fundamentals: use it to ask why, not to trade." },
  "Reddit": { what: "Mentions on investing subreddits against normal.", good: "Crowd excitement near a high is a warning, not a buy signal." },
  "Stocktwits crowd": { what: "The share of Stocktwits posts that are bullish.", good: "Mostly bullish crowds often come late. Treat it as context." },
};

// the card for one label: { title, what, good, means } or null when there's no entry
function explain(label, valueText) {
  const e = LEARN[learnKey(label)];
  if (!e) return null;
  const m = String(valueText || "").replace(/,/g, "").match(/-?\d+(\.\d+)?/);
  const n = m ? Number(m[0]) : null;
  return { title: label, what: e.what, good: e.good, value: valueText || "", means: e.means ? e.means(n, valueText || "") : null };
}
