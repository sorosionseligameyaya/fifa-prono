'use strict';

function dedoublonnerEvenements(evenements) {
  if (!Array.isArray(evenements)) return [];

  const uniques = new Map();
  for (const evenement of evenements) {
    if (!evenement || typeof evenement !== 'object') continue;

    const identifiant = evenement.eventId;
    if (
      (typeof identifiant !== 'string' && typeof identifiant !== 'number') ||
      !String(identifiant).trim()
    ) continue;

    uniques.set(String(identifiant).trim(), evenement);
  }

  return Array.from(uniques.values());
}

module.exports = dedoublonnerEvenements;
