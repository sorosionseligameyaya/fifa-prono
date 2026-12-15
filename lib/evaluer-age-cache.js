'use strict';

function evaluerAgeCache(updatedAt, maintenant = Date.now(), dureeVieMs = 24 * 60 * 60 * 1000) {
  const dateMaj = new Date(updatedAt).getTime();
  if (!Number.isFinite(dateMaj) || !Number.isFinite(maintenant) ||
      !Number.isFinite(dureeVieMs) || dureeVieMs <= 0) {
    return { valide: false, age_ms: null, frais: false };
  }

  const age = maintenant - dateMaj;
  if (!Number.isFinite(age) || age < 0) {
    return { valide: false, age_ms: null, frais: false };
  }

  return {
    valide: true,
    age_ms: age,
    frais: age < dureeVieMs
  };
}

module.exports = evaluerAgeCache;
