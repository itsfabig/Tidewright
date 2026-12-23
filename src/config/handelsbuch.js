// =====================================================================
// HANDELSBUCH: Zahlen zum Nachbalancieren. Wer welche Preise kennt, steht
// in src/trade/book.js.
// =====================================================================

export const BOOK_RULES = {
  rumorGold: 25,               // so viel nimmt der Wirt für die aktuellen Preise eines Hafens
  noticeMinutes: 15,           // Aushang in Windrose: alle 15 Minuten neu, mit Preisen von vor 15 Minuten. Er ist also 15 bis 30 Minuten alt.
  fade: [15, 60],              // Minuten, nach denen ein Preis im Handelsbuch blasser wird, erst etwas, dann deutlich
};
