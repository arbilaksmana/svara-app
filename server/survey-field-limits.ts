/**
 * Batas panjang input survei yang divalidasi server.
 * Nilai ini sengaja diduplikasi untuk klien di src/lib/survey-field-limits.ts karena server dan src tidak saling mengimpor;
 * uji ui-workspace memastikan keduanya tetap identik.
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
