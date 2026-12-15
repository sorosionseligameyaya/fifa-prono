'use strict';

function planifierPagination(contenu, limite = 20, maximumPages = 12) {
  const limiteValide = Number.isSafeInteger(limite) && limite > 0 ? limite : 20;
  const maximumValide = Number.isSafeInteger(maximumPages) && maximumPages > 0
    ? maximumPages
    : 12;

  const totalBrut = Number(contenu && contenu.total);
  const total = Number.isSafeInteger(totalBrut) && totalBrut > 0 ? totalBrut : 0;
  const pagesBrutes = Number(contenu && contenu.totalPages);
  const pagesAnnoncees = total > 0
    ? Math.ceil(total / limiteValide)
    : (Number.isSafeInteger(pagesBrutes) && pagesBrutes > 0 ? pagesBrutes : 1);

  return {
    limite: limiteValide,
    total_annonce: total,
    pages_annoncees: pagesAnnoncees,
    pages_a_lire: Math.min(pagesAnnoncees, maximumValide),
    archive_complete: pagesAnnoncees <= maximumValide
  };
}

module.exports = planifierPagination;
