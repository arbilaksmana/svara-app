import { get } from './db.ts';
import { enqueueEmail } from './email-queue.ts';
import { responseNotificationEmail } from './mailer.ts';

interface OwnerNotificationRow {
  title: string;
  owner_id: string;
  email: string;
  display_name: string;
  response_notifications: number | null;
}

/** Antrekan notifikasi respons baru bila pemilik survei mengaktifkan preferensi per survei. */
export async function enqueueResponseNotification(input: {
  surveyId: string;
  responseId: string;
  submittedAt: string;
}): Promise<string | null> {
  const row = await get<OwnerNotificationRow>(
    `SELECT s.title, s.owner_id, a.email, a.display_name, ss.response_notifications
       FROM surveys s
       JOIN accounts a ON a.id = s.owner_id
       LEFT JOIN survey_settings ss ON ss.survey_id = s.id
      WHERE s.id = ?`,
    input.surveyId,
  );
  if (!row || row.response_notifications === 0) return null;
  const content = responseNotificationEmail({
    ownerName: row.display_name,
    surveyTitle: row.title,
    surveyId: input.surveyId,
    submittedAt: input.submittedAt,
  });
  return enqueueEmail({
    kind: 'response_notification',
    recipientEmail: row.email,
    subject: content.subject,
    text: content.text,
    html: content.html,
    surveyId: input.surveyId,
    responseId: input.responseId,
  });
}
