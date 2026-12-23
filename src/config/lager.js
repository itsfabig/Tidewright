// =====================================================================
// HAFENLAGER: Zahlen zum Nachbalancieren. Die Regeln stehen in src/port/depot.js.
// =====================================================================

export const DEPOT = {
  free: 200,                   // so viele Plätze hat jeder Spieler in jedem Hafen umsonst (eine Brigg lädt 160)
  /** Ausbau je Hafen, der Reihe nach: capacity: Plätze insgesamt, gold: Preis dieser Stufe */
  levels: [
    { capacity: 400, gold: 300 },
    { capacity: 800, gold: 900 },
    { capacity: 1500, gold: 2500 },
    { capacity: 3000, gold: 7000 },
  ],
};
