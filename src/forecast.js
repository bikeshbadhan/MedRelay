"use strict";
const { plus } = require('./dates');
const { trainDemandModel, getDateMeta } = require('./demand-model');
/** @param {string} d */
const weekday = d => getDateMeta(d).weekday;

/**
 * Selects the lowest-holdout-error demand model from recent history and caches predictions per date.
 * @param {Array<{date:string, quantity:number}>} history
 * @param {string} start
 * @param {{useTrained?:boolean}} options
 */
function forecast(history, start, { useTrained = true } = {}) {
  const minDate = plus(start, -90);
  const freshDate = plus(start, -14);
  const observations = history
    .filter(x => x.date < start && x.date >= minDate)
    .sort((a, b) => a.date.localeCompare(b.date));

  let freshCount = 0;
  for (let i = observations.length - 1; i >= 0 && observations[i].date >= freshDate; i--) {
    freshCount++;
  }
  if (freshCount < 3) return null;

  /** @param {number} endIdx */
  const baseSlice = endIdx => {
    const startIdx = Math.max(0, endIdx - 7);
    let total = 0;
    for (let i = startIdx; i < endIdx; i++) total += observations[i].quantity;
    return total / (endIdx - startIdx);
  };
  /** @param {number} endIdx @param {number} targetDow */
  const weeklySlice = (endIdx, targetDow) => {
    let total = 0;
    let count = 0;
    for (let i = endIdx - 1; i >= 0 && count < 8; i--) {
      if (weekday(observations[i].date) === targetDow) {
        total += observations[i].quantity;
        count++;
      }
    }
    return count >= 2 ? total / count : baseSlice(endIdx);
  };

  let models = null;
  let useWeekly = false;
  let learned = null;
  if (observations.length >= 28) {
    let maErr = 0;
    let wkErr = 0;
    let trErr = 0;
    const runTrained = useTrained && observations.length >= 35;
    for (let i = observations.length - 7; i < observations.length; i++) {
      const row = observations[i];
      const dow = weekday(row.date);
      maErr += Math.abs(Math.round(baseSlice(i)) - row.quantity);
      wkErr += Math.abs(Math.round(weeklySlice(i, dow)) - row.quantity);
      if (runTrained) {
        const candidate = trainDemandModel(observations.slice(0, i));
        trErr += Math.abs(candidate(row.date) - row.quantity);
      }
    }
    models = {
      movingAverageMAE: maErr / 7,
      weekdayMAE: wkErr / 7,
      trainedMAE: runTrained ? trErr / 7 : null,
      holdout: 7
    };
    useWeekly = models.weekdayMAE < models.movingAverageMAE;
    if (models.trainedMAE !== null && models.trainedMAE < Math.min(models.weekdayMAE, models.movingAverageMAE)) {
      learned = trainDemandModel(observations);
    }
  }

  const len = observations.length;
  const recentAvg = baseSlice(len);
  const priorEnd = Math.max(0, len - 7);
  const priorStart = Math.max(0, len - 21);
  let priorAvg = recentAvg;
  if (priorEnd - priorStart >= 3) {
    let total = 0;
    for (let i = priorStart; i < priorEnd; i++) total += observations[i].quantity;
    priorAvg = total / (priorEnd - priorStart);
  }
  const trendPct = priorAvg > 0 ? Math.round(((recentAvg - priorAvg) / priorAvg) * 100) : 0;

  const baseEstimate = useWeekly ? null : Math.max(0, Math.round(recentAvg));
  const predCache = new Map();
  /** @param {string} d */
  const predict = d => {
    let val = predCache.get(d);
    if (val === undefined) {
      val = learned
        ? learned(d)
        : useWeekly
          ? Math.max(0, Math.round(weeklySlice(len, weekday(d))))
          : baseEstimate;
      predCache.set(d, val);
    }
    return val;
  };

  return {
    method: learned ? 'Regularized trend and weekday model' : useWeekly ? 'Weekday demand model' : '7-observation moving average',
    observations: len,
    models,
    trendPct,
    predict
  };
}

module.exports = { forecast };
