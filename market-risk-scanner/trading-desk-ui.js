import { oneLotBudget } from "./risk-budget.js";
const esc = (x) => String(x ?? "").replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll('"', "&quot;");
const number = (n) => typeof n === "number" && Number.isFinite(n) ? n.toLocaleString("zh-TW", { maximumFractionDigits: 2 }) : "未確認";
const pct = (n) => typeof n === "number" && Number.isFinite(n) ? `${n >= 0 ? "+" : ""}${n.toFixed(2)}%` : "未確認";
export async function loadDesk(report, date) {
  try {
    const response = await fetch("../data/shared/trading-desk.json", { cache: "no-cache" });
    if (!response.ok) return null;
    const desk = await response.json();
    return desk.tradeDate === date && desk.reportId === report?.reportId && desk.reportId ? desk : null;
  } catch { return null; }
}
export function deskMarkup(desk) {
  if (!desk) return '<p>當日交易限制核對表尚未更新；不表示股票已可下單。</p>';
  const market = desk.market, f = desk.funnel;
  const groups = Object.entries(desk.inventory.reduce((all, file) => { all[file.category] = (all[file.category] || 0) + 1; return all; }, {}));
  return '<section class="desk-review" aria-label="選股規則與交易限制"><h3>市場狀態與可操作條件</h3><p><strong>' + esc(market.label || "資料不足") + '</strong>｜完整收盤 ' + esc(market.date) + '｜非今日盤中指數</p>' +
    '<dl class="v2-meta"><div><dt>近 5 日</dt><dd>' + pct(market.fivePct) + '</dd></div><div><dt>近 20 日</dt><dd>' + pct(market.twentyPct) + '</dd></div><div><dt>距 60 日收盤高點</dt><dd>' + pct(market.drawdown60Pct) + '</dd></div><div><dt>模型預算可容納一張</dt><dd>' + f.knownBudgetFits + ' / ' + desk.candidates.length + '</dd></div></dl>' +
    '<p>' + esc(market.note) + '</p><p>研究股票池 ' + f.universe + '｜資料／流動性排除 ' + f.excluded + '｜入選多 ' + f.long + '、空 ' + f.short + '｜券商連線：未設定</p>' +
    '<div class="v2-table"><table><thead><tr><th>標的</th><th>現股當沖公開資格</th><th>融借券價格／停止限制</th><th>原模型一張估計停損成本</th></tr></thead><tbody>' +
    desk.candidates.map((r) => {
      const day = r.publicChecks.dayTrade, short = r.publicChecks.short;
      const dayText = !day ? "未確認" : !day.listed ? "不在名單" : r.side === "short" && day.sellFirstSuspended ? "先賣後買暫停" : "公開名單內；仍需券商核對";
      const shortText = r.side !== "short" ? "不適用" : !short ? "未確認" : [short.marginSuspended && "暫停融券", short.lendingSuspended && "暫停借券", short.belowCloseBanned && `不得低於前收 ${r.close} 元`, r.stage === "price-conflict" && "原跌破觸發不適用融借券"].filter(Boolean).join("；") || "本表無該限制；不是券源確認";
      return '<tr><td>' + esc(`${r.code} ${r.name} / ${r.side === "long" ? "多" : "空"}`) + '</td><td>' + dayText + '</td><td>' + esc(shortText) + '</td><td>' + number(r.budget.knownStopRisk) + ' 元' + (r.budget.fitsKnownBudget ? '' : '（超出原模型預算）') + '</td></tr>';
    }).join("") + '</tbody></table></div>' +
    '<p>限制資料：' + esc(desk.tradeDate) + '。現股先賣後買與融券／借券為不同委託方式；未取得券商可用券源、權限及費用前，不能確認可交易。</p>' +
    '<p><a href="https://www.twse.com.tw/zh/products/system/day-trading.html" target="_blank" rel="noopener">證交所當沖規範</a> · <a href="https://law.fsc.gov.tw/LawContent.aspx?id=GL004361" target="_blank" rel="noopener">現行融借券價格限制</a></p>' +
    '<details><summary>模型資金敏感度試算（不變更正式風控）</summary><div class="desk-inputs"><label>試算本金（元）<input id="deskCapital" type="number" min="1" step="1" value="' + desk.config.initialCapital + '"></label><label>每筆風險（%）<input id="deskRisk" type="number" min="0.01" max="10" step="0.01" value="' + desk.config.riskPerTradePct + '"></label><label>每檔金額上限（%）<input id="deskPosition" type="number" min="0.1" max="100" step="0.1" value="' + desk.config.maxPositionPct + '"></label></div><p id="deskBudgetResult" role="status"></p><p>只試算模型限制；不寫入券商或正式設定。未含未知券費與跳空超額損失，停損不保證成交。</p></details>' +
    '<details><summary>資料庫分層與證據（' + desk.inventory.length + ' 份檔案）</summary><p>' + esc(groups.map(([group, count]) => `${group} ${count}`).join("；")) + '</p><p>舊版模擬 ' + desk.evidence.legacyDays + ' 日，記錄淨損益 ' + number(desk.evidence.legacyNet) + ' 元；有成交時序偏差，不等於實際投報率。新規則尚無足夠前瞻績效，不宣稱提高勝率。</p><ul>' + desk.inventory.map((file) => '<li>' + esc(`${file.category}｜${file.path}｜資料日 ${file.dataDate || "未標註"}`) + '</li>').join("") + '</ul></details>' +
    (desk.warnings.length ? '<p role="alert">' + esc(desk.warnings.join("；")) + '</p>' : '') + '</section>';
}
export function bindDesk(desk, root) {
  if (!desk) return;
  const inputs = ["deskCapital", "deskRisk", "deskPosition"].map((id) => root.querySelector("#" + id));
  const render = () => {
    const [capital, risk, position] = inputs.map((el) => Number(el.value));
    const output = root.querySelector("#deskBudgetResult");
    if (inputs.some((el) => !el.checkValidity() || !el.value) || ![capital, risk, position].every(Number.isFinite)) { output.textContent = "請填寫有效的試算本金與百分比。"; return; }
    const config = { ...desk.config, initialCapital: capital, riskPerTradePct: risk, maxPositionPct: position };
    const rows = desk.candidates.filter((r) => oneLotBudget(r, config).fitsKnownBudget);
    output.textContent = `每筆風險試算 ${number(capital * risk / 100)} 元；僅就已知費用可容納一張 ${rows.length} 檔：${rows.map((r) => r.code).join("、") || "無"}。這不是可下單名單。`;
  };
  for (const input of inputs) input.addEventListener("input", render);
  render();
}
