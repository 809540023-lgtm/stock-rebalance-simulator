import { readFile, writeFile, mkdir, rename } from "node:fs/promises";
import { pathToFileURL } from "node:url";
import { createHash } from "node:crypto";
import { buildV2Report, calendarSessions, parseOfficialCalendar, previousSession, taipeiDate, taipeiTime, V2_VERSION, V2_EFFECTIVE_DATE } from "../market-risk-scanner/scripts/strategy-v2.js";
import { rocDateToIso } from "../market-risk-scanner/scripts/persist-ohlcv-history.js";
import { refreshV2History } from "./strategy-v2-data.js";
import { fetchOfficialJson } from "./official-json.js";

const ROOT = new URL("../", import.meta.url);
export async function readJson(path, fallback = null) {
  try { return JSON.parse(await readFile(path, "utf8")); }
  catch (e) { if (e.code === "ENOENT") return fallback; throw e; }
}
export async function atomicJson(path, value) {
  await mkdir(new URL(".", path), { recursive: true });
  const temp = new URL(`${path.href}.${process.pid}.tmp`);
  await writeFile(temp, JSON.stringify(value, null, 2) + "\n");
  await rename(temp, path);
}
export async function freezeReport(path, report) {
  if (report.status !== "ready" || report.preview || !(Date.parse(report.generatedAt) < Date.parse(report.cutoff))) throw new Error("Only an on-time formal report can be frozen");
  await mkdir(new URL(".", path), { recursive: true });
  try { await writeFile(path, JSON.stringify(report, null, 2) + "\n", { flag: "wx" }); return report; }
  catch (e) { if (e.code !== "EEXIST") throw e; return readJson(path); }
}
export function unavailableReport(config, tradeDate, now, status, detail) {
  return { version: V2_VERSION, effectiveDate: V2_EFFECTIVE_DATE, tradeDate, dataDate: null, generatedAt: now.toISOString(), cutoff: `${tradeDate}T${config.cutoff}+08:00`, modelStatus: "strategy-v2", status, config, warnings: [detail], longCandidates: [], shortCandidates: [], contrarianWatchlist: [], executionMode: "research-only" };
}
export function preparationTradeDate(calendar, now) {
  const date = taipeiDate(now);
  const sessions = calendarSessions(calendar, Number(date.slice(0, 4)));
  const next = sessions.find((d) => taipeiTime(now) >= "14:00:00" ? d > date : d >= date) || calendarSessions(calendar, Number(date.slice(0, 4)) + 1)[0];
  if (!next) throw new Error("Next trading session is outside the available official calendar");
  return next;
}
export function pipelineSuccessful(health) {
  return health?.status === "ready" || health?.status === "market-closed" || (health?.mode === "research" && health?.status === "research-only");
}

export async function runV2(options = {}, dependencies = {}) {
  const { preview = false, refresh = true, forceRefresh = false, publish = false, research = false, nextSession = false } = options;
  const { root = ROOT, clock = () => new Date(), fetcher = fetchOfficialJson, refreshHistory = refreshV2History } = dependencies;
  const startedAt = options.now || clock();
  const now = () => new Date(Math.max(startedAt.getTime(), clock().getTime()));
  let tradeDate = options.tradeDate || taipeiDate(startedAt);
  const path = (name) => new URL(`data/shared/${name}.json`, root);
  const config = await readJson(path("strategy-v2-config"));
  const mode = research ? "research" : nextSession ? "prepare-next" : publish ? "publish" : preview ? "preview" : "prepare";
  let report, supplemental;
  const finish = async () => {
    const pointer = preview ? "preview" : research ? "research-latest" : tradeDate > taipeiDate(now()) ? "next" : "latest";
    let retained = null;
    if (research && report.status !== "research-only") {
      const prior = await readJson(path("strategy-v2-research-latest"));
      if (prior?.version === V2_VERSION && prior.tradeDate === tradeDate && prior.status === "research-only" && !prior.preview && prior.dataDate < tradeDate && Date.parse(prior.generatedAt) <= now().getTime()) {
        const { reportId, ...content } = prior;
        if (reportId === createHash("sha256").update(JSON.stringify(content)).digest("hex")) retained = prior;
      }
    }
    if (!retained) await atomicJson(path(`strategy-v2-${pointer}`), report);
    if (research && report.status === "research-only") supplemental = report;
    if (supplemental) {
      await atomicJson(path("strategy-v2-research-latest"), supplemental);
      const archive = path(`strategy-v2-research/${tradeDate}/${supplemental.reportId}`);
      await mkdir(new URL(".", archive), { recursive: true });
      try { await writeFile(archive, JSON.stringify(supplemental, null, 2) + "\n", { flag: "wx" }); }
      catch (e) { if (e.code !== "EEXIST") throw e; }
    }
    if (!preview) await atomicJson(path("strategy-v2-health"), {
      version: V2_VERSION, checkedAt: now().toISOString(), startedAt: startedAt.toISOString(), mode, tradeDate,
      dataDate: supplemental?.dataDate || report.dataDate, status: report.status,
      formalReady: report.status === "ready", researchReady: Boolean(supplemental),
      retainedResearchAt: retained?.generatedAt || null,
      message: (report.status === "ready" ? "盤前名單已固定；通知排程仍可能延遲。" : report.status === "research-only" ? "研究補算完成；不是盤前名單，不納入成交績效。" : (report.warnings || []).join("；")) + (retained ? "；保留當日上次成功研究，並非本次更新成功。" : ""),
      runId: process.env.GITHUB_RUN_ID || null
    });
    return report;
  };
  try {
    let calendar;
    const calendarYear = async (year) => parseOfficialCalendar(await fetcher(`https://www.twse.com.tw/rwd/zh/holidaySchedule/holidaySchedule?date=${year}0101&response=json`), year);
    if (nextSession) {
      const year = Number(tradeDate.slice(0, 4));
      calendar = await calendarYear(year);
      const dates = calendarSessions(calendar, year);
      if (!dates.some((d) => taipeiTime(startedAt) >= "14:00:00" ? d > tradeDate : d >= tradeDate)) calendar.push(...await calendarYear(year + 1));
      tradeDate = preparationTradeDate(calendar, startedAt);
    }
    if (tradeDate < config.effectiveDate) throw new Error("V2 is not effective before 2026-11-12");
    const archivePath = path(`strategy-v2-reports/${tradeDate}`);
    const frozen = !preview && !research && await readJson(archivePath);
    if (frozen) {
      const { reportId, ...content } = frozen;
      if (frozen.version !== V2_VERSION || frozen.tradeDate !== tradeDate || frozen.status !== "ready" || frozen.preview || !(frozen.dataDate < tradeDate) || !(Date.parse(frozen.generatedAt) < Date.parse(frozen.cutoff)) || reportId !== createHash("sha256").update(JSON.stringify(content)).digest("hex")) throw new Error("Frozen report integrity check failed");
      report = frozen;
      return finish();
    }
    const year = Number(tradeDate.slice(0, 4));
    calendar ||= await calendarYear(year);
    const sessions = calendarSessions(calendar, Number(tradeDate.slice(0, 4)));
    if (!sessions.includes(tradeDate)) {
      report = unavailableReport(config, tradeDate, now(), "market-closed", "依證交所年曆休市；不產生模擬交易。");
      return finish();
    }
    if (!sessions.some((d) => d < tradeDate)) calendar.push(...await calendarYear(year - 1));
    const asOfDate = previousSession(calendar, tradeDate);
    if (!asOfDate) throw new Error("Previous trading session unavailable");
    let ohlcv = await readJson(path("ohlcv-history"), { stocks: {}, index: [], names: {} });
    if (refresh) {
      ohlcv = await refreshHistory(ohlcv, asOfDate, config, undefined, undefined, { force: forceRefresh });
      const previous = await readJson(path("ohlcv-history"));
      if (!previous?.meta?.asOfDate || previous.meta.asOfDate <= asOfDate) await atomicJson(path("ohlcv-history"), ohlcv);
    }
    const verification = process.env.STRATEGY_VERIFICATION_FILE ? await readJson(pathToFileURL(process.env.STRATEGY_VERIFICATION_FILE), {}) : {};
    const providerWarnings = [];
    if (ohlcv.meta?.cacheValidatedAt) providerWarnings.push(`使用已驗證的 ${asOfDate} 完整收盤快取；保留原抓取時間，未將快取冒充本次新行情。`);
    try {
      const punish = await fetcher("https://openapi.twse.com.tw/v1/announcement/punish");
      if (!Array.isArray(punish)) throw new Error("Invalid disposition response");
      for (const row of punish) {
        const dates = String(row.DispositionPeriod || "").match(/\d{3}\/\d{2}\/\d{2}/g);
        if (!dates || (rocDateToIso(dates[0]) <= tradeDate && rocDateToIso(dates.at(-1)) >= tradeDate)) {
          const key = `${row.Code}|上市`;
          verification[key] = { ...verification[key], disposition: true };
        }
      }
    } catch (e) {
      providerWarnings.push(`處置名單未取得：${e.message}`);
      for (const key of Object.keys(verification)) verification[key] = { ...verification[key], disposition: null };
    }
    const build = (researchOnly) => {
      const r = buildV2Report({ ohlcv, calendar, config, tradeDate, verification, preview, researchOnly, now: now() });
      r.warnings.push(...providerWarnings);
      const { reportId: ignored, ...content } = r;
      return { ...content, reportId: createHash("sha256").update(JSON.stringify(content)).digest("hex") };
    };
    report = build(research);
    if (!preview && report.status === "ready") report = await freezeReport(archivePath, report);
    if (!preview && !research && report.status === "missed-cutoff") {
      const recovery = build(true);
      if (recovery.status === "research-only") supplemental = recovery;
      else report.warnings.push(...recovery.warnings);
    }
  } catch (e) {
    report = unavailableReport(config, tradeDate, now(), "data-blocked", `資料驗證失敗：${e.message}；不回退舊策略。`);
  }
  return finish();
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const args = process.argv.slice(2);
  if (args.includes("--assert-status")) {
    const health = await readJson(new URL("data/shared/strategy-v2-health.json", ROOT));
    if (!pipelineSuccessful(health)) { console.error(`V2 pipeline degraded: ${health?.status || "missing health"}`); process.exitCode = 1; }
  } else {
    const date = args.find((a) => a.startsWith("--trade-date="))?.split("=")[1];
    const r = await runV2({ ...(date ? { tradeDate: date } : {}), preview: args.includes("--preview"), refresh: !args.includes("--no-refresh"), forceRefresh: args.includes("--force-refresh"), publish: args.includes("--publish"), research: args.includes("--research"), nextSession: args.includes("--prepare-next") });
    console.log(JSON.stringify({ version: r.version, tradeDate: r.tradeDate, dataDate: r.dataDate, status: r.status, long: r.longCandidates.length, short: r.shortCandidates.length, excluded: r.rejected?.length, warnings: r.warnings }));
  }
}
