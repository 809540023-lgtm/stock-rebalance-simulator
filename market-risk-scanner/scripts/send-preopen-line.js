// Sends the latest pre-open report as a LINE push message (plain text summary).
// Auth: prefer a long-lived LINE_CHANNEL_ACCESS_TOKEN, otherwise derive one
// from LINE_CHANNEL_ID + LINE_CHANNEL_SECRET at runtime (same as the other
// LINE scripts). Reads the recipient from LINE_USER_ID.
// Secrets are read from the environment only; never commit them.
import { activeV2, taipeiDate } from "./strategy-v2.js";
import { reportUsable } from "../../scripts/strategy-v2-simulation.js";
import { lineRetryKey, v2PreopenMessage } from "../../scripts/strategy-v2-line.js";
import { readJson } from "../../scripts/run-strategy-v2.js";

const SHARED_DIR = new URL("../../data/shared/", import.meta.url);
const REPORT_PATH = new URL(activeV2() ? "strategy-v2-latest.json" : "preopen-report.json", SHARED_DIR);

const MESSAGING_API = "https://api.line.me/v2/bot/message/push";
const userId = process.env.LINE_USER_ID?.trim();

if (!userId) {
  console.error("Missing recipient LINE_USER_ID environment variable.");
  process.exit(1);
}

async function getLineAccessToken() {
  const longLived = process.env.LINE_CHANNEL_ACCESS_TOKEN?.trim();
  if (longLived) return longLived;
  const channelId = process.env.LINE_CHANNEL_ID?.trim();
  const channelSecret = process.env.LINE_CHANNEL_SECRET?.trim();
  if (!channelId || !channelSecret) {
    throw new Error("缺少 LINE_CHANNEL_ACCESS_TOKEN，或 LINE_CHANNEL_ID 與 LINE_CHANNEL_SECRET。");
  }
  const response = await fetch("https://api.line.me/oauth2/v3/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    signal: AbortSignal.timeout(15000),
    body: new URLSearchParams({ grant_type: "client_credentials", client_id: channelId, client_secret: channelSecret })
  });
  if (!response.ok) throw new Error(`LINE token request failed: HTTP ${response.status}`);
  const payload = await response.json();
  if (!payload.access_token) throw new Error("LINE token endpoint 沒有回傳 access token。");
  return payload.access_token;
}

let report = await readJson(REPORT_PATH, {});
const phase = process.argv.includes("--prepare-next") ? "prepare-next" : process.argv.includes("--research") ? "research" : "preopen";
if (activeV2()) {
  const today = taipeiDate();
  const frozen = await readJson(new URL(`strategy-v2-reports/${today}.json`, SHARED_DIR));
  const supplemental = await readJson(new URL("strategy-v2-research-latest.json", SHARED_DIR));
  if (reportUsable(frozen, today)) report = frozen;
  if ((phase === "research" || !reportUsable(report, today)) && supplemental?.tradeDate === today && supplemental.status === "research-only") report = supplemental;
  if (phase === "prepare-next") {
    const next = await readJson(new URL("strategy-v2-next.json", SHARED_DIR));
    if (next?.tradeDate > today && reportUsable(next, next.tradeDate)) report = next;
  }
}

function rowLine(row) {
  const dir = row.side === "long" ? "📈 做多" : "📉 放空";
  const change = row.predictedChangePct == null ? "n/a" : `${row.predictedChangePct.toFixed(2)}%`;
  return `${row.rank}. ${dir} ${row.code} ${row.name} 收${row.close} (預估${change})`;
}

const lines = [];
lines.push(`📊 台股開盤前研究報告 · ${report.dataDate}`);
lines.push(`版本: ${report.version}`);
lines.push("");
lines.push(`【做多候選｜${report.longCandidates?.length || 0} 檔】`);
report.longCandidates?.forEach((c) => lines.push(rowLine(c)));
lines.push("");
lines.push(`【放空候選｜${report.shortCandidates?.length || 0} 檔】`);
report.shortCandidates?.forEach((c) => lines.push(rowLine(c)));
lines.push("");
lines.push("⚠️ 研究候選清單，非保證獲利、非自動下單。放空需確認庫存/融券限制，做多待開盤確認價位。");

let message = lines.join("\n");
let noticeState = report.status || "missing";
if (activeV2()) {
  message = v2PreopenMessage(report, { phase });
  const health = await readJson(new URL("strategy-v2-health.json", SHARED_DIR));
  if (health?.retainedResearchAt && health.tradeDate === taipeiDate()) {
    noticeState = "retained-after-failure";
    message = "本次資料更新失敗；以下是當日上次成功的研究結果。\n" + message;
  }
}
const token = await getLineAccessToken();

const response = await fetch(MESSAGING_API, {
  method: "POST",
  headers: {
    "Content-Type": "application/json",
    Authorization: `Bearer ${token}`,
    ...(activeV2() ? { "X-Line-Retry-Key": lineRetryKey(taipeiDate(), `${phase}:${report.tradeDate || "missing"}:${report.status || "missing"}:${report.selectionRevision || "v2-original"}:${noticeState}`) } : {})
  },
  signal: AbortSignal.timeout(15000),
  body: JSON.stringify({
    to: userId,
    messages: [{ type: "text", text: message }]
  })
});

if (!response.ok && !(activeV2() && response.status === 409 && response.headers.get("x-line-accepted-request-id"))) {
  const body = await response.text();
  console.error(`LINE send failed (HTTP ${response.status}): ${body}`);
  process.exit(1);
}

console.log(`LINE API accepted ${phase} notice (${message.length} chars, report ${report.tradeDate || "unavailable"}, status ${report.status || "missing"}). Recipient delivery is not confirmed.`);
