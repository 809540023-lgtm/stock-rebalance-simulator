import { createHash } from "node:crypto";
import { V2_VERSION, taipeiDate, taipeiTime } from "../market-risk-scanner/scripts/strategy-v2.js";
import { reportUsable } from "./strategy-v2-simulation.js";

// Stable per-day keys also protect retries after a successful push but failed
// git commit. LINE's retry deduplication lasts 24 hours; only send today's data.
export function lineRetryKey(date, phase) {
  const h = createHash("sha256").update(`${V2_VERSION}:${date}:${phase}`).digest("hex");
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-4${h.slice(13, 16)}-8${h.slice(17, 20)}-${h.slice(20, 32)}`;
}

export function v2PreopenMessage(report, { now = new Date(), phase = "preopen" } = {}) {
  const today = taipeiDate(now);
  const future = phase === "prepare-next" && report?.tradeDate > today;
  const currentDate = report?.tradeDate === today;
  const generated = Number.isFinite(Date.parse(report?.generatedAt)) && Date.parse(report.generatedAt) <= now.getTime();
  const formal = generated && (currentDate || future) && reportUsable(report, report.tradeDate);
  const research = generated && currentDate && report?.version === V2_VERSION && !report.preview && report.status === "research-only" && report.dataDate < today;
  const rows = formal || research ? [...report.longCandidates, ...report.shortCandidates] : [];
  const time = (value) => value ? new Date(value).toLocaleString("zh-TW", { timeZone: "Asia/Taipei" }) : "未產生";
  const status = research ? "研究補算，非盤前名單；不納入成交績效" : formal ? future ? "下一交易日名單已預先固定" : taipeiTime(now) >= "09:00:00" ? "盤前名單已固定，通知延遲；僅供研究" : "盤前名單已固定" : "當日盤前名單未就緒，僅狀態通知";
  return [
    `台股新版策略｜${formal || research ? report.tradeDate : today}`,
    status,
    `選股版本：${report?.selectionRevision || "v2-original"}${report?.revisionPreview ? "（提前研究預覽）" : ""}`,
    `行情資料日：${report?.dataDate || "未確認"}`,
    `名單產生：${time(report?.generatedAt)}（台北）`,
    `本次通知：${time(now)}（台北）`,
    ...(formal || research ? [`候選：多 ${report.longCandidates.length}／空 ${report.shortCandidates.length}`] : []),
    ...rows.map((r) => `${r.side === "long" ? "多" : "空"} ${r.code} ${r.name}｜條件分 ${r.score}｜觸發參考 ${r.triggerPrice}｜${research ? "補算觀察，不模擬成交" : r.executionEligible ? "待觸發，僅模擬" : "資格未確認，只觀察"}`),
    ...(report?.warnings || []).slice(0, 3),
    "最多5多/10空，不湊數。未接券商，不代表實際可成交；研究訊號不是下單指令。"
  ].join("\n");
}

export function v2DailyMessage(snapshot) {
  const states = { final: "當日觀測結束", incomplete: "資料不完整，待核對", blocked: "盤前資料未通過，不模擬" };
  const positions = (snapshot.positions || []).filter((p) => p.book === "atr");
  const b = snapshot.books?.atr;
  return [
    `新版策略每日觀測｜${snapshot.marketDate}`,
    states[snapshot.status] || snapshot.status,
    `選股版本：${snapshot.selectionRevision || "v2-original"}`,
    `已平倉 ${b?.closedCount || 0} 筆｜待核對 ${b?.unresolvedCount || 0} 筆｜只觀察 ${positions.filter((p) => p.status === "watch").length} 檔`,
    b?.closedCount > 0 && Number.isFinite(b.netPnl) ? `費稅後模擬淨損益 ${b.netPnl.toFixed(2)} 元` : "尚無完整成交績效，不列虛擬獲利。",
    ...positions.map((p) => `${p.side === "long" ? "多" : "空"} ${p.code} ${p.name}｜${p.status === "closed" ? `模擬已平倉，淨損益 ${p.netPnl.toFixed(2)} 元` : p.note || "未成交"}`),
    "觀測價模擬，非券商成交；未確認交易資格或券源不模擬進場。"
  ].join("\n");
}

export async function notifyV2Daily({ snapshot, sent = {}, send, now = new Date() }) {
  if (!snapshot.finalized || snapshot.marketDate !== taipeiDate(now) || snapshot.status === "market-closed" || sent[snapshot.marketDate]) return sent;
  if (!await send(v2DailyMessage(snapshot), lineRetryKey(snapshot.marketDate, "daily"))) return sent;
  return { ...sent, [snapshot.marketDate]: { acceptedAt: now.toISOString(), reportId: snapshot.reportId || null } };
}
