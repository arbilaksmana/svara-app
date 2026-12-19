'use client';

import { useId, useState } from 'react';
import type { FormEvent, ReactNode } from 'react';
import type { ImportUploadKind } from '../../server/import-instrument/types';
import { BusyButton } from '../components/BusyButton';
import { Button } from '../components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogTrigger } from '../components/ui/dialog';
import { Input } from '../components/ui/input';
import { Label } from '../components/ui/label';
import { Textarea } from '../components/ui/textarea';
import { proposeSurveyImport, type SurveyScope } from '../lib/api';
import { importReviewInput } from '../lib/import-review';
import { createImportedDraft } from '../lib/store';
import { prepareImportedDraft } from './creator-import-draft';

const FILE_LIMIT = 5_000_000;
const TEXT_LIMIT = 200_000;
const FILE_FORMATS = new Map<string, Exclude<ImportUploadKind, 'text'>>([
  ['docx', 'docx'], ['pdf', 'pdf'], ['xlsx', 'xlsx'], ['ods', 'ods'], ['csv', 'csv'], ['odt', 'odt'],
  ['pptx', 'pptx'], ['rtf', 'rtf'], ['html', 'html'], ['htm', 'html'], ['md', 'md'], ['markdown', 'md'],
  ['doc', 'doc'], ['xls', 'xls'], ['ppt', 'ppt'],
]);
const FILE_ACCEPT = [...FILE_FORMATS.keys()].map((extension) => `.${extension}`).join(',');

function Field({ label, children }: { label: string; children: ReactNode }) {
  return <Label className="flex min-w-0 flex-col items-start gap-2">{label}{children}</Label>;
}

export function CreatorInstrumentImport({ scope, disabled, onCreated }: {
  scope: SurveyScope;
  disabled: boolean;
  onCreated: (id: string, pendingCount: number) => void;
}) {
  const id = useId();
  const [open, setOpen] = useState(false);
  const [source, setSource] = useState<'file' | 'text'>('file');
  const [file, setFile] = useState<File | null>(null);
  const [text, setText] = useState('');
  const [draftScope, setDraftScope] = useState<SurveyScope>(scope);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  function reset() {
    setSource('file');
    setFile(null);
    setText('');
    setError('');
  }

  async function read(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    setError('');
    const extension = file?.name.toLowerCase().match(/\.([^.]+)$/u)?.[1] ?? '';
    const format = FILE_FORMATS.get(extension);
    if (source === 'file' && !file) return setError('Pilih berkas instrumen terlebih dahulu.');
    if (source === 'file' && !format) return setError('Pilih salah satu format dokumen yang tercantum, atau tempelkan teks.');
    if (source === 'file' && file && file.size > FILE_LIMIT) return setError('Gunakan berkas maksimal 5 MB atau tempelkan teks.');
    if (source === 'text' && !text.trim()) return setError('Tempelkan teks instrumen terlebih dahulu.');
    setBusy(true);
    let fallback = 'Instrumen tidak dapat dibaca. Gunakan sumber lain atau coba lagi.';
    try {
      const proposal = source === 'file' && file && format
        ? await proposeSurveyImport(format, file)
        : await proposeSurveyImport('text', text);
      const { draft, pending } = prepareImportedDraft(proposal);
      fallback = 'Draf tidak dapat dibuat. Periksa koneksi lalu coba lagi.';
      const detail = await createImportedDraft(draftScope, draft, importReviewInput(draft, pending));
      setOpen(false);
      reset();
      onCreated(detail.survey.id, pending.length);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : fallback);
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog open={open} onOpenChange={(next) => {
      if (busy) return;
      setOpen(next);
      if (next) setDraftScope(scope);
      else reset();
    }}>
      <DialogTrigger asChild><Button type="button" variant="outline" disabled={disabled}>Impor instrumen</Button></DialogTrigger>
      <DialogContent className="max-h-[calc(100dvh-2rem)] grid-rows-[auto_minmax(0,1fr)] gap-0 overflow-hidden p-0 motion-reduce:animate-none">
        <DialogHeader className="gap-1.5 border-b py-3 ps-4 pe-14 text-start sm:py-4 sm:ps-6">
          <DialogTitle className="leading-snug">Impor pertanyaan</DialogTitle>
          <DialogDescription>
            Hasil impor langsung dibuka di halaman Susun sebagai draf. Survei tidak diterbitkan.
          </DialogDescription>
        </DialogHeader>
        <form onSubmit={read} aria-busy={busy} className="grid min-h-0 gap-4 overflow-y-auto overscroll-contain p-4 sm:p-6">
          <fieldset disabled={busy} className="grid gap-3">
            <legend className="sr-only">Sumber instrumen</legend>
            <div className="flex flex-wrap gap-4">
              <Label><input type="radio" name={`${id}-source`} checked={source === 'file'} onChange={() => { setSource('file'); setError(''); }} /> Unggah berkas</Label>
              <Label><input type="radio" name={`${id}-source`} checked={source === 'text'} onChange={() => { setSource('text'); setError(''); }} /> Tempel teks</Label>
            </div>
            {source === 'file' ? (
              <>
                <Field label="Berkas instrumen"><Input type="file" accept={FILE_ACCEPT} aria-describedby={`${id}-format`}
                  onChange={(event) => setFile(event.target.files?.[0] ?? null)} /></Field>
                <p id={`${id}-format`} className="text-sm text-muted-foreground">DOCX, PDF berisi teks, XLSX, ODS, CSV, ODT, PPTX, RTF, HTML, atau Markdown. Maksimal 5 MB. Untuk hasil pindai, unggah dokumen Word atau PDF aslinya.</p>
                <a href="/api/v1/survey-import/template.xlsx" download className="w-fit text-sm font-medium underline underline-offset-4">Unduh template Excel Svara</a>
              </>
            ) : <Field label="Teks instrumen"><Textarea rows={8} maxLength={TEXT_LIMIT} value={text} onChange={(event) => setText(event.target.value)} /></Field>}
          <p className="text-sm text-muted-foreground">Berkas tidak disimpan. Cuplikan yang perlu diperiksa disimpan di draf dan hanya terlihat oleh pengelola survei. Hapus identitas atau jawaban yang tidak diperlukan sebelum mengimpor.</p>
          </fieldset>
          <p role="alert" className="text-sm text-destructive empty:hidden">{error}</p>
          <BusyButton type="submit" className="justify-self-end" disabled={busy} loading={busy}>
            {busy ? 'Mengimpor pertanyaan' : 'Impor dan buka Susun'}
          </BusyButton>
        </form>
      </DialogContent>
    </Dialog>
  );
}
