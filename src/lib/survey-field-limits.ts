/**
 * Batas panjang input survei yang divalidasi server dan dicegah lebih awal di UI.
 * Modul ini murni konstanta sehingga aman dipakai klien dan server.
 */
export const SURVEY_FIELD_LIMIT = {
  title: 200,
  purpose: 2000,
  objectLabel: 200,
  instructions: 2000,
  questionLabel: 1000,
  section: 200,
  optionLabel: 300,
  hint: 1000,
} as const;
