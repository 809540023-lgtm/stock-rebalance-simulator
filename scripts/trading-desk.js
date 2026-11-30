import { readdir, stat } from "node:fs/promises";
import { pathToFileURL } from "node:url";
import { createHash } from "node:crypto";
import { readJson, atomicJson } from "./run-strategy-v2.js";
import { reportUsable } from "./strategy-v2-simulation.js";
import { V2_VERSION, taipeiDate } from "../market-risk-scanner/scripts/strategy-v2.js";
import { oneLotBudget } from "../market-risk-scanner/risk-budget.js";

const ROOT = new URL("../", import.meta.url);
export const SHORT_RULE_SOURCE = "https://law.fsc.gov.tw/LawContent.aspx?id=GL004361";
const shortUrl = (date) => `https://www.twse.com.tw/exchangeReport/TWT92U?date=${date.replaceAll("-", "")}&response=json`;
const dayUrl = (date) => `https://www.twse.com.tw/exchangeReport/TWTB4U?date=${date.replaceAll("-", "")}&selectType=All&response=json`;
const percent = (a, b) => b > 0 ? (a / b - 1) * 100 : null;

export function marketContext(index = []) {
  const rows = [...index].filter((b) => Number.isFinite(b.close) && b.close > 0).sort((a, b) => a.date.localeCompare(b.date));
  const last = rows.at(-1);
  if (!last || rows.length < 61) return { status: "insufficient", date: last?.date || null };
  const dayPct = percent(last.close, rows.at(-2).close), fivePct = percent(last.close, rows.at(-6).close), twentyPct = percent(last.close, rows.at(-21).close);
  const drawdown60Pct = percent(last.close, Math.max(...rows.slice(-60).map((b) => b.close)));
  const state = twentyPct < 0 && fivePct > 0 ? "bear-rebound" : twentyPct < 0 && fivePct < 0 ? "falling" : "mixed";
  const labels = { "bear-rebound": "中期走弱、短線反彈", falling: "中短期走弱", mixed: "多空條件分歧" };
  return { status: "ready", date: last.date, close: last.close, dayPct, fivePct, twentyPct, drawdown60Pct, state, label: labels[state], note: state === "bear-rebound" ? "跌深不等於可以追空；反彈與軋空風險仍在。" : "研究分數不是勝率；沒有觸發與交易資格時維持觀察。", recentCloses: rows.slice(-20).map(({ date, close }) => ({ date, close })) };
}

export function parseShortRestrictions(payload, date) {
  if (payload?.stat !== "OK" || payload.date !== date.replaceAll("-", "")) throw new Error("融借券限制資料日期不符");
  const names = ["證券代號", "暫停融券賣出", "暫停借券賣出"];
  const lastField = payload.fields?.findIndex((x) => x.includes("本日禁止平盤下"));
  if (!payload.data?.length || names.some((n) => !payload.fields?.includes(n)) || !(lastField >= 0)) throw new Error("融借券限制欄位不符");
  const flag = (x) => { if (typeof x !== "string") throw new Error("缺漏限制註記"); const value = x.trim(); if (!["", "*", "＊"].includes(value)) throw new Error("未知限制註記"); return value !== ""; };
  return Object.fromEntries(payload.data.map((r) => [String(r[payload.fields.indexOf(names[0])]), { marginSuspended: flag(r[payload.fields.indexOf(names[1])]), lendingSuspended: flag(r[payload.fields.indexOf(names[2])]), belowCloseBanned: flag(r[lastField]) }]));
}
export function parseDayTrade(payload, date) {
  if (payload?.stat !== "OK" || payload.date !== date.replaceAll("-", "")) throw new Error("當沖標的資料日期不符");
  const table = payload.tables?.find((t) => t.fields?.includes("證券代號"));
  const flagIndex = table?.fields?.findIndex((x) => x.replaceAll(/\s/g, "").includes("暫停現股賣出後現款買進當沖註記"));
  if (!table?.data?.length || !(flagIndex >= 0)) throw new Error("當沖標的欄位不符");
  return Object.fromEntries(table.data.map((r) => {
    if (typeof r[flagIndex] !== "string") throw new Error("缺漏當沖限制註記");
    return [String(r[table.fields.indexOf("證券代號")]), { listed: true, sellFirstSuspended: r[flagIndex].trim() !== "" }];
  }));
}

export function usableResearch(report, date, now) {
  if (report?.version !== V2_VERSION || report.tradeDate !== date || report.preview || report.status !== "research-only" || !(report.dataDate < date) || !(Date.parse(report.generatedAt) <= now.getTime())) return false;
  const { reportId, ...data } = report;
  return reportId === createHash("sha256").update(JSON.stringify(data)).digest("hex");
}
export function inspectCandidate(row, { report, restrictions, dayTrade, tradeDate }) {
  const known = row.market === "上市" && restrictions?.date === tradeDate;
  const short = known ? restrictions.byCode[row.code] : null;
  const dayKnown = row.market === "上市" && dayTrade?.date === tradeDate;
  const day = dayKnown ? dayTrade.byCode[row.code] : null;
  const blockers = [];
  if (report.status !== "ready") blockers.push("研究補算，不能作為盤前模擬成交依據");
  if (!row.executionEligible) blockers.push("券商資格、券源或還原價格尚未完整驗證");
  if (!dayKnown) blockers.push("當日現股當沖標的未取得");
  else if (!day) blockers.push("不在官方當沖標的清單");
  if (row.side === "short") {
    if (!short) blockers.push("當日融借券限制未確認");
    if (short?.marginSuspended) blockers.push("官方註記暫停融券賣出");
    if (short?.lendingSuspended) blockers.push("官方註記暫停借券賣出");
    if (short?.belowCloseBanned) blockers.push(`融借券不得低於前收 ${row.close} 元；券商須再確認有效參考價`);
    if (day?.sellFirstSuspended) blockers.push("官方註記暫停現股先賣後買當沖");
  }
  const priceConflict = row.side === "short" && short?.belowCloseBanned && row.triggerPrice < row.close;
  if (priceConflict) blockers.push("原跌破觸發價低於融借券價格下限，不適用該委託方式");
  const restricted = Boolean(row.side === "short" && (short?.marginSuspended || short?.lendingSuspended || day?.sellFirstSuspended) || dayKnown && !day);
  return { ...row, executionEligible: false, orderEnabled: false, publicChecks: { date: tradeDate, short: short || null, dayTrade: dayKnown ? day || { listed: false } : null }, stage: priceConflict ? "price-conflict" : restricted ? "public-restriction" : "broker-review", blockers, caution: "公開資格不等於券商可用券源。現股先賣後買與融券／借券是不同委託方式。" };
}

function category(path) {
  if (/ohlcv|twse-latest|live-prices|paper-trade-latest/.test(path)) return "行情原始資料";
  if (/strategy-v2-research/.test(path)) return "研究補算";
  if (/strategy-v2-reports/.test(path)) return "正式盤前名單";
  if (/strategy-v2-simulation|strategy-v2-summary/.test(path)) return "新版模擬績效";
  if (/paper-trade-positions/.test(path)) return "原有模擬持倉";
  if (/evaluation|preopen|bullish|bearish|weekly/.test(path)) return "舊版研究與模擬";
  return "設定與作業狀態";
}
export async function inventory(root = ROOT) {
  const rows = [];
  for (const base of ["data", "market-risk-scanner/data"]) {
    const walk = async (relative) => {
      for (const item of await readdir(new URL(relative + "/", root), { withFileTypes: true })) {
        const path = `${relative}/${item.name}`;
        if (item.isDirectory()) await walk(path);
        else if (item.name.endsWith(".json") && item.name !== "trading-desk.json") {
          const data = await readJson(new URL(path, root));
          rows.push({ path, category: category(path), bytes: (await stat(new URL(path, root))).size, dataDate: data.dataDate || data.marketDate || data.meta?.asOfDate || data.range?.end || null, updatedAt: data.generatedAt || data.fetchedAt || data.meta?.updatedAt || null });
        }
      }
    };
    await walk(base);
  }
  return rows.sort((a, b) => a.path.localeCompare(b.path));
}

async function requestOfficial(url) {
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const r = await fetch(url, { signal: AbortSignal.timeout(20000) });
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      return await r.json();
    } catch (e) { if (attempt === 1) throw e; }
  }
}
export async function buildDesk({ root = ROOT, now = new Date(), request = requestOfficial } = {}) {
  const date = taipeiDate(now), path = (name) => new URL(`data/shared/${name}.json`, root);
  const frozen = await readJson(path(`strategy-v2-reports/${date}`)) || await readJson(path("strategy-v2-latest"));
  const research = await readJson(path("strategy-v2-research-latest"));
  const report = reportUsable(frozen, date) ? frozen : usableResearch(research, date, now) ? research : null;
  const history = await readJson(path("ohlcv-history"), {}), summary = await readJson(path("strategy-v2-summary"), {});
  const legacy = await readJson(new URL("data/preopen-simulation-history.json", root), { simulations: [] });
  const warnings = [], sources = [], checks = {};
  for (const [key, url, parser] of [["restrictions", shortUrl(date), parseShortRestrictions], ["dayTrade", dayUrl(date), parseDayTrade]]) {
    try { checks[key] = { date, byCode: parser(await request(url), date) }; sources.push({ type: key, url, date, status: "verified" }); }
    catch (e) { warnings.push(`${key}: ${e.message}`); sources.push({ type: key, url, date, status: "unavailable" }); }
  }
  const candidates = [...(report?.longCandidates || []), ...(report?.shortCandidates || [])].map((row) => inspectCandidate(row, { report, ...checks, tradeDate: date }));
  for (const row of candidates) {
    row.budget = oneLotBudget(row, report.config);
    if (!row.budget.fitsKnownBudget) row.blockers.push("原模型預算不足一張；不得自動提高風險或改用不適用當沖的零股");
  }
  const result = {
    version: "trading-desk-v1", generatedAt: now.toISOString(), tradeDate: date, dataDate: report?.dataDate || null,
    reportId: report?.reportId || null, reportKind: report?.status || "unavailable", brokerConnected: false,
    selectionRevision: report?.selectionRevision || "v2-original", selectionEffectiveDate: report?.selectionEffectiveDate || null, config: report?.config || null,
    market: marketContext((history.index || []).filter((b) => b.date <= (report?.dataDate || date))), candidates, sources, ruleSource: SHORT_RULE_SOURCE,
    funnel: { universe: report?.dataHealth?.universe || 0, excluded: report?.rejected?.length || 0, long: report?.longCandidates.length || 0, short: report?.shortCandidates.length || 0, knownBudgetFits: candidates.filter((r) => r.budget.fitsKnownBudget).length, brokerConfirmed: 0, orderEnabled: 0, exclusionReasons: Object.entries((report?.rejected || []).reduce((a, r) => { a[r.reason] = (a[r.reason] || 0) + 1; return a; }, {})).map(([reason, count]) => ({ reason, count })) },
    evidence: { legacyDays: legacy.simulations.length, legacyNet: Math.round(legacy.simulations.reduce((sum, r) => sum + (Number.isFinite(r.netPnl) ? r.netPnl : 0), 0) * 100) / 100, completeV2Days: summary.completeDays || 0, incompleteV2Days: summary.incompleteDays || 0, modelPromotionAllowed: false, note: "舊版模擬含成交時序偏差，不能作為實際投報率；補算不納入盤前績效。" },
    inventory: await inventory(root), warnings
  };
  await atomicJson(path("trading-desk"), result);
  return result;
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const r = await buildDesk();
  console.log(JSON.stringify({ tradeDate: r.tradeDate, reportKind: r.reportKind, candidates: r.candidates.length, files: r.inventory.length, warnings: r.warnings }));
}
