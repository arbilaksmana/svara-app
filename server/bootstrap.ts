import { all, get, nowIso } from './db.ts';
import { DATA_REQUEST_COLUMNS } from './data-requests.ts';
import { redactAuditRow, type AccountRow } from './security.ts';
import { decryptLinkToken } from './link-token-crypto.ts';
import { integrationEventsPage, type IntegrationEventRecord } from './integration-events-page.ts';
import {
  accessibleSurveys,
  surveyNoticesFor,
  surveyProfilesFor,
  type SurveyNotice,
  type SurveyProfile,
  canManageSurvey,
  VERSION_COLUMNS,
} from './http.ts';

interface ProfileRow {
  id: string;
  organization_name: string;
  organization_type: string;
  policy_url: string;
  terms_url: string;
  retention_days: number | null;
  data_request_contact: string | null;
  cross_border_transfer: number | null;
  notice_version: string;
  synthetic_placeholder: number;
}

interface NoticeRow {
  id: string;
  profile_id: string;
  version: string;
  effective_date: string;
  purpose: string;
  data_categories: string;
  module15_usage: string;
  retention_text: string;
  recipients: string;
  contact: string;
  rights: string;
  child_data_text: string;
  cross_border_text: string;
  synthetic_placeholder: number;
}

interface VersionRow {
  id: string;
  survey_id: string;
  number: number;
  status: string;
  notice_version: string;
  published_at: string | null;
  closed_at: string | null;
}

interface QuestionRow {
  id: string;
  version_id: string;
  code: string;
  ord: number;
  type: string;
  required: number;
  section: string;
  section_key: string;
  label: string;
  hint: string | null;
  group_code: string | null;
  dimension_code: string | null;
}

interface OptionRow {
  id: string;
  question_id: string;
  ord: number;
  label: string;
  value: number | null;
}

interface InvitationRow {
  id: string;
  created_at: string;
  assignment_id: string;
  survey_id: string;
  version_id: string;
  code: string;
  status: string;
  expires_at: string | null;
  used_at: string | null;
  revoked_at: string | null;
  revoked_reason: string | null;
  token_hash: string;
  token_ciphertext?: string | null;
  recipient_email: string | null;
  email_status: string | null;
  email_sent_at: string | null;
  email_error: string | null;
}

interface PublicLinkRow {
  id: string;
  survey_id: string;
  version_id: string;
  token_hash: string;
  token_ciphertext?: string | null;
  label: string;
  status: string;
  closed_reason: string | null;
  expires_at: string | null;
}

interface AssignmentRow {
  id: string;
  survey_id: string;
  version_id: string;
  label: string;
  participant_ref: string;
}

interface GrantRow {
  id: string;
  account_id: string;
  survey_id: string | null;
  can_read_individual: number;
  can_export: number;
  can_read_free_text: number;
  purpose: string | null;
  expires_at: string | null;
  granted_by: string | null;
}

interface AccountAdminRow {
  id: string;
  email: string;
  display_name: string;
  role: string;
  status: string;
  organization_id: string | null;
}

interface OrganizationRow {
  id: string;
  name: string;
  organization_type: string;
  policy_url: string;
  terms_url: string;
  retention_days: number | null;
  data_request_contact: string | null;
  cross_border_transfer: number | null;
  notice_version: string;
  created_at: string;
}

interface AuditRow {
  id: string;
  actor: string;
  action: string;
  object: string;
  outcome: string;
  at: string;
  metadata: string | null;
}


interface DataRequestRow {
  id: string;
  type: string;
  contact: string;
  note: string | null;
  status: string;
  created_at: string;
  updated_at: string;
  handled_by: string | null;
  outcome_note: string | null;
  organization_id: string | null;
  anonymized_at: string | null;
}

function placeholders(values: string[]): string {
  return values.map(() => '?').join(',');
}

function boolean(value: number): boolean {
  return value === 1;
}

function optionalBoolean(value: number | null): boolean | null {
  return value === null ? null : boolean(value);
}

export interface BootstrapPayload {
  account: (AccountRow & { email: string }) | null;
  profiles: unknown[];
  notices: unknown[];
  surveys: unknown[];
  surveyProfiles: Record<string, SurveyProfile>;
  /** Notice yang tampil untuk survei itu, dari sumber kebijakan yang sama dengan halaman publik. */
  surveyNotices: Record<string, SurveyNotice | null>;
  versions: unknown[];
  questions: unknown[];
  options: unknown[];
  images: unknown[];
  invitations: unknown[];
  publicLinks: unknown[];
  assignments: unknown[];
  settings: Record<string, { allowResults: boolean; allowIndividual: boolean; consentRequired: string; responseNotifications: boolean }>;
  grants: unknown[];
  accounts: unknown[];
  organizations: OrganizationRow[];
  auditLogs: unknown[];
  integrationEvents: unknown[];
  integrationEventsNextCursor: string | null;
  integrationEventsHasMore: boolean;
  dataRequests: unknown[];
  serverTime: string;
}

export async function buildBootstrap(account: AccountRow | undefined): Promise<BootstrapPayload> {
  const profiles = (await all<ProfileRow>('SELECT * FROM profiles ORDER BY id')).map((row) => ({
    ...row,
    cross_border_transfer: optionalBoolean(row.cross_border_transfer),
    synthetic_placeholder: boolean(row.synthetic_placeholder),
  }));
  const notices = (await all<NoticeRow>('SELECT * FROM notices ORDER BY profile_id, version')).map((row) => ({
    ...row,
    synthetic_placeholder: boolean(row.synthetic_placeholder),
  }));

  if (!account) {
    return {
      account: null,
      profiles,
      notices,
      surveys: [],
      surveyProfiles: {},
      surveyNotices: {},
      versions: [],
      questions: [],
      options: [],
      images: [],
      invitations: [],
      publicLinks: [],
      assignments: [],
      settings: {},
      grants: [],
      accounts: [],
      organizations: [],
      auditLogs: [],
      integrationEvents: [],
      integrationEventsNextCursor: null,
      integrationEventsHasMore: false,
      dataRequests: [],
      serverTime: nowIso(),
    };
  }

  const surveys = await accessibleSurveys(account);
  const surveyIds = surveys.map((row) => row.id);
  const versions = surveyIds.length
    ? await all<VersionRow>(
        `SELECT ${VERSION_COLUMNS} FROM survey_versions WHERE survey_id IN (${placeholders(surveyIds)}) ORDER BY survey_id, number`,
        ...surveyIds,
      )
    : [];
  const versionIds = versions.map((row) => row.id);
  const questions = versionIds.length
    ? await all<QuestionRow>(
        `SELECT * FROM questions WHERE version_id IN (${placeholders(versionIds)}) ORDER BY version_id, ord`,
        ...versionIds,
      )
    : [];
  const questionIds = questions.map((row) => row.id);
  const options = questionIds.length
    ? await all<OptionRow>(
        `SELECT * FROM question_options WHERE question_id IN (${placeholders(questionIds)}) ORDER BY question_id, ord`,
        ...questionIds,
      )
    : [];
  const images = versionIds.length
    ? await all<Record<string, unknown>>(
        `SELECT id, survey_id, version_id, owner_type, owner_key, mime_type, size_bytes, width, height, alt_text, sha256
           FROM survey_images WHERE version_id IN (${placeholders(versionIds)}) ORDER BY version_id, owner_type, owner_key`,
        ...versionIds,
      )
    : [];

  const versionQuestionIds = new Map<string, string[]>();
  const questionOptionIds = new Map<string, string[]>();
  for (const question of questions) {
    const list = versionQuestionIds.get(question.version_id) ?? [];
    list.push(question.id);
    versionQuestionIds.set(question.version_id, list);
  }
  for (const option of options) {
    const list = questionOptionIds.get(option.question_id) ?? [];
    list.push(option.id);
    questionOptionIds.set(option.question_id, list);
  }

  const manageableSurveyIds = surveys
    .filter((survey) => canManageSurvey(account, survey))
    .map((survey) => survey.id);
  const versionStatus = new Map(versions.map((row) => [row.id, row.status]));
  const livePublishedAt = new Map(versions.filter((row) => row.status === 'published').map((row) => [row.survey_id, row.published_at]));
  // Undangan yang diterbitkan ulang tetap mencatat versi penugasannya, walau versi itu sudah diganti.
  const issuedForLiveVersion = (row: InvitationRow) => {
    const publishedAt = livePublishedAt.get(row.survey_id);
    return versionStatus.get(row.version_id) === 'published' || (publishedAt != null && Date.parse(row.created_at) >= Date.parse(publishedAt));
  };
  // Undangan yang sudah lewat batas sebelum survei diarsipkan tetap tampil kedaluwarsa.
  const lapsedBeforeArchive = (row: InvitationRow) =>
    row.revoked_reason === 'survey_archived' && row.expires_at !== null && Date.parse(row.expires_at) < Date.parse(row.revoked_at ?? '');
  // Status tampilan saja (baris DB tidak diubah), urutannya sama dengan formulir publik: kedaluwarsa
  // didahulukan, lalu 'closed' bila versi undangan tidak lagi terbit (mis. sesudah versi baru terbit).
  const invitations = manageableSurveyIds.length
    ? (
        await all<InvitationRow>(
          `SELECT invitations.*, eo.status AS email_status, eo.sent_at AS email_sent_at, eo.last_error AS email_error
             FROM invitations
             LEFT JOIN LATERAL (
               SELECT status, sent_at, last_error, created_at
                 FROM email_outbox
                WHERE invitation_id = invitations.id
                ORDER BY created_at DESC, id DESC
                LIMIT 1
             ) eo ON true
            WHERE survey_id IN (${placeholders(manageableSurveyIds)})
            ORDER BY invitations.created_at DESC`,
          ...manageableSurveyIds,
        )
      ).map((row) => {
        const status =
          row.status !== 'active'
            ? lapsedBeforeArchive(row) ? 'expired' : row.status
            : row.expires_at && new Date(row.expires_at).getTime() < Date.now()
              ? 'expired'
              : !issuedForLiveVersion(row)
                ? 'closed'
                : row.status;
        const { token_ciphertext: ciphertext, ...rest } = row;
        // Bootstrap ini hanya memuat survei yang dapat dikelola akun. Token dibuka hanya untuk
        // undangan aktif; hash dan ciphertext tidak pernah keluar ke klien.
        return { ...rest, token: status === 'active' ? decryptLinkToken(ciphertext) : null, status, token_hash: '' };
      })
    : [];
  const publicLinks = manageableSurveyIds.length
    ? (
        await all<PublicLinkRow>(
          `SELECT * FROM public_links WHERE survey_id IN (${placeholders(manageableSurveyIds)}) ORDER BY created_at DESC`,
          ...manageableSurveyIds,
        )
      ).map((row) => {
        const version = versions.find((item) => item.id === row.version_id);
        const status =
          row.status === 'active' && row.expires_at && new Date(row.expires_at).getTime() < Date.now()
            ? 'expired'
            : row.status === 'active' && version?.status === 'closed'
              ? 'closed'
              : row.status;
        // SEC-10: hash dan ciphertext tidak dikirim. Pengelola survei (satu-satunya penerima bootstrap
        // ini) mendapat token tautan umum aktif yang dibuka dari ciphertext, agar tautan tetap terlihat
        // tanpa cetak ulang. Tautan nonaktif dan baris tanpa ciphertext tetap tanpa token.
        const { token_ciphertext: ciphertext, ...rest } = row;
        const token = status === 'active' ? decryptLinkToken(ciphertext) : null;
        return { ...rest, token, token_hash: '', url: token ? `/s/${token}` : null, status };
      })
    : [];
  const assignments = manageableSurveyIds.length
    ? await all<AssignmentRow>(
        `SELECT * FROM assignments WHERE survey_id IN (${placeholders(manageableSurveyIds)}) ORDER BY id`,
        ...manageableSurveyIds,
      )
    : [];

  // Grant akun lain hanya untuk super_admin — cakupan izin memang ditinjau dari layar akunnya. Untuk
  // akun biasa grant tetap milik penerimanya saja: grant adalah izin baca data (SEC-15).
  const grants =
    account.role === 'super_admin'
      ? await all<GrantRow>(
          `SELECT g.* FROM access_grants g
             LEFT JOIN accounts a ON a.id = g.account_id
            WHERE a.role <> 'super_admin'
            ORDER BY g.account_id, g.survey_id`,
        )
      : await all<GrantRow>('SELECT * FROM access_grants WHERE account_id = ? ORDER BY survey_id', account.id);
  const accounts =
    account.role === 'super_admin'
      ? await all<AccountAdminRow>(
          'SELECT id, email, display_name, role, status, organization_id FROM accounts ORDER BY display_name',
        )
      : [];
  // Daftar organisasi hanya untuk super_admin: dipakai layar akun untuk menetapkan lingkup akun.
  const organizations =
    account.role === 'super_admin'
      ? await all<OrganizationRow>(
          'SELECT id, name, organization_type, policy_url, terms_url, retention_days, data_request_contact, cross_border_transfer, notice_version, created_at FROM organizations ORDER BY name',
        )
      : [];
  const auditLogs =
    account.role === 'super_admin'
      ? (await all<AuditRow>('SELECT * FROM audit_logs ORDER BY at DESC LIMIT 250')).map(redactAuditRow)
      : [];
  const integrationPage =
    account.role === 'super_admin'
      ? await integrationEventsPage(250)
      : { events: [] as IntegrationEventRecord[], next_cursor: null, has_more: false };
  const integrationEvents = integrationPage.events;
  const dataRequests =
    account.role === 'super_admin'
      ? await all<DataRequestRow>('SELECT ' + DATA_REQUEST_COLUMNS + ' FROM data_requests ORDER BY created_at DESC LIMIT 250')
      : [];

  const surveyConsentRequired = new Map(surveys.map((survey) => [survey.id, survey.consent_required]));
  const settingsRows = surveyIds.length
    ? await all<{ survey_id: string; allow_results: number; allow_individual: number; response_notifications: number }>(
        `SELECT * FROM survey_settings WHERE survey_id IN (${placeholders(surveyIds)})`,
        ...surveyIds,
      )
    : [];
  const settings = Object.fromEntries(
    settingsRows.map((row) => [
      row.survey_id,
      {
        allowResults: boolean(row.allow_results),
        allowIndividual: boolean(row.allow_individual),
        consentRequired: surveyConsentRequired.get(row.survey_id) ?? 'tidak',
        responseNotifications: boolean(row.response_notifications ?? 1),
      },
    ]),
  );

  // UI tidak menyusun profil dari fixture: payload membawa profil kebijakan tiap survei.
  // Satu query per lingkup (organisasi/platform), bukan satu query per survei.
  const surveyProfiles: Record<string, SurveyProfile> = await surveyProfilesFor(surveys);
  // Sumber yang sama dengan halaman publik (`noticeRowFor`): versi pada versi survei saat ini.
  const surveyNotices = await surveyNoticesFor(surveys, surveyProfiles, versions);

  return {
    account: { ...account, email: account.email },
    profiles,
    notices,
    surveyProfiles,
    surveyNotices,
    surveys: surveys.map((row) => ({ ...row })),
    versions: versions.map((row) => ({ ...row, question_ids: versionQuestionIds.get(row.id) ?? [] })),
    questions: questions.map((row) => ({
      ...row,
      order: row.ord,
      required: boolean(row.required),
      option_ids: questionOptionIds.get(row.id) ?? [],
    })),
    options: options.map((row) => ({ ...row, order: row.ord })),
    images,
    invitations,
    publicLinks,
    assignments,
    settings,
    grants: grants.map((row) => ({
      ...row,
      can_read_individual: boolean(row.can_read_individual),
      can_export: boolean(row.can_export),
      can_read_free_text: boolean(row.can_read_free_text),
    })),
    accounts: accounts.map((row) => ({ ...row, active: row.status === 'active' })),
    organizations,
    auditLogs,
    integrationEvents: integrationEvents.map((row) => ({ ...row, simulated: boolean(row.simulated) })),
    integrationEventsNextCursor: integrationPage.next_cursor,
    integrationEventsHasMore: integrationPage.has_more,
    dataRequests,
    serverTime: nowIso(),
  };
}

export async function sidebarCounts(account: AccountRow): Promise<{ surveys: number; responses: number }> {
  const surveyIds = (await accessibleSurveys(account)).map((row) => row.id);
  if (surveyIds.length === 0) return { surveys: 0, responses: 0 };
  const responses =
    (
      await get<{ count: number }>(
        `SELECT COUNT(*) AS count FROM responses WHERE survey_id IN (${placeholders(surveyIds)})`,
        ...surveyIds,
      )
    )?.count ?? 0;
  return { surveys: surveyIds.length, responses: Number(responses) };
}
