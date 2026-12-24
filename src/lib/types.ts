/** Tipe domain Modul 14. Mengikuti PRD §6 dan §1.2. Semua data bersifat sintetis. */
import type { IdentityFields } from '../../server/identity-schema';

export type OrganizationType =
  | 'school'
  | 'higher_education'
  | 'company'
  | 'cooperative'
  | 'government'
  | 'community'
  | 'organization';
/** `wajib_upload` hanya berlaku untuk survei organisasi; survei personal selalu `tidak`. */
export type ConsentRequired = 'tidak' | 'wajib_upload';

export interface DeploymentProfile {
  id: string;
  organization_name: string;
  organization_type: OrganizationType;
  policy_url: string;
  terms_url: string;
  /** null berarti menunggu keputusan pengendali (PRD §1.2 / §14). */
  retention_days: number | null;
  data_request_contact: string | null;
  cross_border_transfer: boolean | null;
  notice_version: string;
  /** Penanda bahwa seluruh teks kebijakan masih placeholder sintetis. */
  synthetic_placeholder: boolean;
}

/** Profil kebijakan efektif survei: milik organisasi pemilik lingkup atau profil platform. */
export interface SurveyProfile {
  id: string;
  organization_name: string;
  /** Profil platform menyimpan 'platform' (lihat PlatformProfile); organisasi memakai OrganizationType. */
  organization_type: OrganizationType | 'platform';
  policy_url: string;
  terms_url: string;
  retention_days: number | null;
  data_request_contact: string | null;
  cross_border_transfer: boolean | null;
  source: 'organization' | 'platform';
}

export type SurveyStatus = 'draft' | 'published' | 'closed' | 'archived';

export interface Survey {
  id: string;
  owner_id: string;
  /** Lingkup organisasi pemilik survei; null berarti lingkup individu. */
  organization_id?: string | null;
  profile_id: string;
  title: string;
  purpose: string;
  object_label: string;
  instructions: string;
  status: SurveyStatus;
  created_at: string;
  updated_at: string;
  current_version_id: string | null;
  consent_required: ConsentRequired;
}

export type VersionStatus = 'draft' | 'published' | 'closed' | 'archived';

export interface SurveyVersion extends IdentityFields {
  id: string;
  survey_id: string;
  number: number;
  status: VersionStatus;
  notice_version: string;
  published_at: string | null;
  closed_at: string | null;
  question_ids: string[];
}

export type QuestionType = 'likert' | 'short_text' | 'single_choice';

export interface Question {
  id: string;
  version_id: string;
  code: string;
  order: number;
  type: QuestionType;
  required: boolean;
  section: string;
  /** Kunci stabil bagian dalam satu versi; tetap saat nama bagian diganti. */
  section_key?: string;
  label: string;
  hint: string | null;
  group_code: string | null;
  dimension_code: string | null;
  direction?: string | null;
  option_ids: string[];
}

export interface QuestionOption {
  id: string;
  question_id: string;
  order: number;
  label: string;
  /** null untuk isian teks; nilai asli Likert tetap disimpan (PRD §7). */
  value: number | null;
}

export interface Assignment {
  id: string;
  survey_id: string;
  version_id: string;
  label: string;
  /** Kode lokal peserta, bukan nama. PRD §9.1 melarang pencocokan berdasarkan nama. */
  participant_ref: string;
}

/** 'closed' hanya status tampilan undangan survei: versinya sudah tidak terbit (baris DB tetap 'active'). */
export type InvitationStatus = 'active' | 'used' | 'revoked' | 'expired' | 'closed';

export type EmailSendStatus = 'queued' | 'sending' | 'sent' | 'logged' | 'failed';

export interface Invitation {
  id: string;
  assignment_id: string;
  survey_id: string;
  version_id: string;
  /** Kode yang boleh ditampilkan ke creator. Berbeda dari token dan dari ID pseudonim. */
  code: string;
  status: InvitationStatus;
  expires_at: string | null;
  used_at: string | null;
  revoked_at: string | null;
  /** `survey_archived` bila mati karena survei diarsipkan; null bila dicabut pengelola. */
  revoked_reason?: 'survey_archived' | null;
  /** Hash token hanya untuk kontrak; tidak pernah dirender pada UI (PRD §9.1). */
  token_hash: string;
  /** Token tautan undangan aktif. Hanya tersedia bagi pengelola survei yang berhak. */
  token?: string | null;
  /** Alamat penerima bila undangan khusus diminta dikirim lewat email. */
  recipient_email?: string | null;
  /** Status terakhir antrean email undangan; null berarti tidak ada email. */
  email_status?: EmailSendStatus | null;
  email_sent_at?: string | null;
  email_error?: string | null;
}

export type LinkStatus = 'active' | 'expired' | 'closed' | 'revoked';

export interface PublicLink {
  id: string;
  survey_id: string;
  version_id: string;
  /** Token publik untuk rute /s/:token. Bukan kredensial. */
  token: string;
  url: string;
  label: string;
  status: LinkStatus;
  /** Alasan penutupan server; 'superseded' dan 'closed' dapat di-remap ke versi terbit terbaru. */
  closed_reason?: string | null;
  expires_at: string | null;
}

export interface SurveyImage {
  id: string;
  survey_id?: string;
  version_id: string;
  owner_type: 'question' | 'section' | 'survey';
  owner_key: string;
  mime_type: 'image/jpeg' | 'image/png' | 'image/webp' | 'image/gif';
  size_bytes: number;
  width: number;
  height: number;
  alt_text: string | null;
  sha256: string;
}

export type CollectionMode = 'standalone' | 'integrated';
export type IdentitySource = 'local' | 'partner';

export interface Answer {
  question_code: string;
  option_id: string | null;
  /** Nilai asli opsi, diturunkan dari konfigurasi versi. */
  value: number | null;
  /** Isian teks bebas; hanya boleh dilihat penerima berizin. */
  text: string | null;
  skipped: boolean;
}

export interface Response {
  id: string;
  version_id: string;
  survey_id: string;
  assignment_id: string | null;
  respondent_id: string;
  respondent_email: string | null;
  respondent_name: string | null;
  respondent_gender: string | null;
  respondent_age: number | null;
  collection_mode: CollectionMode;
  identity_source: IdentitySource;
  submitted_at: string;
  idempotency_key: string;
  answers: Answer[];
}

export type ConsentStatus = 'granted' | 'pending' | 'withdrawn';
/** `self_attested`: referensi diisi responden dan belum diverifikasi pengelola. */
export type GuardianEvidenceStatus = 'not_required' | 'pending' | 'self_attested' | 'verified' | 'rejected' | 'revoked';

export interface ConsentRecord {
  id: string;
  survey_id: string;
  version_id: string;
  notice_version: string;
  basis: string;
  status: ConsentStatus;
  recorded_at: string;
  /** Klik responden dipisah dari bukti verifikasi pihak berwenang (PRD §6). */
  respondent_click: boolean;
  guardian_evidence_status: GuardianEvidenceStatus;
  guardian_evidence_ref: string | null;
}

export type AuditOutcome = 'berhasil' | 'ditolak' | 'gagal' | 'dimulai';

export interface AuditLog {
  id: string;
  actor: string;
  action: string;
  object: string;
  outcome: AuditOutcome;
  at: string;
  metadata?: string | null;
}

export type Role = 'super_admin' | 'org_admin' | 'creator';
export type AccountStatus = 'active' | 'suspended';

export interface Account {
  id: string;
  display_name: string;
  role: Role;
  status: AccountStatus;
  email?: string;
  organization_id?: string | null;
  invite_onboarding_dismissed_at?: string | null;
  password_change_required?: boolean;
}

/** Profil organisasi seperti dikembalikan GET/PUT /org/profile. */
export interface OrganizationSummary {
  id: string;
  name: string;
  organization_type: OrganizationType;
  /** Field profil lengkap hanya ada pada payload bootstrap super_admin. */
  policy_url?: string;
  terms_url?: string;
  retention_days?: number | null;
  data_request_contact?: string | null;
  cross_border_transfer?: number | null;
  notice_version?: string;
  created_at?: string;
}

export interface OrgPrivacyDocument {
  id: string;
  version: number;
  kind: 'text' | 'file';
  text: string | null;
  file_name: string | null;
  file_mime: string | null;
  sha256: string;
  file_size: number | null;
  updated_at: string;
  created_by: string | null;
  file_available: boolean | null;
}

export interface OrgProfile {
  id: string;
  organization_name: string;
  organization_type: OrganizationType;
  policy_url: string;
  terms_url: string;
  retention_days: number | null;
  data_request_contact: string | null;
  cross_border_transfer: number | null;
  notice_version: string;
  privacy_document?: OrgPrivacyDocument | null;
}

export interface PublicOrgPrivacy {
  organization_id: string;
  organization_name: string;
  type: 'text' | 'file' | 'none';
  version: number | null;
  text: string | null;
  file_name: string | null;
  file_mime: string | null;
  sha256: string | null;
  file_size: number | null;
  updated_at: string | null;
  file_available: boolean | null;
  data_request_contact: string | null;
}

/** Versi notice yang sah dipilih untuk notice_version profil; teksnya tampil ke responden di formulir publik. */
export interface OrgNoticeVersion {
  version: string;
  effective_date: string;
  purpose?: string;
  data_categories?: string;
  module15_usage?: string;
  retention_text?: string;
  recipients?: string;
  contact?: string;
  rights?: string;
  child_data_text?: string;
  cross_border_text?: string;
}

/** Sembilan bagian teks versi notice baru yang dibaca responden. */
export interface OrgNoticeInput {
  purpose: string;
  data_categories: string;
  module15_usage: string;
  retention_text: string;
  recipients: string;
  contact: string;
  rights: string;
  child_data_text: string;
  cross_border_text: string;
}

/** Profil platform dipakai akun tanpa organisasi; diedit super_admin lewat /admin/platform. */
export interface PlatformProfile {
  id: string;
  organization_name: string;
  /** Seed menyimpan 'platform'; organisasi tetap memakai OrganizationType. */
  organization_type: OrganizationType | 'platform';
  policy_url: string;
  terms_url: string;
  retention_days: number | null;
  data_request_contact: string | null;
  cross_border_transfer: number | null;
  notice_version: string;
  updated_at: string;
}

export interface OrgMember {
  id: string;
  email: string;
  display_name: string;
  role: Role;
  status: AccountStatus;
  created_at: string;
}

export interface OrgInvitation {
  id: string;
  organization_id: string;
  code: string;
  created_at: string;
  expires_at: string;
  revoked_at: string | null;
  used_at: string | null;
  used_by: string | null;
  status: InvitationStatus;
}

export interface OrgAuditRow {
  id: string;
  at: string;
  actor: string;
  action: string;
  object: string;
  outcome: string;
  metadata?: string | null;
  /** true bila server mengenali aktor sebagai consumer integrasi eksternal, bukan akun anggota. */
  integration_actor?: boolean;
}

/** Bukti pendukung yang diunggah responden; diputuskan operator lewat PATCH /org/guardian-evidence/:id. */
export interface OrgGuardianEvidence {
  consent_id: string;
  survey_id: string;
  survey_title: string;
  basis: string;
  recorded_at: string;
  guardian_evidence_status: GuardianEvidenceStatus;
  guardian_evidence_ref: string | null;
  guardian_evidence_file: string | null;
  guardian_evidence_mime: string | null;
  guardian_evidence_size: number | null;
  guardian_evidence_uploaded_at: string | null;
  guardian_evidence_reviewed_by: string | null;
  guardian_evidence_reviewed_at: string | null;
  guardian_evidence_review_note: string | null;
  has_file: boolean;
}

export interface AccessGrant {
  id: string;
  account_id: string;
  survey_id: string | null;
  can_read_individual: boolean;
  can_export: boolean;
  can_read_free_text: boolean;
  purpose: string | null;
  expires_at: string | null;
}

export type IntegrationTarget = 'module_13' | 'module_15';
export type EventStatus = 'delivered' | 'pending' | 'failed';
export type IntegrationTokenStatus = 'active' | 'revoked' | 'expired';

/** Kredensial integrasi versi admin; tidak pernah memuat token mentah maupun hash token. */
export interface IntegrationTokenCredential {
  id: string;
  consumer: string;
  organization_id: string | null;
  survey_id: string | null;
  organization_name: string | null;
  survey_title: string | null;
  scope_type: 'organization' | 'survey';
  scope_id: string;
  scope_name: string;
  expires_at: string | null;
  created_at: string | null;
  revoked_at: string | null;
  status: IntegrationTokenStatus;
}

export interface IntegrationEvent {
  id: string;
  event_id: string;
  type: string;
  target: IntegrationTarget;
  status: EventStatus;
  attempts: number;
  at: string;
  simulated: boolean;
  response_id?: string | null;
  last_error?: string | null;
  payload?: string | null;
}

/** Notice yang tampil untuk satu survei; sumbernya kebijakan organisasi survei atau platform. */
export interface SurveyNotice {
  id: string;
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
  source: 'organization' | 'platform';
}

export interface Notice {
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
  synthetic_placeholder: boolean;
}
