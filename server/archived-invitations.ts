import { get, run } from './db.ts';
import { fail } from './http.ts';

/**
 * Matikan undangan yang belum terpakai saat survei diarsipkan. Terbit ulang tidak menghidupkannya, sama
 * seperti tautan umum. Panggil di bawah kunci survei.
 */
export async function revokeUnusedInvitations(surveyId: string, now: string): Promise<void> {
  await run(
    `UPDATE invitations SET status = 'revoked', revoked_at = ?, revoked_reason = 'survey_archived', token_ciphertext = NULL
      WHERE survey_id = ? AND status = 'active' AND used_at IS NULL
        AND NOT EXISTS (SELECT 1 FROM responses r WHERE r.assignment_id = invitations.assignment_id)`,
    now,
    surveyId,
  );
}

/**
 * Tahan status survei sampai undangan baru tersimpan. Tanpa kunci ini, undangan yang dibuat bersamaan
 * dengan arsip bisa luput dari `revokeUnusedInvitations` dan hidup lagi saat survei diterbitkan.
 */
export async function holdUnarchivedSurvey(surveyId: string): Promise<void> {
  const survey = await get<{ status: string }>('SELECT status FROM surveys WHERE id = ? FOR SHARE', surveyId);
  if (!survey || survey.status === 'archived') {
    fail(409, 'survey_archived', 'Survei ini diarsipkan. Terbitkan survei lagi sebelum membuat undangan.');
  }
}
