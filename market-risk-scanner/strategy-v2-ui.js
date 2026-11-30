import { loadDesk, deskMarkup, bindDesk } from "./trading-desk-ui.js";
const escape = (x) => String(x ?? "").replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll('"', "&quot;");
const money = (x) => typeof x === "number" && Number.isFinite(x) ? x.toLocaleString("zh-TW", { maximumFractionDigits: 2 }) : "尚無完整成交";
export const currentV2Report = (report, date) => report?.version === "strategy-v2-20261112" && report.tradeDate === date && !report.preview && report.status === "ready" && Date.parse(report.generatedAt) < Date.parse(report.cutoff);
export const currentV2Research = (report, date, now = new Date()) => report?.version === "strategy-v2-20261112" && report.tradeDate === date && !report.preview && report.status === "research-only" && report.dataDate < date && Date.parse(report.generatedAt) <= now.getTime();
const localTime = (value) => value ? new Date(value).toLocaleString("zh-TW", { timeZone: "Asia/Taipei" }) : "未產生";
async function json(path) {
  const response = await fetch("../data/shared/" + path, { cache: "no-cache" });
  if (response.status === 404) return null;
  if (!response.ok) throw new Error("HTTP " + response.status);
  return response.json();
}
export async function loadCurrentV2Report(date) {
  return await json(`strategy-v2-reports/${date}.json`) || await json("strategy-v2-latest.json");
}
export async function initializeV2() {
  const date = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Taipei" }).format(new Date());
  const active = date >= "2026-11-12";
  const root = document.getElementById("strategyV2");
  if (!root) return { active, report: null };
  try {
    const report = active ? await loadCurrentV2Report(date) : await json("strategy-v2-preview.json");
    const research = active ? await json("strategy-v2-research-latest.json") : null;
    const health = active ? await json("strategy-v2-health.json") : null;
    const next = active ? await json("strategy-v2-next.json") : null;
    const summary = await json("strategy-v2-summary.json");
    const simulation = await json("strategy-v2-simulation-latest.json");
    const statuses = { ready: "研究名單已固定", "data-blocked": "資料未齊，停止選股", "missed-cutoff": "錯過盤前截止，停止選股", "market-closed": "休市", "not-effective": "尚未生效", "previous-close-not-final": "前日行情尚未完成" };
    const stale = active && report?.tradeDate !== date;
    const valid = active ? currentV2Report(report, date) : report?.status === "ready";
    const recovery = !valid && currentV2Research(research, date);
    const visible = valid ? report : recovery ? research : null;
    const metadata = visible || report;
    const desk = active && visible ? await loadDesk(visible, date) : null;
    const futureReady = next?.tradeDate > date && currentV2Report(next, next.tradeDate);
    root.dataset.state = active && !valid ? recovery ? "warning" : "error" : "ready";
    const title = metadata?.selectionRevision?.startsWith("rebound-confirmation") ? "反彈確認策略 V2.1" : active ? "新版策略 V2" : "新版策略 V2 · 11/12 生效預覽";
    const cards = (rows) => rows.map((r) => '<article class="v2-stock"><strong>' + escape(r.code + " " + r.name) + '</strong><span>條件分 ' + escape(r.score) + '</span><p>觸發參考 ' + escape(r.triggerPrice) + ' 元</p><p>' + escape(r.reasons.join("、")) + '</p><small>' + (recovery ? "研究補算，不模擬成交" : r.executionEligible ? "資格已提供，待觸發模擬" : "資格未確認，只觀察") + '</small></article>').join("") || '<p>' + (visible ? "沒有合格候選" : "名單未就緒") + '</p>';
    const atr = summary?.books?.atr, baseline = summary?.books?.baseline;
    const simCurrent = simulation?.marketDate === date;
    const observed = simCurrent ? simulation.positions || [] : [];
    const stateNames = { watch: "觀察", open: "模擬持有", closed: "模擬已平倉", unresolved: "待核對", unfilled: "未成交" };
    root.innerHTML = '<h2>' + title + '</h2><p class="v2-status" role="status">' + (recovery ? "研究補算已更新；今日盤前名單未就緒，不納入成交績效" : stale ? "尚無今日報告，不使用昨日名單" : report?.preview ? "預覽，尚未固定正式名單" : statuses[report?.status] || "等待盤前報告") + '</p>' +
      '<dl class="v2-meta"><div><dt>交易日</dt><dd>' + escape(metadata?.tradeDate || date) + '</dd></div><div><dt>行情資料日</dt><dd>' + escape(metadata?.dataDate || "未確認") + '</dd></div><div><dt>產生時間（台北）</dt><dd>' + escape(localTime(metadata?.generatedAt)) + '</dd></div><div><dt>盤前截止</dt><dd>07:00</dd></div></dl>' +
      (active ? '<p class="v2-health">最近作業：' + escape(localTime(health?.checkedAt)) + '｜' + escape(health?.message || "尚無健康檢查紀錄") + (health?.checkedAt && new Date().getTime() - Date.parse(health.checkedAt) > 86400000 ? '｜超過 24 小時未更新' : '') + '</p>' : '') +
      (futureReady ? '<p class="v2-next">下一交易日 ' + escape(next.tradeDate) + ' 已預先固定：多 ' + next.longCandidates.length + '／空 ' + next.shortCandidates.length + '。不取代今日名單。</p>' : '') +
      '<p>' + escape((metadata?.warnings || []).join("；")) + '</p><h3>做多反轉 · 最多 5 檔</h3><div class="v2-stocks">' + cards(visible?.longCandidates || []) + '</div>' +
      '<h3>放空延續 · 最多 10 檔</h3><div class="v2-stocks">' + cards(visible?.shortCandidates || []) + '</div>' +
      '<details><summary>跌深買進實驗觀察池（' + (visible?.contrarianWatchlist?.length || 0) + '）</summary><p>' + escape(visible ? (visible.contrarianWatchlist || []).map((r) => r.code + " " + r.name).join("、") : "尚無名單") + '</p></details>' +
      (active && visible ? deskMarkup(desk) : '') +
      '<h3>依選股版本分開統計</h3><p>績效版本：' + escape(summary?.selectionRevision || "v2-original") + '。' + (metadata?.selectionRevision && metadata.selectionRevision !== (summary?.selectionRevision || "v2-original") ? '上方新規則尚無完整績效，以下數字不代表新規則表現。' : '') + '其他版本保留日數：' + (summary?.excludedRevisionDays || 0) + '</p><div class="v2-table"><table><thead><tr><th>出場方式</th><th>完整成交筆數</th><th>累計淨損益（元）</th></tr></thead><tbody><tr><td>波動度停損停利</td><td>' + (atr?.closedCount || 0) + '</td><td>' + money(atr?.netPnl) + '</td></tr><tr><td>同訊號原 6% / 4% 出場</td><td>' + (baseline?.closedCount || 0) + '</td><td>' + money(baseline?.netPnl) + '</td></tr></tbody></table></div>' +
      '<p>完整日 ' + (summary?.completeDays || 0) + '；待核對日 ' + (summary?.incompleteDays || 0) + '。研究模擬，非券商成交。</p>' +
      '<h3>今日觀測狀態</h3><div class="v2-table"><table><thead><tr><th>股票 / 組別</th><th>狀態</th><th>模擬進場</th><th>模擬出場</th><th>淨損益</th></tr></thead><tbody>' +
      (observed.filter((p) => p.book === "atr").map((p) => '<tr><td>' + escape(p.code + " " + p.name + (p.side === "long" ? " / 多" : " / 空")) + '</td><td>' + escape(stateNames[p.status] || p.status) + '</td><td>' + escape(p.entryPrice ?? "未成交") + '</td><td>' + escape(p.exitPrice ?? "未成交") + '</td><td>' + (p.netPnl == null ? "未結算" : money(p.netPnl)) + '</td></tr>').join("") || '<tr><td colspan="5">尚無今日觀測紀錄</td></tr>') + '</tbody></table></div>';
    bindDesk(desk, root);
    return { active, report: valid && active && !report.preview ? report : null, research: recovery ? research : null };
  } catch (e) {
    root.dataset.state = "error";
    root.innerHTML = '<h2>新版策略 V2 · 11/12 起</h2><p role="alert">新版資料讀取失敗，不回退舊候選：' + escape(e.message) + '</p>';
    return { active, report: null };
  }
}
