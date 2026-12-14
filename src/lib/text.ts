/** Lowercase, without accents and with single spaces, to compare what people write. */
export const normalizeText = (value: string): string =>
  value.normalize("NFKD").replace(/\p{Diacritic}/gu, "").toLowerCase().replace(/\s+/g, " ").trim();
