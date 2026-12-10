"use strict";

const today = () => new Date().toISOString().slice(0, 10);
/** @param {string} d @param {number} n */
const plus = (d, n) => new Date(Date.parse(d + 'T00:00:00Z') + 86400000 * n).toISOString().slice(0, 10);

module.exports = { today, plus };
