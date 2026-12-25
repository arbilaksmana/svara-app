'use client';

import { useEffect, useState } from 'react';
import type { FormEvent } from 'react';
import { BusyButton } from './BusyButton';
import { Banner, PasswordInput, TextInput } from './ui';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from './ui/dialog';
import { Field } from './ui/field';
import {
  ApiError,
  getAccountDeletionSummary,
  requestAccountDeletion,
  type AccountDeletionMode,
  type AccountDeletionRequestResult,
  type AccountDeletionSummary,
} from '../lib/api';
import { formErrorFrom, messageOf, useFormError } from '../lib/form-error';
import { formatCount, formatWIB } from '../lib/summary';

const CONFIRM_WORD = 'HAPUS';

/**
 * Dialog hapus akun mandiri. Dialog hanya mengirim permintaan; penghapusan baru berjalan setelah
 * pengguna membuka tautan konfirmasi di email akun. Karena itu tidak ada tombol yang langsung
 * menghapus data dari sesi ini.
 */
export function DeleteAccountDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  const [summary, setSummary] = useState<AccountDeletionSummary | null>(null);
  const [summaryError, setSummaryError] = useState<string | null>(null);
  const [mode, setMode] = useState<AccountDeletionMode>('export_first');
  const [password, setPassword] = useState('');
  const [typed, setTyped] = useState('');
  const [error, setError] = useFormError();
  const generalError = messageOf(error, null);
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<AccountDeletionRequestResult | null>(null);

  const reset = () => {
    setSummary(null);
    setSummaryError(null);
    setMode('export_first');
    setPassword('');
    setTyped('');
    setError(null);
    setBusy(false);
    setResult(null);
  };

  const dismiss = () => {
    if (busy) return;
    reset();
    onClose();
  };

  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    setSummary(null);
    setSummaryError(null);
    setError(null);
    setResult(null);
    void getAccountDeletionSummary()
      .then((next) => {
        if (!cancelled) setSummary(next);
      })
      .catch((cause: unknown) => {
        if (!cancelled) {
          setSummaryError(cause instanceof ApiError ? cause.message : 'Ringkasan akun tidak dapat dimuat. Coba lagi.');
        }
      });
    return () => {
      cancelled = true;
    };
  }, [open, setError]);

  const blocked = Boolean(summary && (!summary.can_delete || summary.blockers.length > 0));
  const confirmMatches = typed.trim().toUpperCase() === CONFIRM_WORD;

  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setError(null);
    if (!summary || blocked) return;
    if (!confirmMatches) {
      setError({ id: 'delete-account-confirm', message: `Ketik ${CONFIRM_WORD} untuk mengonfirmasi permintaan.` });
      return;
    }
    setBusy(true);
    void requestAccountDeletion({ mode, ...(password ? { current_password: password } : {}) })
      .then((next) => {
        setResult(next);
        setBusy(false);
      })
      .catch((cause: unknown) => {
        setBusy(false);
        setError(formErrorFrom(
          cause,
          { invalid_current_password: 'delete-account-password', current_password_required: 'delete-account-password' },
          'Permintaan tidak dapat dikirim. Coba lagi.',
        ));
      });
  };

  return (
    <Dialog open={open} onOpenChange={(nextOpen) => { if (!nextOpen) dismiss(); }}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>Hapus akun</DialogTitle>
          <DialogDescription>
            Penghapusan diverifikasi lewat email. Setelah Anda mengonfirmasi tautan di email, akun dan data yang tercantum di bawah dihapus permanen.
          </DialogDescription>
        </DialogHeader>

        {result ? (
          <div className="flex flex-col gap-3">
            <Banner tone="success" title="Permintaan dikirim">
              Tautan konfirmasi dikirim ke {result.email_masked}. Buka tautan itu sebelum{' '}
              {formatWIB(result.expires_at)} untuk menyelesaikan penghapusan.
              {result.mode === 'export_first'
                ? ' Tautan unduh CSV juga dikirim ke email yang sama dan tetap berlaku setelah akun dihapus.'
                : ' Data tidak akan dikirim ke email. Bila perlu salinan, buat permintaan baru dan pilih ekspor.'}
            </Banner>
            <p className="text-body-sm text-ink-muted">
              Tidak menerima email? Periksa folder spam, lalu ulangi permintaan dari menu akun. Tautan lama otomatis dibatalkan saat permintaan baru dibuat.
            </p>
            <DialogFooter>
              <BusyButton type="button" onClick={dismiss}>Tutup</BusyButton>
            </DialogFooter>
          </div>
        ) : (
          <form className="flex flex-col gap-4" noValidate onSubmit={submit}>
            <section aria-labelledby="delete-account-impact" className="rounded-md border border-n200 bg-n50 p-3">
              <h3 id="delete-account-impact" className="text-body-sm font-bold text-ink">Yang akan terjadi</h3>
              {summaryError ? (
                <p className="mt-2 text-body-sm text-danger">{summaryError}</p>
              ) : !summary ? (
                <p className="mt-2 text-body-sm text-ink-muted" role="status" aria-live="polite">Memuat ringkasan akun…</p>
              ) : (
                <ul className="mt-2 flex list-disc flex-col gap-1 ps-5 text-body-sm text-ink-muted">
                  <li>
                    {formatCount(summary.individual_surveys)} survei individu dan {formatCount(summary.responses)} respons beserta data respondennya dihapus permanen.
                  </li>
                  <li>
                    {summary.organization_surveys > 0
                      ? `${summary.organization_surveys} survei organisasi dialihkan ke admin organisasi lain yang aktif.`
                      : 'Tidak ada survei organisasi milik akun ini.'}
                  </li>
                  <li>Riwayat audit tetap disimpan tanpa identitas akun ini.</li>
                </ul>
              )}
              {summary?.reason === 'super_admin' && (
                <p className="mt-2 text-body-sm font-bold text-danger">
                  Akun super admin tidak dapat dihapus dari layanan mandiri. Hubungi operator platform.
                </p>
              )}
              {summary && summary.blockers.length > 0 && (
                <div className="mt-3 rounded-md border border-danger-soft bg-danger-soft p-3">
                  <p className="text-body-sm font-bold text-ink">Penghapusan belum dapat dilakukan</p>
                  <ul className="mt-1 flex list-disc flex-col gap-1 ps-5 text-body-sm wrap-anywhere text-ink">
                    {summary.blockers.map((blocker) => (
                      <li key={blocker.organization_id}>
                        {blocker.organization_name} belum memiliki admin organisasi lain yang aktif.
                      </li>
                    ))}
                  </ul>
                  <p className="mt-1 text-caption text-ink-muted">
                    Angkat admin pengganti di menu Anggota organisasi, lalu buka dialog ini lagi.
                  </p>
                </div>
              )}
            </section>

            <fieldset className="flex flex-col gap-2" disabled={blocked || busy}>
              <legend className="text-body-sm font-bold text-ink">Pilihan data</legend>
              <label className="flex cursor-pointer items-start gap-3 rounded-md border border-n200 p-3">
                <input
                  type="radio"
                  name="delete-account-mode"
                  value="export_first"
                  checked={mode === 'export_first'}
                  onChange={() => setMode('export_first')}
                  className="mt-1"
                />
                <span className="flex flex-col gap-0.5">
                  <span className="text-body-sm font-bold text-ink">Ekspor data lalu hapus</span>
                  <span className="text-caption text-ink-muted">
                    Tautan unduh CSV tiap survei individu dikirim ke email Anda dan tetap berlaku sekitar 30 hari setelah akun dihapus.
                  </span>
                </span>
              </label>
              <label className="flex cursor-pointer items-start gap-3 rounded-md border border-n200 p-3">
                <input
                  type="radio"
                  name="delete-account-mode"
                  value="delete_now"
                  checked={mode === 'delete_now'}
                  onChange={() => setMode('delete_now')}
                  className="mt-1"
                />
                <span className="flex flex-col gap-0.5">
                  <span className="text-body-sm font-bold text-ink">Hapus tanpa ekspor</span>
                  <span className="text-caption text-ink-muted">
                    Data survei individu hilang permanen tanpa salinan. Tindakan ini tidak dapat dibatalkan.
                  </span>
                </span>
              </label>
            </fieldset>

            <Field
              id="delete-account-password"
              label="Kata sandi saat ini"
              hint="Wajib bila akun Anda memakai kata sandi. Abaikan bila Anda masuk lewat Google."
              error={messageOf(error, 'delete-account-password')}
            >
              {(aria) => (
                <PasswordInput
                  {...aria}
                  autoComplete="current-password"
                  value={password}
                  onChange={(event) => {
                    setPassword(event.target.value);
                    setError(null);
                  }}
                  disabled={blocked || busy}
                />
              )}
            </Field>

            <Field
              id="delete-account-confirm"
              label={`Ketik ${CONFIRM_WORD} untuk mengonfirmasi`}
              hint="Permintaan tetap perlu dibuka dari tautan email sebelum data dihapus."
              error={messageOf(error, 'delete-account-confirm')}
            >
              {(aria) => (
                <TextInput
                  {...aria}
                  autoComplete="off"
                  value={typed}
                  onChange={(event) => {
                    setTyped(event.target.value);
                    setError(null);
                  }}
                  disabled={blocked || busy}
                  placeholder={CONFIRM_WORD}
                />
              )}
            </Field>

            {generalError && <Banner tone="danger" title="Permintaan gagal dikirim">{generalError}</Banner>}

            <DialogFooter>
              <BusyButton type="button" variant="secondary" disabled={busy} onClick={dismiss}>Batal</BusyButton>
              <BusyButton type="submit" variant="destructive" loading={busy} disabled={blocked || !summary || !confirmMatches}>
                Kirim tautan konfirmasi
              </BusyButton>
            </DialogFooter>
          </form>
        )}
      </DialogContent>
    </Dialog>
  );
}
