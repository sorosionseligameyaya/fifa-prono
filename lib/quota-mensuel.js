'use strict';

function estQuotaMensuelEpuise(statutHttp, message) {
  if (Number(statutHttp) !== 429) return false;
  return /monthly quota exceeded|quota mensuel.{0,40}(?:atteint|epuise|épuisé)/i
    .test(String(message || ''));
}

module.exports = estQuotaMensuelEpuise;
