const numericScaleInstruction = /^(?:lingkari|pilih|tandai|centang)(?:lah)?\s+(?:salah satu\s+)?(?:angka|nilai|skor)\s+(\d{1,2})(?:\s*[-\u2013\u2014]\s*|\s+(?:sampai|hingga)\s+)(\d{1,2})\b(?![.,]\d)/iu;

export type ScaleRange = readonly [min: number, max: number];

export function instructionScaleRange(text: string): ScaleRange | undefined {
  const range = numericScaleInstruction.exec(text.trimStart());
  if (range) return [Number(range[1]), Number(range[2])];
}

export function looksLikeInstructions(text: string): boolean {
  return /^(?:(?:mohon|silakan|please)\s+)?(?:(?:baca|isi|jawab|berikan|pilih|lingkari|tandai|centang)(?:lah)?|read|answer|select|choose|circle|mark|rate)\s+\S/iu.test(text.trimStart());
}
