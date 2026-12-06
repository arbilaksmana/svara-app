/** Normalisasi dan alokasi kode pertanyaan untuk satu payload instrumen.
 * Kode eksplisit milik item lama tidak boleh digeser hanya karena item baru/disalin
 * disisipkan sebelumnya; kode kosong mendapatkan nomor bebas pertama dalam payload itu.
 */
export function allocateQuestionCodes(rawQuestions: unknown[]): string[] {
  const normalized = rawQuestions.map((item) => {
    if (!item || typeof item !== 'object') return '';
    const rawCode = (item as Record<string, unknown>).code;
    return typeof rawCode === 'string' ? rawCode.trim().toUpperCase() : '';
  });
  const explicitCodes = new Set(normalized.filter(Boolean));
  const generatedCodes = new Set<string>();
  return normalized.map((code, index) => {
    if (code) return code;
    let candidateNumber = index + 1;
    let candidate = `Q${String(candidateNumber).padStart(2, '0')}`;
    while (explicitCodes.has(candidate) || generatedCodes.has(candidate)) {
      candidateNumber += 1;
      candidate = `Q${String(candidateNumber).padStart(2, '0')}`;
    }
    generatedCodes.add(candidate);
    return candidate;
  });
}
