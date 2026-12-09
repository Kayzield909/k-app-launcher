/* Aatrox app field manifest: the one list of what reaches the phone.
   - files: each file the V2 app reads from the private repo, keyed by its name in the app's data. "required"
     files stop the load when missing; any other file gets its "default" instead. "text" files are kept as text,
     the rest are parsed as JSON.
   - score_keys / setup_keys: the fields engine/export.py copies from output/scores.json and output/setups.json
     onto each row of output/watchlist_scores.json and output/swing_setups.json.
   app/v2/app.js reads this through MANIFEST, and engine/appfields.py reads the same text from Python, so keep
   everything between the BEGIN and END lines strict JSON: double quotes, no comments, no trailing commas. */
"use strict";
const MANIFEST =
// BEGIN MANIFEST
{
  "files": {
    "scores":   { "path": "output/watchlist_scores.json", "required": true },
    "setups":   { "path": "output/swing_setups.json", "default": [] },
    "holdings": { "path": "output/holdings_scan_dash.json", "default": [] },
    "log":      { "path": "SIGNAL_LOG.md", "text": true, "default": "" },
    "sync":     { "path": "data/t212_sync.md", "text": true, "default": "" },
    "sparks":   { "path": "output/sparklines.json", "default": {} },
    "alerts":   { "path": "output/alerts.json", "default": [] },
    "mood":     { "path": "output/mood.json", "default": null },
    "notes":    { "path": "output/mood_notes.json", "default": null },
    "logos":    { "path": "output/logos.json", "default": {} },
    "cleanup":  { "path": "output/pie_cleanup.json", "default": { "pies": [] } },
    "reviews":  { "path": "output/review_scores.json", "default": { "scores": {} } },
    "unitecon": { "path": "output/unit_economics.json", "default": {} },
    "research": { "path": "output/research.json", "default": { "entries": [] } },
    "trims":    { "path": "output/trim_plans.json", "default": { "plans": {} } },
    "journal":  { "path": "output/journal.json", "default": null },
    "proof":    { "path": "output/proof.json", "default": null },
    "trimtest": { "path": "output/trim_test.json", "default": null },
    "levels":   { "path": "output/market_levels.json", "default": null },
    "gate":     { "path": "output/gate.json", "default": null },
    "actions":  { "path": "output/actions.json", "default": null },
    "diptest":  { "path": "output/dip_test.json", "default": null }
  },
  "score_keys": [
    "ticker", "name", "ccy", "signal", "score", "quality", "value", "timing", "physics", "price", "sticker", "mos",
    "price_to_sticker", "sticker_basis", "roic", "fcf_margin", "debt_fcf", "piotroski", "gross_margin", "rsi", "disc_200d", "need",
    "next_earnings", "note", "theme", "held", "price_date", "pe", "fwd_pe", "eps_g3y", "peg", "pe_band", "earnings_trend", "pe_signal",
    "pe_note", "hist_pe", "pe_vs_hist", "pe_hist_signal", "avg_cost", "vs_cost_pct", "cost_to_sticker", "entry_grade", "first_buy",
    "ma50", "ma200", "chg52", "rev_g3y", "buy_hold", "kind", "q_parts", "roe"
  ],
  "setup_keys": [
    "ticker", "name", "ccy", "price", "signal", "quality", "trend", "sma10", "monthly_vol_pct", "setup", "setup_reason",
    "support", "support_touches", "buy_zone_top", "dist_support_pct", "stop", "risk_pct", "target", "reward_pct", "rr",
    "swing", "swing_reason", "disaster_stop", "stop_rule"
  ]
}
// END MANIFEST
;
