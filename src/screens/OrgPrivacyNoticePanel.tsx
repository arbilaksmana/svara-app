'use client';

import { useEffect, useRef, useState } from 'react';
import { BusyButton } from '../components/BusyButton';
import { useToast } from '../components/Toast';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '../components/ui/card';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '../components/ui/dialog';
import { Field } from '../components/ui/field';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '../components/ui/select';
import { Textarea } from '../components/ui/textarea';
import {
  clearOrgPrivacy,
  createOrgNotice,
  orgPrivacyFileUrl,
  saveOrgPrivacyText,
  uploadOrgPrivacyFile,
} from '../lib/api';
import type { OrgNoticeInput, OrgNoticeVersion, OrgProfile } from '../lib/types';
import { formatWIB } from '../lib/summary';

const NOTICE_FIELDS: Array<{ key: keyof OrgNoticeInput; label: string }> = [
  { key: 'purpose', label: 'Tujuan pemrosesan' },
  { key: 'data_categories', label: 'Kategori data' },
  { key: 'module15_usage', label: 'Penggunaan Modul 15' },
  { key: 'retention_text', label: 'Retensi' },
  { key: 'recipients', label: 'Penerima data' },
  { key: 'contact', label: 'Kontak' },
  { key: 'rights', label: 'Hak responden' },
  { key: 'child_data_text', label: 'Data anak' },
  { key: 'cross_border_text', label: 'Transfer lintas negara' },
];

function noticeDraftFrom(version: OrgNoticeVersion | undefined): OrgNoticeInput {
  return Object.fromEntries(
    NOTICE_FIELDS.map(({ key }) => [key, version?.[key] ?? '']),
  ) as unknown as OrgNoticeInput;
}

/** Dokumen privasi organisasi dan pratinjau/penerbitan notice. Versi lama tidak pernah diedit. */
export function OrgPrivacyNoticePanel({
  profile,
  notices,
  reload,
}: {
  profile: OrgProfile;
  notices: OrgNoticeVersion[];
  reload: () => Promise<unknown>;
}) {
  const notify = useToast();
  const fileInput = useRef<HTMLInputElement>(null);
  const [text, setText] = useState(profile.privacy_document?.kind === 'text' ? profile.privacy_document.text ?? '' : '');
  const [busy, setBusy] = useState<string | null>(null);
  const [selectedNotice, setSelectedNotice] = useState(profile.notice_version);
  const [publishOpen, setPublishOpen] = useState(false);
  const [noticeDraft, setNoticeDraft] = useState<OrgNoticeInput>(() => noticeDraftFrom(notices.find((row) => row.version === profile.notice_version)));

  useEffect(() => {
    setText(profile.privacy_document?.kind === 'text' ? profile.privacy_document.text ?? '' : '');
    setSelectedNotice(profile.notice_version);
  }, [profile]);

  const document = profile.privacy_document ?? null;
  const notice = notices.find((row) => row.version === selectedNotice) ?? notices.find((row) => row.version === profile.notice_version);

  const run = (key: string, action: Promise<unknown>, success: string) => {
    setBusy(key);
    void action
      .then(() => reload())
      .then(() => notify(success))
      .catch((error: unknown) => notify(error instanceof Error ? error.message : 'Perubahan gagal disimpan.', 'danger'))
      .finally(() => setBusy(null));
  };

  const upload = (file: File | undefined) => {
    if (!file) return;
    if (file.type !== 'application/pdf') {
      notify('Pilih berkas PDF.', 'danger');
      return;
    }
    run('file', uploadOrgPrivacyFile(file), 'Dokumen privasi PDF disimpan sebagai versi baru.');
    if (fileInput.current) fileInput.current.value = '';
  };

  const publish = () => {
    const missing = NOTICE_FIELDS.find(({ key }) => !noticeDraft[key].trim());
    if (missing) {
      notify(`${missing.label} wajib diisi.`, 'danger');
      return;
    }
    setBusy('publish');
    void createOrgNotice(noticeDraft)
      .then(async ({ notice: created }) => {
        setPublishOpen(false);
        await reload();
        notify(`Versi notice ${created.version} diterbitkan dan langsung aktif.`);
      })
      .catch((error: unknown) => notify(error instanceof Error ? error.message : 'Versi notice gagal diterbitkan.', 'danger'))
      .finally(() => setBusy(null));
  };

  return (
    <>
      <Card>
        <CardHeader>
          <CardTitle>Dokumen privasi organisasi</CardTitle>
          <CardDescription>
            Dokumen ini menggantikan kebijakan platform pada tautan privasi survei organisasi. Setiap kali disimpan, versi baru dibuat dan waktunya dicatat.
          </CardDescription>
        </CardHeader>
        <CardContent className="flex flex-col gap-4">
          {document ? (
            <div className="rounded-md border border-border px-3 py-2 text-body-sm">
              <p>
                Versi {document.version} · {document.kind === 'file' ? 'PDF' : 'Teks'} · diperbarui {formatWIB(document.updated_at)}
              </p>
              <p className="mt-1 break-all text-caption text-muted-foreground">SHA-256 {document.sha256}</p>
              {document.kind === 'file' && (
                <p className="mt-1 text-caption text-muted-foreground">
                  {document.file_name ?? 'Dokumen PDF'} {document.file_available === false ? '— berkas tidak ditemukan di penyimpanan' : ''}
                </p>
              )}
            </div>
          ) : (
            <p className="text-body-sm text-muted-foreground">Belum ada dokumen organisasi; responden melihat kebijakan platform.</p>
          )}
          {document?.kind === 'file' && (
            <div>
              <a className="text-body-sm font-medium text-primary underline underline-offset-4" href={orgPrivacyFileUrl()} target="_blank" rel="noreferrer">
                Buka PDF aktif di tab baru
              </a>
            </div>
          )}
          <Field id="org-privacy-text" label="Teks kebijakan privasi" hint="Maksimal 20.000 karakter. Menyimpan teks menggantikan dokumen aktif sebagai versi baru; versi lama tetap tercatat.">
            {(aria) => <Textarea {...aria} rows={7} maxLength={20000} value={text} onChange={(event) => setText(event.target.value)} />}
          </Field>
          <div className="flex flex-wrap gap-2">
            <BusyButton loading={busy === 'text'} disabled={!text.trim() || busy !== null} onClick={() => run('text', saveOrgPrivacyText(text), 'Dokumen privasi teks disimpan sebagai versi baru.')}>
              Simpan teks
            </BusyButton>
            <BusyButton variant="outline" loading={busy === 'file'} disabled={busy !== null} onClick={() => fileInput.current?.click()}>
              Unggah PDF
            </BusyButton>
            {document && (
              <BusyButton variant="destructive" loading={busy === 'clear'} disabled={busy !== null} onClick={() => run('clear', clearOrgPrivacy(), 'Dokumen privasi organisasi dihapus; kebijakan platform kembali dipakai.')}>
                Hapus dokumen
              </BusyButton>
            )}
          </div>
          <input ref={fileInput} type="file" accept="application/pdf,.pdf" className="hidden" aria-label="Berkas PDF kebijakan privasi" onChange={(event) => upload(event.target.files?.[0])} />
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Pratinjau pemberitahuan responden</CardTitle>
          <CardDescription>
            Baca teks versi notice persis seperti yang tampil ke responden. Versi yang sudah dibuat immutable; perubahan diterbitkan sebagai versi baru.
          </CardDescription>
        </CardHeader>
        <CardContent className="flex flex-col gap-4">
          <Field id="org-notice-preview" label="Versi yang dipratinjau">
            {(aria) => (
              <Select value={selectedNotice} onValueChange={setSelectedNotice}>
                <SelectTrigger {...aria} aria-label="Versi yang dipratinjau" className="h-11 w-full">
                  <SelectValue>{`Versi ${selectedNotice}`}</SelectValue>
                </SelectTrigger>
                <SelectContent>
                  {notices.map((row) => <SelectItem key={row.version} value={row.version}>Versi {row.version}</SelectItem>)}
                </SelectContent>
              </Select>
            )}
          </Field>
          {notice ? (
            <dl className="grid gap-3 md:grid-cols-2">
              {NOTICE_FIELDS.map(({ key, label }) => (
                <div key={key} className="rounded-md border border-border px-3 py-2">
                  <dt className="text-caption font-medium text-muted-foreground">{label}</dt>
                  <dd className="mt-1 whitespace-pre-wrap text-body-sm">{notice[key] || '—'}</dd>
                </div>
              ))}
            </dl>
          ) : <p className="text-body-sm text-muted-foreground">Belum ada versi notice organisasi.</p>}
          <div>
            <BusyButton
              variant="outline"
              onClick={() => {
                setNoticeDraft(noticeDraftFrom(notice));
                setPublishOpen(true);
              }}
            >
              Buat versi notice baru
            </BusyButton>
          </div>
        </CardContent>
      </Card>

      <Dialog open={publishOpen} onOpenChange={setPublishOpen}>
        <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-3xl">
          <DialogHeader>
            <DialogTitle>Buat versi notice baru</DialogTitle>
            <DialogDescription>
              Versi baru langsung aktif. Draf survei tanpa jawaban mengikutinya; versi yang sudah disetujui responden tetap terkunci.
            </DialogDescription>
          </DialogHeader>
          <div className="grid gap-4 md:grid-cols-2">
            {NOTICE_FIELDS.map(({ key, label }) => (
              <Field key={key} id={`notice-${key}`} label={label} required>
                {(aria) => <Textarea {...aria} rows={3} value={noticeDraft[key]} onChange={(event) => setNoticeDraft((current) => ({ ...current, [key]: event.target.value }))} />}
              </Field>
            ))}
          </div>
          <DialogFooter>
            <BusyButton variant="outline" onClick={() => setPublishOpen(false)}>Batal</BusyButton>
            <BusyButton loading={busy === 'publish'} onClick={publish}>Terbitkan versi baru</BusyButton>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}
