import { get } from './db.ts';
import { enqueueEmail } from './email-queue.ts';
import { dataRequestOutcomeEmail, dataRequestRejectionEmail, responseNotificationEmail } from './mailer.ts';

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

const DATA_REQUEST_TYPE_LABEL: Record<string, string> = {
  access: 'akses data',
  correction: 'koreksi data',
  withdrawal: 'penarikan persetujuan',
  deletion: 'penghapusan data',
};

function dataRequestTypeLabel(type: string): string {
  return (DATA_REQUEST_TYPE_LABEL[type] ?? type).replace(/\s+/gu, ' ').trim() || 'data';
}

/** Penolakan memberi tahu pemohon lewat email yang sama dengan jalur `handled`. */
export async function enqueueDataRequestRejectionEmail(input: {
  recipientEmail: string;
  type: string;
  outcomeNote: string | null;
  responderName: string;
}): Promise<string> {
  const content = dataRequestRejectionEmail({
    typeLabel: dataRequestTypeLabel(input.type),
    outcomeNote: input.outcomeNote,
    responderName: input.responderName,
  });
  return enqueueEmail({
    kind: 'data_request_rejected',
    recipientEmail: input.recipientEmail,
    subject: content.subject,
    text: content.text,
    html: content.html,
  });
}

export async function enqueueDataRequestOutcomeEmail(input: {
  recipientEmail: string;
  type: string;
  outcomeNote: string | null;
  responderName: string;
}): Promise<string> {
  const content = dataRequestOutcomeEmail({
    typeLabel: dataRequestTypeLabel(input.type),
    outcomeNote: input.outcomeNote,
    responderName: input.responderName,
  });
  return enqueueEmail({
    kind: 'data_request_outcome',
    recipientEmail: input.recipientEmail,
    subject: content.subject,
    text: content.text,
    html: content.html,
  });
}
