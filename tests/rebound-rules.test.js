import test from "node:test";
import assert from "node:assert/strict";
import { readFile, mkdtemp, mkdir, writeFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { pathToFileURL } from "node:url";
import { createHash } from "node:crypto";
import { classifyRegime, scoreReboundRules, revisionFor, ORIGINAL_REVISION } from "../market-risk-scanner/scripts/rebound-rules.js";
import { marketContext, parseShortRestrictions, parseDayTrade, inspectCandidate } from "../scripts/trading-desk.js";
import { oneLotBudget } from "../market-risk-scanner/risk-budget.js";
import { quoteSnapshot, fetchLivePrices } from "../market-risk-scanner/scripts/fetch-live-prices.js";
import { freshPrices } from "../market-risk-scanner/quote-freshness.js";
import { summarizeV2 } from "../scripts/strategy-v2-summary.js";
import { V2_VERSION } from "../market-risk-scanner/scripts/strategy-v2.js";
import { fetchOfficialJson } from "../scripts/official-json.js";
import { reusableCloseCache } from "../scripts/strategy-v2-data.js";

const config = JSON.parse(await readFile(new URL("../data/shared/strategy-v2-config.json", import.meta.url)));
const rules = config.reboundRules;
const rising = Array.from({ length: 61 }, (_, i) => ({ open: 14 + i * 0.1, close: 14.1 + i * 0.1, low: 13.9 + i * 0.1, high: 14.15 + i * 0.1, volume: 2000000 }));
const f = { close: 20.1, ma5: 19.9, ma20: 22, relative5Pct: 1, relative20Pct: -2, avgVolume20: 1500000, slope10: 0.1, return5Pct: 2 };

test("close-cache reuse rejects a new session, invalid bars, missing provenance and future fetch times", async () => {
  const history = JSON.parse(await readFile(new URL("../data/shared/ohlcv-history.json", import.meta.url)));
  const date = history.meta.asOfDate, now = new Date(history.meta.updatedAt);
  assert.equal(reusableCloseCache(history, date, config, now), true);
  assert.equal(reusableCloseCache(history, "2099-01-01", config, now), false);
  assert.equal(reusableCloseCache(history, date, { ...config, maxPrice: 100 }, now), false);
  assert.equal(reusableCloseCache({ ...history, index: history.index.slice(0, -1) }, date, config, now), false);
  assert.equal(reusableCloseCache({ ...history, sources: {} }, date, config, now), false);
  assert.equal(reusableCloseCache(history, date, config, new Date("2000-01-01")), false);
});

test("official requests retry transient failures within a bound and identify the failed endpoint", async () => {
  let calls = 0;
  const result = await fetchOfficialJson("https://www.twse.com.tw/test", { delayMs: 0, request: async () => { if (++calls === 1) throw new Error("timeout"); return { ok: true, json: async () => ({ stat: "OK" }) }; } });
  assert.equal(result.stat, "OK");
  assert.equal(calls, 2);
  calls = 0;
  await assert.rejects(() => fetchOfficialJson("https://www.twse.com.tw/test", { delayMs: 0, request: async () => { calls++; throw new Error("timeout"); } }), /\/test: timeout/);
  assert.equal(calls, 2);
  calls = 0;
  await assert.rejects(() => fetchOfficialJson("https://www.twse.com.tw/test", { delayMs: 0, request: async () => { calls++; return { ok: false, status: 404 }; } }), /HTTP 404/);
  assert.equal(calls, 1);
});

test("new selection revision starts prospectively, with research-only early preview", () => {
  assert.equal(revisionFor(config, "2026-11-30"), ORIGINAL_REVISION);
  assert.equal(revisionFor(config, "2026-12-01"), rules.revision);
  assert.equal(revisionFor(config, "2026-11-30", true), rules.revision);
  assert.equal(revisionFor({}, "2026-12-01", true), ORIGINAL_REVISION);
});
test("a short rebound within a longer decline is not classified as uninterrupted weakness", () => {
  const closes = [...Array.from({ length: 55 }, (_, i) => 150 - i), 94, 95, 97, 100, 102, 104];
  const index = closes.map((close, i) => ({ date: String(i).padStart(3, "0"), close }));
  assert.equal(classifyRegime(index, "bear"), "bear-rebound");
  const context = marketContext(index);
  assert.ok(context.fivePct > 0);
  assert.ok(context.twentyPct < 0);
  assert.ok(context.drawdown60Pct < 0);
  assert.equal(marketContext([]).status, "insufficient");
});
test("confirmed rebound may qualify before the slow moving average turns up, but not in unconfirmed bear conditions", () => {
  const r = scoreReboundRules(f, rising, "bear-rebound", 0.5, rules);
  assert.ok(f.ma5 < f.ma20);
  assert.equal(r.long.confirmed, true);
  assert.ok(r.long.score >= rules.minScore);
  assert.equal(scoreReboundRules(f, rising, "bear", 0.5, rules).long.confirmed, false);
  assert.equal(scoreReboundRules({ ...f, relative5Pct: -1 }, rising, "bear-rebound", 0.5, rules).long.confirmed, false);
  const fallingVolume = rising.map((b, i) => i === 60 ? { ...b, volume: 100 } : b);
  assert.equal(scoreReboundRules(f, fallingVolume, "bear-rebound", 0.5, rules).long.confirmed, false);
});
test("short rules require a failed rebound and reject excessive extension or continued crash chasing", () => {
  const bars = [...rising.slice(0, -2), { open: 21.5, close: 20.5, high: 22, low: 20, volume: 2000000 }, { open: 21, close: 20, high: 21, low: 19.9, volume: 2000000 }];
  const features = { ...f, close: 20, ma5: 21, ma20: 23, relative5Pct: -2, return5Pct: -3, slope10: -0.1 };
  assert.equal(scoreReboundRules(features, bars, "bear-rebound", 1, rules).short.confirmed, true);
  assert.equal(scoreReboundRules({ ...features, return5Pct: -11 }, bars, "bear-rebound", 1, rules).short.confirmed, false);
  assert.equal(scoreReboundRules(features, bars, "bear-rebound", 0.1, rules).short.confirmed, false);
  assert.equal(scoreReboundRules(features, bars, "bull", 1, rules).short.confirmed, false);
  assert.equal(scoreReboundRules(features, bars.map((b, i) => i === 60 ? { ...b, open: 19 } : b), "bear-rebound", 1, rules).short.confirmed, false);
});
test("official restrictions enforce date/schema and preserve separate short-sale channels", () => {
  const fields = ["證券代號", "暫停融券賣出", "暫停借券賣出", "本日禁止平盤下融券、借券賣出"];
  const payload = { stat: "OK", date: "20261130", fields, data: [["1111", "", "", "*"]] };
  const byCode = parseShortRestrictions(payload, "2026-11-30");
  assert.equal(byCode["1111"].belowCloseBanned, true);
  assert.throws(() => parseShortRestrictions(payload, "2026-12-01"), /日期/);
  assert.throws(() => parseShortRestrictions({ ...payload, data: [["1111", "?", "", ""]] }, "2026-11-30"), /未知/);
  assert.throws(() => parseShortRestrictions({ ...payload, data: [["1111", "", ""]] }, "2026-11-30"), /缺漏/);
  const dayTrade = { date: "2026-11-30", byCode: parseDayTrade({ stat: "OK", date: "20261130", tables: [{ fields: ["證券代號", "暫停現股賣出後\n現款買進當沖註記"], data: [["1111", ""]] }] }, "2026-11-30") };
  const r = inspectCandidate({ code: "1111", side: "short", market: "上市", close: 20, triggerPrice: 19.9 }, { report: { status: "research-only" }, restrictions: { date: "2026-11-30", byCode }, dayTrade, tradeDate: "2026-11-30" });
  assert.equal(r.stage, "price-conflict");
  assert.equal(r.publicChecks.dayTrade.sellFirstSuspended, false);
  assert.equal(r.orderEnabled, false);
  assert.equal(r.executionEligible, false);
  const stale = inspectCandidate({ code: "1111", side: "short", market: "上市" }, { report: { status: "ready" }, restrictions: { date: "2026-11-27", byCode }, dayTrade, tradeDate: "2026-12-01" });
  assert.equal(stale.publicChecks.short, null);
  assert.equal(stale.publicChecks.dayTrade, null);
});
test("one-lot feasibility exposes the model budget instead of inventing an affordable fill", () => {
  const r = oneLotBudget({ triggerPrice: 25, stopPct: 4, side: "long" }, config);
  assert.equal(r.riskBudget, 750);
  assert.ok(r.knownStopRisk > 1000);
  assert.equal(r.fitsKnownBudget, false);
  assert.equal(oneLotBudget({ triggerPrice: 25, stopPct: 4, side: "short" }, config).borrowCostUnknown, true);
});
test("performance cannot mix the original and revised rules", () => {
  const base = { version: V2_VERSION, finalized: true, status: "final", books: { atr: { netPnl: 10, closedCount: 1, unresolvedCount: 0 }, baseline: { netPnl: 10, closedCount: 1, unresolvedCount: 0 } } };
  const records = [{ ...base, marketDate: "2026-11-27" }, { ...base, marketDate: "2026-12-01", selectionRevision: rules.revision }];
  assert.throws(() => summarizeV2(records, 300000), /rule revisions/);
  const summary = summarizeV2(records, 300000, new Date(), rules.revision);
  assert.equal(summary.completeDays, 1);
  assert.equal(summary.excludedRevisionDays, 1);
  assert.equal(summary.books.atr.netPnl, 10);
  const incomplete = summarizeV2([{ ...base, marketDate: "2026-11-30", status: "incomplete" }], 300000);
  assert.equal(incomplete.books.atr.netPnl, null);
  assert.equal(incomplete.incompleteDays, 1);
});
test("quote snapshots use exchange timestamps, market and last price, never stale/future/previous-close substitutes", () => {
  const now = new Date("2026-11-30T10:00:00+08:00");
  const q = { c: "1111", ex: "tse", d: "20261130", t: "09:59:30", z: "20" };
  const r = quoteSnapshot([q, { ...q, c: "2222", ex: "otc" }, { ...q, c: "3333", t: "09:00:00" }, { ...q, c: "4444", t: "10:01:00" }, { ...q, c: "5555", z: "-", y: "20" }, { ...q, c: "6666", d: "20261127" }], now);
  assert.deepEqual(r.prices, { "1111": 20, "2222": 20 });
  assert.ok(r.quotes["2222|上櫃"]);
  assert.equal(r.quotes["3333|上市"].fresh, false);
  assert.equal(r.quotes["4444|上市"], undefined);
  assert.ok(quoteSnapshot([], now).warnings.length);
  assert.deepEqual(freshPrices(r, now), r.prices);
  assert.deepEqual(freshPrices(r, new Date(now.getTime() + 120000)), {});
  assert.deepEqual(freshPrices({ ...r, quotes: undefined }, now), {});
});

test("live quotes select the current V2 list and exchange, never the stale legacy ranking", async () => {
  const dir = await mkdtemp(`${tmpdir()}/rebound-quotes-`), root = pathToFileURL(dir + "/");
  try {
    await mkdir(new URL("data/shared/strategy-v2-reports/", root), { recursive: true });
    const save = (name, data) => writeFile(new URL(`data/shared/${name}.json`, root), JSON.stringify(data));
    const seal = (r) => ({ ...r, reportId: createHash("sha256").update(JSON.stringify(r)).digest("hex") });
    const now = new Date("2026-11-30T10:00:00+08:00");
    const base = { version: V2_VERSION, tradeDate: "2026-11-30", dataDate: "2026-11-27", generatedAt: "2026-11-30T01:00:00Z", preview: false, status: "research-only", longCandidates: [{ code: "1111", market: "上市" }], shortCandidates: [{ code: "2222", market: "上櫃" }] };
    await save("strategy-v2-research-latest", seal(base));
    await save("bullish-latest", { candidates: [{ code: "9999", market: "上市" }] });
    const calls = [], request = async (url) => { calls.push(new URL(url).searchParams.get("ex_ch")); return { msgArray: [] }; };
    const research = await fetchLivePrices({ root, now, request });
    assert.deepEqual(research.trackedChannels, ["tse_1111.tw", "otc_2222.tw"]);
    assert.equal(calls[0], "tse_1111.tw|otc_2222.tw");
    await save("strategy-v2-reports/2026-11-30", seal({ ...base, config, status: "ready", cutoff: "2026-11-30T07:00:00+08:00", generatedAt: "2026-11-29T22:00:00Z", longCandidates: [{ code: "3333", market: "上市" }], shortCandidates: [] }));
    const formal = await fetchLivePrices({ root, now, request });
    assert.deepEqual(formal.trackedChannels, ["tse_3333.tw"]);
  } finally { await rm(dir, { recursive: true, force: true }); }
});
