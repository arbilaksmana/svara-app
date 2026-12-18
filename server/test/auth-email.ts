import { Client } from 'pg';

/** Menunggu email auth yang diantrekan asinkron oleh hook Better Auth muncul di email_outbox. */
export async function waitForAuthEmail(
  connectionString: string,
  email: string,
  subjectIncludes: string,
): Promise<{ subject: string; text_body: string; html_body: string }> {
  const client = new Client({ connectionString });
  await client.connect();
  try {
    for (let attempt = 0; attempt < 60; attempt += 1) {
      const result = await client.query<{ subject: string; text_body: string; html_body: string }>(
        `SELECT subject, text_body, html_body FROM email_outbox
          WHERE recipient_email = $1 AND subject ILIKE $2
          ORDER BY created_at DESC LIMIT 1`,
        [email, `%${subjectIncludes}%`],
      );
      if (result.rows[0]) return result.rows[0];
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
    throw new Error(`Email "${subjectIncludes}" untuk ${email} tidak muncul di email_outbox.`);
  } finally {
    await client.end();
  }
}

/** Token verifikasi email Better Auth adalah JWT pada query `token` di tautan email. */
export function verificationTokenFromEmail(textBody: string): string {
  const token = /[?&]token=([^&\s]+)/u.exec(textBody)?.[1];
  if (!token) throw new Error('Token verifikasi tidak ditemukan pada isi email.');
  return token;
}

/** Token reset password Better Auth berada di segmen path `/reset-password/<token>`. */
export function resetTokenFromEmail(textBody: string): string {
  const token = /\/reset-password\/([^?\s]+)/u.exec(textBody)?.[1];
  if (!token) throw new Error('Token reset password tidak ditemukan pada isi email.');
  return token;
}
