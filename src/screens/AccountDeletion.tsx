'use client';

import { useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { Shell } from '../components/Shell';
import { ActionLink, Banner, Button, Card } from '../components/ui';
import {
  ApiError,
  confirmAccountDeletion,
  previewAccountDeletion,
  type AccountDeletionPreview,
  type AccountDeletionResult,
} from '../lib/api';
import { ROUTES } from '../lib/routes';
import { formatCount, formatWIB } from '../lib/summary';

const MODE_LABEL: Record<AccountDeletionPreview['mode'], string> = {
  delete_now: 'hapus akun tanpa ekspor data',
  export_first: 'ekspor data, lalu hapus akun',
};

/**
 * Halaman konfirmasi dari tautan email. Token adalah bukti akses; halaman tidak memerlukan sesi.
 * Penghapusan hanya berjalan setelah pengguna mencentang pernyataan dan menekan tombol konfirmasi.
 */
export function AccountDeletionConfirmPage() {
  const searchParams = useSearchParams();
  const token = searchParams.get('token') ?? '';
  const [preview, setPreview] = useState<AccountDeletionPreview | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [understood, setUnderstood] = useState(false);
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<AccountDeletionResult | null>(null);
  const resultRef = useRef<HTMLDivElement>(null);
  const errorRef = useRef<HTMLDivElement>(null);

  // Tombol konfirmasi hilang atau nonaktif setelah ditekan, jadi fokus pindah ke hasilnya.
  useEffect(() => {
    if (result) resultRef.current?.focus();
    else if (error) errorRef.current?.focus();
  }, [result, error]);

  useEffect(() => {
    if (!token) {
      setError('Tautan konfirmasi tidak memuat token. Buka kembali tautan dari email permintaan hapus akun.');
      return;
    }
    let cancelled = false;
    setPreview(null);
    setError(null);
    void previewAccountDeletion(token)
      .then((next) => {
        if (!cancelled) setPreview(next);
      })
      .catch((cause: unknown) => {
        if (!cancelled) {
          setError(cause instanceof ApiError ? cause.message : 'Tautan konfirmasi tidak dapat diperiksa. Coba lagi.');
        }
      });
    return () => {
      cancelled = true;
    };
  }, [token]);

  const submit = () => {
    if (!preview || !understood || busy) return;
    setBusy(true);
    setError(null);
    void confirmAccountDeletion(token)
      .then((next) => setResult(next))
      .catch((cause: unknown) => {
        setError(cause instanceof ApiError ? cause.message : 'Penghapusan tidak dapat diselesaikan. Coba lagi.');
      })
      .finally(() => setBusy(false));
  };

  return (
    <Shell kind="public" title="Konfirmasi hapus akun">
      <div className="mx-auto flex w-full max-w-[640px] flex-col gap-5">
        {result ? (
          <Card>
            <div ref={resultRef} tabIndex={-1} className="outline-none">
              <Banner tone="success" title="Akun dihapus">
                Penghapusan selesai. {formatCount(result.surveys_deleted)} survei individu dan {formatCount(result.responses_deleted)} respons telah dihapus.
                {result.surveys_reassigned > 0
                  ? ` ${result.surveys_reassigned} survei organisasi dialihkan ke admin organisasi lain.`
                  : ''}
                {result.export_artifacts > 0
                  ? ` ${result.export_artifacts} tautan unduh CSV dikirim ke email Anda dan tetap berlaku sampai masa berlakunya berakhir.`
                  : ''}
              </Banner>
            </div>
            <p className="mt-4 text-body-sm text-ink-muted">
              Semua sesi akun ini sudah tidak berlaku. Riwayat audit tetap disimpan tanpa identitas akun.
            </p>
            <div className="mt-5">
              <ActionLink to={`${ROUTES.login}?akun=dihapus`}>Kembali ke halaman masuk</ActionLink>
            </div>
          </Card>
        ) : error && !preview ? (
          <Card>
            <Banner tone="danger" title="Tautan tidak berlaku">{error}</Banner>
            <p className="mt-4 text-body-sm text-ink-muted">
              Tautan konfirmasi hanya berlaku sekali dan kedaluwarsa setelah satu jam. Masuk ke akun Anda lalu minta tautan baru dari menu akun.
            </p>
            <div className="mt-5">
              <ActionLink to={ROUTES.login}>Masuk ke akun</ActionLink>
            </div>
          </Card>
        ) : !preview ? (
          <Card>
            <p className="text-body-sm text-ink-muted" role="status" aria-live="polite">Memeriksa tautan konfirmasi…</p>
          </Card>
        ) : (
          <Card>
            <h2 className="text-h3 font-bold text-ink">Hapus akun {preview.email_masked}?</h2>
            <p className="mt-2 text-body-sm text-ink-muted">
              Tautan ini berlaku sampai {formatWIB(preview.expires_at)}. Pilihan Anda: <strong>{MODE_LABEL[preview.mode]}</strong>.
            </p>

            <section aria-labelledby="confirm-impact" className="mt-4 rounded-md border border-n200 bg-n50 p-4">
              <h3 id="confirm-impact" className="text-body-sm font-bold text-ink">Dampak penghapusan</h3>
              <ul className="mt-2 flex list-disc flex-col gap-1 ps-5 text-body-sm text-ink-muted">
                <li>{formatCount(preview.summary.individual_surveys)} survei individu dan {formatCount(preview.summary.responses)} respons dihapus permanen, termasuk data respondennya.</li>
                <li>
                  {preview.summary.organization_surveys > 0
                    ? `${preview.summary.organization_surveys} survei organisasi dialihkan ke admin organisasi lain yang aktif.`
                    : 'Tidak ada survei organisasi milik akun ini.'}
                </li>
                <li>Akun, sesi, dan akses masuk dihapus. Riwayat audit tetap ada tanpa identitas akun.</li>
                {preview.mode === 'export_first' && <li>Tautan unduh CSV dikirim ke email Anda sebelum data dihapus dan tetap berlaku sekitar 30 hari.</li>}
              </ul>
            </section>

            {preview.summary.reason === 'super_admin' && (
              <div className="mt-4">
                <Banner tone="danger" title="Tidak dapat dihapus">
                  Akun super admin tidak dapat dihapus dari layanan mandiri. Hubungi operator platform.
                </Banner>
              </div>
            )}
            {preview.summary.blockers.length > 0 && (
              <div className="mt-4">
                <Banner tone="warning" title="Penghapusan belum dapat dilakukan">
                  <ul className="flex list-disc flex-col gap-1 ps-5 wrap-anywhere">
                    {preview.summary.blockers.map((blocker) => (
                      <li key={blocker.organization_id}>
                        {blocker.organization_name} belum memiliki admin organisasi lain yang aktif. Angkat admin pengganti lalu minta tautan baru.
                      </li>
                    ))}
                  </ul>
                </Banner>
              </div>
            )}

            {error && <div ref={errorRef} tabIndex={-1} className="mt-4 outline-none"><Banner tone="danger" title="Penghapusan gagal">{error}</Banner></div>}

            <label className="mt-4 flex cursor-pointer items-start gap-3 text-body-sm text-ink">
              <input
                type="checkbox"
                checked={understood}
                onChange={(event) => setUnderstood(event.target.checked)}
                className="mt-1"
                disabled={!preview.summary.can_delete || preview.summary.blockers.length > 0 || busy}
              />
              <span>Saya memahami data survei individu akan hilang permanen dan tindakan ini tidak dapat dibatalkan.</span>
            </label>

            <div className="mt-5 flex flex-col gap-2 sm:flex-row">
              <Button
                type="button"
                variant="danger"
                onClick={submit}
                loading={busy}
                disabled={!understood || !preview.summary.can_delete || preview.summary.blockers.length > 0 || busy}
              >
                Konfirmasi hapus akun
              </Button>
              <Link
                href={ROUTES.home}
                className="inline-flex min-h-[44px] items-center justify-center rounded-md px-4 text-body-sm font-semibold text-ink no-underline hover:bg-n100"
              >
                Batal
              </Link>
            </div>
          </Card>
        )}
      </div>
    </Shell>
  );
}
