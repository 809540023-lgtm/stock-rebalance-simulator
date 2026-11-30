export function oneLotBudget(row, config) {
  const entry = row.triggerPrice, quantity = config.lotSize;
  const exit = entry * (1 + (row.side === "long" ? -1 : 1) * row.stopPct / 100);
  const sell = (row.side === "long" ? exit : entry) * quantity;
  const commissions = Math.max(config.minCommission, entry * quantity * config.commissionRate) + Math.max(config.minCommission, exit * quantity * config.commissionRate);
  const knownRisk = entry * quantity * row.stopPct / 100 + commissions + sell * config.saleTaxRate + entry * quantity * 2 * config.slippageBps / 10000;
  const riskBudget = config.initialCapital * config.riskPerTradePct / 100;
  const positionBudget = config.initialCapital * config.maxPositionPct / 100;
  return { quantity, notional: entry * quantity, knownStopRisk: knownRisk, riskBudget, positionBudget, fitsKnownBudget: knownRisk <= riskBudget && entry * quantity <= positionBudget, borrowCostUnknown: row.side === "short", note: "模型預算試算，非帳戶額度；未含未知借券費與跳空超額損失。" };
}
