import { useEffect, useState } from 'react';
import { ApiError } from './api';
import { normalizeRespondentEmail } from './respondent-email';

/** Galat formulir. `id` menunjuk isian yang harus diperbaiki; null berarti galat umum untuk spanduk. */
export interface FormError {
  id: string | null;
  message: string;
}

export function emailError(raw: string): string | null {
  if (!raw.trim()) return 'Email wajib diisi.';
  return normalizeRespondentEmail(raw) ? null : 'Format email belum benar. Contoh: nama@sekolah.id.';
}

/** Kode server yang berarti isian email salah, untuk formulir yang hanya berisi email. */
export const emailFieldCodes = (id: string): Record<string, string> => ({ INVALID_EMAIL: id, VALIDATION_ERROR: id });

/** Arahkan galat server ke isian lewat kodenya; kode yang tidak dikenal menjadi galat umum. */
export function formErrorFrom(cause: unknown, fieldByCode: Record<string, string>, fallback: string): FormError {
  if (!(cause instanceof ApiError)) return { id: null, message: fallback };
  return { id: fieldByCode[cause.code] ?? null, message: cause.message };
}

export const messageOf = (error: FormError | null, id: string | null): string | undefined =>
  error?.id === id ? error.message : undefined;

/** Pindahkan fokus ke isian yang salah setiap kali galat baru muncul. */
export function useErrorFocus(error: FormError | null): void {
  useEffect(() => {
    if (error?.id) document.getElementById(error.id)?.focus();
  }, [error]);
}

export function useFormError() {
  const [error, setError] = useState<FormError | null>(null);
  useErrorFocus(error);
  return [error, setError] as const;
}
