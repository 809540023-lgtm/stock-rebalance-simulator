const mean = (rows) => rows.reduce((sum, value) => sum + value, 0) / rows.length;
export const ORIGINAL_REVISION = "v2-original";
export function revisionFor(config, tradeDate, researchOnly = false) {
  return config.reboundRules && (researchOnly || tradeDate >= config.reboundRules.effectiveDate) ? config.reboundRules.revision : ORIGINAL_REVISION;
}
export function classifyRegime(index, baseRegime) {
  const closes = index.map((b) => b.close);
  const ma5 = mean(closes.slice(-5)), priorMa5 = mean(closes.slice(-6, -1));
  const return5 = (closes.at(-1) / closes.at(-6) - 1) * 100;
  const return20 = (closes.at(-1) / closes.at(-21) - 1) * 100;
  if (return20 < 0 && return5 > 0 && closes.at(-1) > ma5 && ma5 > priorMa5) return "bear-rebound";
  return baseRegime;
}

// These are prospective screening hypotheses, not fitted win probabilities.
// Rebound confirmation does not require the slow 20/60-day trend to turn first.
export function scoreReboundRules(f, bars, regime, atr, rules) {
  const last = bars.at(-1), prior = bars.at(-2);
  const priorMa5 = mean(bars.slice(-6, -1).map((b) => b.close));
  const stable = Math.min(...bars.slice(-2).map((b) => b.low)) > Math.min(...bars.slice(-10, -2).map((b) => b.low));
  const reclaim = f.close > f.ma5 && f.ma5 > priorMa5;
  const positiveVolume = last.close > last.open && last.volume >= f.avgVolume20 * rules.minSignalVolumeRatio;
  const breakout = last.close > Math.max(...bars.slice(-4, -1).map((b) => b.high));
  const notExtendedLong = (f.close - f.ma5) / atr <= rules.maxExtensionAtr;
  const bounce = bars.slice(-4, -1).some((b) => b.high >= f.ma5);
  const failedBounce = bounce && last.close < last.open && last.close < prior.close && last.close < f.ma5;
  const downVolume = last.volume >= f.avgVolume20 * rules.minSignalVolumeRatio && last.close < last.open;
  const notExtendedShort = (f.ma5 - f.close) / atr <= rules.maxExtensionAtr && f.return5Pct > -rules.maxShortFiveDayDropPct;
  const long = [
    [reclaim, 20, "站回五日線且均線轉升"],
    [stable, 20, "近兩日未再破前段低點"],
    [f.relative5Pct > 0, 20, "五日強於大盤"],
    [positiveVolume, 15, "收紅且量能達門檻"],
    [breakout, 15, "收盤突破前三日高點"],
    [f.relative20Pct > 0, 10, "二十日相對抗跌"]
  ];
  const short = [
    [f.close < f.ma20 && f.ma5 < f.ma20, 20, "中短期仍在空頭排列"],
    [failedBounce, 25, "反彈觸及短均線後再轉弱"],
    [f.relative5Pct < 0, 20, "五日弱於大盤"],
    [downVolume, 15, "轉弱日量能確認"],
    [f.slope10 < 0, 10, "十日斜率向下"],
    [last.high < prior.high, 10, "反彈高點下降"]
  ];
  const result = (items, confirmed, blockers) => ({ score: items.reduce((n, [pass, weight]) => n + (pass ? weight : 0), 0), reasons: items.filter(([pass]) => pass).map(([, , reason]) => reason), confirmed, blockers });
  return {
    long: result(long, reclaim && stable && f.relative5Pct > 0 && positiveVolume && notExtendedLong && regime !== "bear", [!notExtendedLong && "距五日線過遠，暫不追多", regime === "bear" && "大盤尚未確認反彈"].filter(Boolean)),
    short: result(short, short[0][0] && failedBounce && f.relative5Pct < 0 && downVolume && notExtendedShort && regime !== "bull", [!notExtendedShort && "跌深或乖離過大，暫不追空", regime === "bull" && "多頭大盤暫停空方延續"].filter(Boolean))
  };
}
