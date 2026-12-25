/** Normalisasi dan alokasi kode pertanyaan untuk satu payload instrumen.
 * Kode eksplisit milik item lama tidak boleh digeser hanya karena item baru/disalin
 * disisipkan sebelumnya; kode kosong mendapatkan nomor bebas pertama dalam payload itu.
 * `reservedCodes` adalah kode yang sudah dipakai versi lain dari survei yang sama: jawaban, gambar,
 * dan ekspor dikaitkan lewat kode, jadi kode itu tidak boleh berpindah ke pertanyaan baru.
 */
export function allocateQuestionCodes(rawQuestions: unknown[], reservedCodes: Iterable<string> = []): string[] {
  const normalized = rawQuestions.map((item) => {
    if (!item || typeof item !== 'object') return '';
    const rawCode = (item as Record<string, unknown>).code;
    return typeof rawCode === 'string' ? rawCode.trim().toUpperCase() : '';
  });
  const usedCodes = new Set([...reservedCodes, ...normalized.filter(Boolean)]);
  return normalized.map((code, index) => {
    if (code) return code;
    let candidateNumber = index + 1;
    let candidate = `Q${String(candidateNumber).padStart(2, '0')}`;
    while (usedCodes.has(candidate)) {
      candidateNumber += 1;
      candidate = `Q${String(candidateNumber).padStart(2, '0')}`;
    }
    usedCodes.add(candidate);
    return candidate;
  });
}
