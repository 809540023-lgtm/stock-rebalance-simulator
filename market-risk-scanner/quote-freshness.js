export function freshPrices(data, now = new Date()) {
  const date = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Taipei" }).format(now);
  const prices = {};
  if (data?.marketDate !== date) return prices;
  for (const q of Object.values(data.quotes || {})) {
    const age = (now.getTime() - Date.parse(q.observedAt)) / 1000;
    if (q.marketDate === date && Number.isFinite(q.price) && q.price > 0 && age >= 0 && age <= 90) prices[q.code] = q.price;
  }
  return prices;
}
