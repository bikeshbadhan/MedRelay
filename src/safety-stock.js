'use strict';
const { plus } = require('./dates');

/** Estimate lead-time demand variability using complete, non-overlapping historical windows.
 * @param {{date:string,quantity:number}[]} history
 * @param {string} origin
 * @param {{reserve:number,leadDays:number,servicePercent?:number}} policy
 */
function safetyStock(history, origin, policy) {
  const { reserve, leadDays, servicePercent } = policy;
  if (!servicePercent || !leadDays) return reserve;
  const observed = new Map(history.map(row => [row.date, row.quantity]));
  const totals = [];
  for (let end = 1; end + leadDays - 1 <= 90; end += leadDays) {
    /** @type {number|null} */
    let total = 0;
    for (let offset = end; offset < end + leadDays; offset++) {
      const units = observed.get(plus(origin, -offset));
      if (units === undefined) { total = null; break; }
      total += units;
    }
    if (total !== null) totals.push(total);
  }
  if (totals.length < 5) return reserve;
  totals.sort((a, b) => a - b);
  const quantile = totals[Math.ceil(servicePercent * totals.length / 100) - 1];
  const mean = totals.reduce((sum, units) => sum + units, 0) / totals.length;
  return Math.max(reserve, Math.ceil(quantile - mean));
}
module.exports = { safetyStock };
