'use client';

import { useEffect, useMemo, useState } from 'react';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from './ui/dialog';
import { Banner, Button, Checkbox } from './ui';
import {
  publicContext,
  publicForm,
  createConsent,
  submitResponse,
  publicSurveyImageUrl,
  type PublicFormData,
  type AnswerPayload,
} from '../lib/api';
import { validateIdentity, identityPayload, type IdentityDraft, type IdentityErrors } from '../lib/respondent-identity';
import { RespondentIdentity } from './RespondentIdentity';
import { ROUTES } from '../lib/routes';
import {
  CONSENT_MAIN_LABEL,
  QuestionField,
  RespondentNoticeSection,
  consentEligibilityLabel,
  privacyRouteForContext,
} from '../screens/Respondent';

type Phase = 'loading' | 'consent' | 'form' | 'fallback' | 'done';

/**
 * Popup survei kepuasan platform di halaman bukti pengiriman. Mengikuti alur responden yang
 * sebenarnya dalam bentuk ringkas: pertanyaan publik memang tidak pernah dibocorkan sebelum
 * persetujuan tercatat, jadi langkah pertama adalah pemberitahuan + persetujuan, langkah kedua
 * formulirnya. Bila survei menuntut langkah yang tidak masuk akal di dalam modal (unggah bukti
 * persetujuan) atau tidak dapat dimuat, popup jujur menawarkan membuka formulir di tab baru.
 * Tidak pernah memaksa: selalu ada Lewati dan tombol tutup.
 */
export function FeedbackPopup({ token, open, onClose }: { token: string; open: boolean; onClose: () => void }) {
  const [phase, setPhase] = useState<Phase>('loading');
  const [ctx, setCtx] = useState<PublicFormData | null>(null);
  const [consentId, setConsentId] = useState<string | null>(null);
  const [eligibility, setEligibility] = useState(false);
  const [consent, setConsent] = useState(false);
  const [identity, setIdentity] = useState<IdentityDraft>({ name: '', email: '', gender: '', age: '' });
  const [identityErrors, setIdentityErrors] = useState<IdentityErrors>({});
  const [values, setValues] = useState<Record<string, { optionId: string | null; text: string }>>({});
  const [checked, setChecked] = useState(false);
  const [busy, setBusy] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const idempotencyKey = useMemo(() => (typeof crypto !== 'undefined' ? crypto.randomUUID() : ''), []);

  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    setPhase('loading');
    void publicContext(token)
      .then((data) => {
        if (cancelled) return;
        if (data.state !== 'active' || !data.canSubmit || data.guardianRequired) {
          setPhase('fallback');
          return;
        }
        setCtx(data as PublicFormData);
        setPhase('consent');
      })
      .catch(() => {
        if (!cancelled) setPhase('fallback');
      });
    return () => {
      cancelled = true;
    };
  }, [open, token]);

  const questions = ctx?.questions ?? [];
  const emptyCount = questions.filter((q) => {
    if (!q.required) return false;
    const value = values[q.code];
    return q.type === 'short_text' ? !value?.text?.trim() : !value?.optionId;
  }).length;

  const setOption = (code: string, optionId: string | null) => {
    setValues((current) => ({ ...current, [code]: { optionId, text: current[code]?.text ?? '' } }));
  };
  const setText = (code: string, text: string) => {
    setValues((current) => ({ ...current, [code]: { optionId: current[code]?.optionId ?? null, text } }));
  };

  const onConsent = () => {
    if (!ctx || !eligibility || !consent) return;
    setBusy(true);
    setSubmitError(null);
    void createConsent(token, ctx.consent_version, null)
      .then((record) => {
        setConsentId(record.consent_id);
        return publicForm(token, record.consent_id, 'form');
      })
      .then((form) => {
        setCtx(form);
        setPhase('form');
        setBusy(false);
      })
      .catch(() => {
        setSubmitError('Formulir gagal dimuat. Periksa koneksi Anda, lalu coba lagi.');
        setBusy(false);
      });
  };

  const onSubmit = () => {
    if (!ctx || !consentId) return;
    const errors = validateIdentity(identity, ctx.version);
    setIdentityErrors(errors);
    setChecked(true);
    if (Object.keys(errors).length > 0 || emptyCount > 0) return;
    setBusy(true);
    setSubmitError(null);
    const answers: AnswerPayload[] = questions.flatMap((q): AnswerPayload[] => {
      const value = values[q.code];
      if (q.type === 'short_text') {
        return value?.text?.trim() ? [{ question_code: q.code, text: value.text.trim() }] : [];
      }
      return value?.optionId ? [{ question_code: q.code, option_id: value.optionId }] : [];
    });
    void submitResponse(token, idempotencyKey, consentId, answers, identityPayload(identity, ctx.version), ctx.consent_version)
      .then(() => setPhase('done'))
      .catch(() => {
        setSubmitError('Penilaian gagal terkirim. Periksa koneksi Anda, lalu coba lagi.');
        setBusy(false);
      });
  };

  return (
    <Dialog open={open} onOpenChange={(next) => { if (!next) onClose(); }}>
      <DialogContent className="flex max-h-[85vh] flex-col gap-0 overflow-hidden p-0 sm:max-w-xl">
        <DialogHeader className="border-b border-n200 px-5 py-4 pe-14 sm:px-6">
          <DialogTitle>Survei kepuasan singkat</DialogTitle>
          <DialogDescription>
            Jawaban Anda sudah tersimpan. Bantu kami menilai kemudahan memakai Svara — sukarela dan bisa dilewati.
          </DialogDescription>
        </DialogHeader>
        <div className="min-h-0 flex-1 overflow-y-auto px-5 py-4 sm:px-6">
          {phase === 'loading' && (
            <p role="status" className="py-8 text-center text-body-sm text-ink-muted">Memuat survei…</p>
          )}
          {phase === 'fallback' && (
            <div className="flex flex-col gap-4 py-2">
              <p className="text-body-sm text-ink">
                Survei kepuasan dibuka di halaman tersendiri. Isi kapan saja lewat tombol di bawah ini.
              </p>
              <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
                <Button
                  weight="medium"
                  className="px-4 text-body-sm"
                  onClick={() => window.open(ROUTES.respondentIntro(token), '_blank', 'noopener')}
                >
                  Buka survei kepuasan
                </Button>
                <Button variant="ghost" weight="medium" className="px-4 text-body-sm" onClick={onClose}>
                  Lewati
                </Button>
              </div>
            </div>
          )}
          {phase === 'done' && (
            <div className="flex flex-col gap-4 py-2">
              <Banner tone="success" title="Terima kasih">Penilaian Anda tersimpan dan sangat membantu kami.</Banner>
              <div>
                <Button weight="medium" className="px-4 text-body-sm" onClick={onClose}>
                  Kembali ke bukti pengiriman
                </Button>
              </div>
            </div>
          )}
          {phase === 'consent' && ctx && (
            <div className="flex flex-col gap-5">
              <RespondentNoticeSection
                notice={ctx.notice}
                contact={null}
                privacyHref={privacyRouteForContext(ctx)}
                identity={ctx.version}
              />
              <section aria-label="Persetujuan" className="flex flex-col gap-1">
                <Checkbox
                  id="feedback-consent-eligibility"
                  label={consentEligibilityLabel(false)}
                  checked={eligibility}
                  onChange={setEligibility}
                />
                <Checkbox
                  id="feedback-consent-main"
                  label={CONSENT_MAIN_LABEL}
                  checked={consent}
                  onChange={setConsent}
                />
              </section>
              <div className="flex flex-col gap-3 border-t border-n200 pt-4">
                {submitError && <Banner tone="danger" title="Persetujuan gagal">{submitError}</Banner>}
                <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-end">
                  <Button variant="ghost" weight="medium" className="px-4 text-body-sm" onClick={onClose} disabled={busy}>
                    Lewati
                  </Button>
                  <Button
                    weight="medium"
                    className="px-4 text-body-sm"
                    disabled={!eligibility || !consent}
                    loading={busy}
                    onClick={onConsent}
                  >
                    Lanjut mengisi
                  </Button>
                </div>
              </div>
            </div>
          )}
          {phase === 'form' && ctx && (
            <div className="flex flex-col gap-5">
              <RespondentIdentity
                id="feedback"
                fields={ctx.version}
                value={identity}
                errors={identityErrors}
                onChange={(key, next) => setIdentity((current) => ({ ...current, [key]: next }))}
                onBlur={() => setIdentityErrors(validateIdentity(identity, ctx.version))}
              />
              <div className="flex flex-col gap-4">
                {questions.map((q) => {
                  const image = ctx.images?.find((item) => item.owner_type === 'question' && item.owner_key === q.code);
                  return (
                    <QuestionField
                      key={q.id}
                      q={q}
                      token={`feedback-${token}`}
                      value={values[q.code] ?? { optionId: null, text: '' }}
                      setOption={(code, optionId) => setOption(code, optionId)}
                      setText={(code, text) => setText(code, text)}
                      highlightEmpty={checked}
                      options={ctx.options.filter((option) => option.question_id === q.id).sort((a, b) => a.order - b.order)}
                      image={image}
                      imageSrc={image ? publicSurveyImageUrl(token, image.id) : undefined}
                    />
                  );
                })}
              </div>
              <div className="flex flex-col gap-3 border-t border-n200 pt-4">
                {submitError && <Banner tone="danger" title="Pengiriman gagal">{submitError}</Banner>}
                {checked && emptyCount > 0 && (
                  <p role="status" className="text-caption font-bold text-danger">
                    {emptyCount} pertanyaan wajib belum dijawab.
                  </p>
                )}
                <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-end">
                  <Button variant="ghost" weight="medium" className="px-4 text-body-sm" onClick={onClose} disabled={busy}>
                    Lewati
                  </Button>
                  <Button
                    weight="medium"
                    className="px-4 text-body-sm"
                    loading={busy}
                    onClick={onSubmit}
                  >
                    Kirim penilaian
                  </Button>
                </div>
              </div>
            </div>
          )}
        </div>
      </DialogContent>
    </Dialog>
  );
}
