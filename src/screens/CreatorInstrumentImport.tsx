'use client';

import { useEffect, useId, useRef, useState } from 'react';
import type { FormEvent } from 'react';
import { X } from 'runeicons-react/icons/X';
import { IMPORT_FILE_MAX_BYTES, IMPORT_TEXT_MAX_CHARS, type ImportUploadKind } from '../../server/import-instrument/types';
import { BusyButton } from '../components/BusyButton';
import { Button } from '../components/ui/button';
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogTrigger } from '../components/ui/dialog';
import { Label } from '../components/ui/label';
import { Textarea } from '../components/ui/textarea';
import { proposeSurveyImport, type SurveyScope } from '../lib/api';
import { importReviewInput } from '../lib/import-review';
import { createImportedDraft } from '../lib/store';
import { prepareImportedDraft } from './creator-import-draft';

const TEXT_LIMIT_LABEL = IMPORT_TEXT_MAX_CHARS.toLocaleString('id-ID');
const FILE_FORMATS = new Map<string, Exclude<ImportUploadKind, 'text'>>([
  ['docx', 'docx'], ['pdf', 'pdf'], ['xlsx', 'xlsx'], ['ods', 'ods'], ['csv', 'csv'], ['odt', 'odt'],
  ['pptx', 'pptx'], ['rtf', 'rtf'], ['html', 'html'], ['htm', 'html'], ['md', 'md'], ['markdown', 'md'],
  ['doc', 'doc'], ['xls', 'xls'], ['ppt', 'ppt'],
]);
const FILE_ACCEPT = [...FILE_FORMATS.keys()].map((extension) => `.${extension}`).join(',');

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
  const [error, setError] = useState<{ message: string; field: boolean } | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const textRef = useRef<HTMLTextAreaElement>(null);
  const submitRef = useRef<HTMLButtonElement>(null);
  const fieldInvalid = error?.field || undefined;
  const fieldDescription = `${id}-help${fieldInvalid ? ` ${id}-error` : ''}`;

  useEffect(() => {
    if (!busy && error?.field) (source === 'file' ? fileRef.current : textRef.current)?.focus();
  }, [busy, error, source]);

  function changeSource(next: typeof source) {
    setSource(next);
    setFile(null);
    setError(null);
  }

  function reset() {
    changeSource('file');
    setText('');
  }

  async function read(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    setError(null);
    const reject = (message: string) => setError({ message, field: true });
    const extension = file?.name.toLowerCase().match(/\.([^.]+)$/u)?.[1] ?? '';
    const format = FILE_FORMATS.get(extension);
    if (source === 'file' && !file) return reject('Pilih berkas instrumen terlebih dahulu.');
    if (source === 'file' && !format) return reject('Pilih berkas dengan jenis yang tercantum, atau tempelkan teks.');
    if (source === 'file' && file && file.size > IMPORT_FILE_MAX_BYTES) return reject('Gunakan berkas maksimal 5 MB atau tempelkan teks.');
    if (source === 'text' && text.length > IMPORT_TEXT_MAX_CHARS) {
      return reject(`Teks instrumen melebihi ${TEXT_LIMIT_LABEL} karakter. Bagi teks menjadi beberapa bagian, lalu impor satu per satu.`);
    }
    if (source === 'text' && !text.trim()) return reject('Tempelkan teks instrumen terlebih dahulu.');
    submitRef.current?.focus();
    setBusy(true);
    let readingSource = true;
    let fallback = 'Instrumen tidak dapat dibaca. Gunakan sumber lain atau coba lagi.';
    try {
      const proposal = source === 'file' && file && format
        ? await proposeSurveyImport(format, file)
        : await proposeSurveyImport('text', text);
      const { draft, pending } = prepareImportedDraft(proposal);
      readingSource = false;
      fallback = 'Draf tidak dapat dibuat. Periksa koneksi lalu coba lagi.';
      const detail = await createImportedDraft(draftScope, draft, importReviewInput(draft, pending));
      setOpen(false);
      reset();
      onCreated(detail.survey.id, pending.length);
    } catch (cause) {
      setError({ message: cause instanceof Error ? cause.message : fallback, field: readingSource });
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
      <DialogContent showCloseButton={false} onEscapeKeyDown={(event) => { if (busy) event.preventDefault(); }}
        onInteractOutside={(event) => { if (busy) event.preventDefault(); }}
        className="max-h-[calc(100dvh-2rem)] grid-rows-[auto_minmax(0,1fr)] gap-0 overflow-hidden p-0 motion-reduce:animate-none">
        <DialogHeader className="gap-1.5 border-b py-3 ps-4 pe-14 text-start sm:py-4 sm:ps-6">
          <DialogTitle className="leading-snug">Impor instrumen</DialogTitle>
          <DialogDescription>
            Hasil impor langsung dibuka di halaman Susun sebagai draf. Survei tidak diterbitkan.
          </DialogDescription>
          <p role="status" className={busy ? 'text-sm text-muted-foreground' : 'sr-only'}>
            {busy ? 'Sedang mengimpor instrumen. Dialog dapat ditutup setelah proses selesai.' : ''}
          </p>
        </DialogHeader>
        <form onSubmit={read} aria-busy={busy} className="grid min-h-0 gap-4 overflow-y-auto overscroll-contain p-4 sm:p-6">
          <fieldset disabled={busy} className="grid gap-3">
            <legend className="sr-only">Sumber instrumen</legend>
            <div className="flex flex-wrap gap-x-4">
              <Label className="min-h-11"><input type="radio" name={`${id}-source`} checked={source === 'file'} onChange={() => changeSource('file')} /> Unggah berkas</Label>
              <Label className="min-h-11"><input type="radio" name={`${id}-source`} checked={source === 'text'} onChange={() => changeSource('text')} /> Tempel teks</Label>
            </div>
            {source === 'file' ? (
              <>
                <Label htmlFor={`${id}-file`}>Berkas instrumen</Label>
                <div className="relative flex min-h-11 min-w-0 flex-wrap items-center gap-x-3 rounded-md border border-input px-3 py-2 text-sm focus-within:ring-[3px] focus-within:ring-ring/50 aria-invalid:border-destructive" aria-invalid={fieldInvalid}>
                  <input ref={fileRef} id={`${id}-file`} type="file" accept={FILE_ACCEPT}
                    className="absolute inset-0 size-full cursor-pointer opacity-0"
                    aria-invalid={fieldInvalid} aria-describedby={`${fieldDescription} ${id}-file-name`}
                    onChange={(event) => { setFile(event.target.files?.[0] ?? null); setError(null); }} />
                  <span aria-hidden="true" className="font-medium text-primary">Pilih berkas</span>
                  <span id={`${id}-file-name`} className="min-w-0 wrap-anywhere">{file?.name ?? 'Belum ada berkas dipilih'}</span>
                </div>
                <p id={`${id}-help`} className="text-sm text-muted-foreground">DOCX, PDF berisi teks, XLSX, ODS, CSV, ODT, PPTX, RTF, HTML, atau Markdown. Maksimal 5 MB. Untuk hasil pindai, unggah dokumen Word atau PDF yang teksnya bisa disalin, atau tempelkan teks.</p>
                <a href="/api/v1/survey-import/template.xlsx" download className="inline-flex min-h-11 w-fit items-center text-sm font-medium underline underline-offset-4">Unduh template Excel Svara</a>
              </>
            ) : (
              <>
                <Label htmlFor={`${id}-text`}>Teks instrumen</Label>
                <p id={`${id}-help`} className="text-sm text-muted-foreground">Maksimal {TEXT_LIMIT_LABEL} karakter. Bagi teks jika melebihi batas.</p>
                <Textarea ref={textRef} id={`${id}-text`} rows={8} value={text} aria-invalid={fieldInvalid} aria-describedby={fieldDescription}
                  onChange={(event) => { setText(event.target.value); setError(null); }} />
              </>
            )}
          <p className="text-sm text-muted-foreground">Berkas tidak disimpan. Cuplikan yang perlu diperiksa disimpan di draf dan hanya terlihat oleh pengelola survei. Hapus identitas atau jawaban yang tidak diperlukan sebelum mengimpor.</p>
          </fieldset>
          <p id={`${id}-error`} role="alert" className={error ? 'text-sm text-destructive' : 'sr-only'}>{error?.message}</p>
          <BusyButton ref={submitRef} type="submit" className="justify-self-end aria-disabled:opacity-70" disabled={false} aria-disabled={busy} loading={busy}>
            {busy ? 'Mengimpor instrumen' : 'Impor dan buka Susun'}
          </BusyButton>
        </form>
        <DialogClose asChild>
          <Button type="button" variant="ghost" size="icon" className="absolute end-2 top-2 text-muted-foreground" disabled={busy} aria-label="Tutup">
            <X aria-hidden="true" />
          </Button>
        </DialogClose>
      </DialogContent>
    </Dialog>
  );
}
