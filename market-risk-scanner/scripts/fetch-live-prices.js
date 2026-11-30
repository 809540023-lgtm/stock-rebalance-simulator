import { pathToFileURL } from "node:url";
import { readJson, atomicJson } from "../../scripts/run-strategy-v2.js";
import { reportUsable } from "../../scripts/strategy-v2-simulation.js";
import { usableResearch } from "../../scripts/trading-desk.js";
import { activeV2, taipeiDate } from "./strategy-v2.js";

const ROOT = new URL("../../", import.meta.url);
async function requestJson(url) {
  const response = await fetch(url, { headers: { Referer: "https://mis.twse.com.tw/" }, signal: AbortSignal.timeout(20000) });
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  return response.json();
}
export function quoteSnapshot(rows, now = new Date()) {
  const marketDate = taipeiDate(now), prices = {}, quotes = {};
  for (const row of rows) {
    if (!["tse", "otc"].includes(row.ex) || !/^\d{4,6}$/.test(String(row.c))) continue;
    const price = Number(row.z), time = String(row.t || "");
    if (!Number.isFinite(price) || price <= 0 || !/^\d{2}:\d{2}:\d{2}$/.test(time) || row.d !== marketDate.replaceAll("-", "") || time < "09:00:00" || time > "13:30:00") continue;
    const observedAt = `${marketDate}T${time}+08:00`, age = (now.getTime() - Date.parse(observedAt)) / 1000;
    if (!Number.isFinite(age) || age < 0) continue;
    const market = row.ex === "otc" ? "上櫃" : "上市";
    quotes[`${row.c}|${market}`] = { code: row.c, market, price, marketDate, observedAt, fresh: age <= 90, source: "TWSE MIS" };
    if (age <= 90) prices[row.c] = price;
  }
  return { fetchedAt: now.toISOString(), marketDate, prices, quotes, warnings: Object.keys(prices).length ? [] : ["沒有 90 秒內的當日成交報價；不以昨日收盤冒充即時價。"] };
}
export async function fetchLivePrices({ root = ROOT, now, request = requestJson } = {}) {
  const path = (name) => new URL(`data/shared/${name}.json`, root);
  let candidates = [], reportId = null;
  const startedAt = now || new Date(), date = taipeiDate(startedAt);
  if (activeV2(startedAt)) {
    const frozen = await readJson(path(`strategy-v2-reports/${date}`)) || await readJson(path("strategy-v2-latest"));
    const research = await readJson(path("strategy-v2-research-latest"));
    const report = reportUsable(frozen, date) ? frozen : usableResearch(research, date, startedAt) ? research : null;
    if (report) { candidates = [...report.longCandidates, ...report.shortCandidates]; reportId = report.reportId; }
  } else {
    const bullish = await readJson(path("bullish-latest"), { candidates: [] }), bearish = await readJson(path("bearish-latest"), { candidates: [] });
    candidates = [...bullish.candidates.slice(0, 10), ...bearish.candidates.slice(0, 10)];
  }
  const channels = [...new Set(candidates.filter((r) => /^\d{4,6}$/.test(String(r.code)) && ["上市", "上櫃"].includes(r.market)).map((r) => `${r.market === "上櫃" ? "otc" : "tse"}_${r.code}.tw`))];
  const rows = [];
  for (let i = 0; i < channels.length; i += 30) {
    const url = "https://mis.twse.com.tw/stock/api/getStockInfo.jsp?" + new URLSearchParams({ ex_ch: channels.slice(i, i + 30).join("|"), json: "1", delay: "0" });
    rows.push(...((await request(url)).msgArray || []));
  }
  return { ...quoteSnapshot(rows, now || new Date()), reportId, trackedChannels: channels };
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const output = await fetchLivePrices();
  await atomicJson(new URL("data/shared/live-prices.json", ROOT), output);
  console.log(`Saved ${Object.keys(output.prices).length} fresh quotes for ${output.trackedChannels.length} current candidates. ${output.warnings.join(" ")}`);
}
