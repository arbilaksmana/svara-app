import type {
  ConsentRecord,
  PublicContextData,
  PublicFormData,
  ReceiptData,
} from './api';
import type { DeploymentProfile, Notice, Question, QuestionOption } from './types';

export const DEMO_SURVEY_TOKEN = 'link-umum-demo';

const DEMO_PROFILE: DeploymentProfile = {
  id: 'p_demo_contoh',
  organization_name: 'Svara (Contoh Formulir)',
  organization_type: 'school',
  policy_url: '/privacy',
  terms_url: '/terms',
  retention_days: 90,
  data_request_contact: 'privasi@svara.local',
  cross_border_transfer: false,
  notice_version: '1.0',
  synthetic_placeholder: true,
};

const DEMO_NOTICE: Notice = {
  id: 'n_demo_contoh',
  profile_id: DEMO_PROFILE.id,
  version: '1.0',
  effective_date: '2026-11-01',
  purpose: 'Contoh alur responden Svara untuk memperlihatkan pengantar, persetujuan, pengisian, dan bukti pengiriman.',
  data_categories: 'Pilihan skala dan komentar singkat pada halaman contoh (tidak disimpan ke server).',
  module15_usage: 'Tidak ada pengiriman data ke layanan eksternal pada mode contoh.',
  retention_text: 'Jawaban pada mode contoh hanya berada sementara di peramban ini.',
  recipients: 'Tidak dikirim ke pembuat survei; hanya simulasi lokal.',
  contact: 'privasi@svara.local',
  rights: 'Anda dapat mencoba mengisi, meninjau, atau membatalkan kapan saja tanpa data tersimpan.',
  child_data_text: 'Mode contoh tidak mengumpulkan data pribadi maupun bukti pendukung.',
  cross_border_text: 'Tidak ada transfer data ke luar wilayah pada mode contoh.',
  synthetic_placeholder: true,
};

const DEMO_QUESTIONS: Omit<Question, 'version_id'>[] = [
  {
    id: 'q_demo_ad01',
    code: 'AD01',
    order: 1,
    type: 'likert',
    required: true,
    section: 'Pengalaman penggunaan',
    section_key: 'sec_pengalaman',
    label: 'Alur pengisian formulir terasa jelas dan mudah diikuti.',
    hint: 'Pilih satu pernyataan yang paling sesuai.',
    group_code: null,
    dimension_code: 'kejelasan',
    direction: 'positive',
    option_ids: ['o_demo_ad01_1', 'o_demo_ad01_2', 'o_demo_ad01_3', 'o_demo_ad01_4'],
  },
  {
    id: 'q_demo_ts01',
    code: 'TS01',
    order: 2,
    type: 'single_choice',
    required: true,
    section: 'Pengalaman penggunaan',
    section_key: 'sec_pengalaman',
    label: 'Perangkat apa yang Anda gunakan saat membuka contoh ini?',
    hint: null,
    group_code: null,
    dimension_code: null,
    direction: null,
    option_ids: ['o_demo_ts01_1', 'o_demo_ts01_2', 'o_demo_ts01_3'],
  },
  {
    id: 'q_demo_k02',
    code: 'K02',
    order: 3,
    type: 'short_text',
    required: false,
    section: 'Saran',
    section_key: 'sec_saran',
    label: 'Catatan atau saran singkat mengenai tampilan formulir ini',
    hint: 'Opsional. Jawaban tidak dikirim ke server.',
    group_code: null,
    dimension_code: null,
    direction: null,
    option_ids: [],
  },
];

const DEMO_OPTIONS: QuestionOption[] = [
  { id: 'o_demo_ad01_1', question_id: 'q_demo_ad01', order: 1, label: 'Sangat tidak setuju', value: 1 },
  { id: 'o_demo_ad01_2', question_id: 'q_demo_ad01', order: 2, label: '', value: 2 },
  { id: 'o_demo_ad01_3', question_id: 'q_demo_ad01', order: 3, label: '', value: 3 },
  { id: 'o_demo_ad01_4', question_id: 'q_demo_ad01', order: 4, label: 'Sangat setuju', value: 4 },
  { id: 'o_demo_ts01_1', question_id: 'q_demo_ts01', order: 1, label: 'Ponsel', value: null },
  { id: 'o_demo_ts01_2', question_id: 'q_demo_ts01', order: 2, label: 'Laptop atau desktop', value: null },
  { id: 'o_demo_ts01_3', question_id: 'q_demo_ts01', order: 3, label: 'Tablet', value: null },
];

export function isDemoSurveyToken(token: string): boolean {
  return token === DEMO_SURVEY_TOKEN;
}

export function demoPublicContext(): PublicContextData {
  return {
    kind: 'public',
    isPublicLink: true,
    state: 'active',
    canSubmit: true,
    guardianRequired: false,
    survey: {
      title: 'Contoh survei kepuasan layanan',
      purpose: 'Memperlihatkan alur responden Svara dari pengantar dan persetujuan hingga bukti pengiriman.',
      object_label: 'Layanan dan tampilan formulir',
      instructions: 'Pilih satu jawaban pada setiap pernyataan. Isian saran bersifat opsional.',
      organization_id: null,
    },
    version: {
      number: 1,
      notice_version: '1.0',
      identity_gender_enabled: false,
      identity_age_enabled: false,
    },
    consent_version: 'v_demo_contoh_1',
    questions: DEMO_QUESTIONS,
    options: DEMO_OPTIONS,
    images: [
      {
        id: 'img_demo_ad01',
        survey_id: 's_demo1',
        version_id: 'v_demo_contoh_1',
        owner_type: 'question',
        owner_key: 'AD01',
        mime_type: 'image/webp',
        size_bytes: 42000,
        width: 1200,
        height: 675,
        alt_text: 'Ilustrasi ruang belajar sebagai contoh gambar pada pertanyaan survei',
        sha256: 'demo-placeholder-image',
      },
    ],
    profile: DEMO_PROFILE,
    notice: DEMO_NOTICE,
    invitation: null,
  };
}

export function demoCreateConsent(): ConsentRecord {
  return {
    consent_id: 'demo_consent_1',
    notice_version: '1.0',
    basis: 'persetujuan_responden',
    guardian_evidence_status: 'not_required',
    recorded_at: new Date().toISOString(),
  };
}

export function demoPublicForm(consentId: string): PublicFormData {
  const context = demoPublicContext();
  return {
    ...context,
    consent: {
      consent_id: consentId || 'demo_consent_1',
      notice_version: context.version.notice_version,
      basis: 'persetujuan_responden',
      guardian_evidence_status: 'not_required',
    },
  };
}

export function demoSubmitResponse(idempotencyKey: string, responseId = 'demo_resp_1'): ReceiptData {
  return {
    response_id: responseId,
    survey_id: 's_demo1',
    version_number: 1,
    submitted_at: new Date().toISOString(),
    status: 'recorded',
    idempotency_key: idempotencyKey,
  };
}
