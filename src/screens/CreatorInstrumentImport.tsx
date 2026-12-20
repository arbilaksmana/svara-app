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
import { createAndOpenImportedDraft, type ImportedDraftNavigation } from './creator-import-draft';

const TEXT_LIMIT_LABEL = IMPORT_TEXT_MAX_CHARS.toLocaleString('id-ID');
const FILE_FORMATS = new Map<string, Exclude<ImportUploadKind, 'text'>>([
  ['docx', 'docx'], ['pdf', 'pdf'], ['xlsx', 'xlsx'], ['ods', 'ods'], ['csv', 'csv'], ['odt', 'odt'],
  ['pptx', 'pptx'], ['rtf', 'rtf'], ['html', 'html'], ['htm', 'html'], ['md', 'md'], ['markdown', 'md'],
  ['doc', 'doc'], ['xls', 'xls'], ['ppt', 'ppt'],
]);
const FILE_ACCEPT = [...FILE_FORMATS.keys()].map((extension) => `.${extension}`).join(',');

export function validateInstrumentSource(input: string | File | null): { error: string } | { format: ImportUploadKind; input: string | File } {
  if (typeof input === 'string') {
    if (input.length > IMPORT_TEXT_MAX_CHARS) {
      return { error: `Teks instrumen melebihi ${TEXT_LIMIT_LABEL} karakter. Bagi teks menjadi beberapa bagian, lalu impor satu per satu.` };
    }
    if (!input.trim()) return { error: 'Tempelkan teks instrumen terlebih dahulu.' };
    return { format: 'text', input };
  }
  if (!input?.name) return { error: 'Pilih berkas instrumen terlebih dahulu.' };
  const extension = input.name.toLowerCase().match(/\.([^.]+)$/u)?.[1] ?? '';
  const format = FILE_FORMATS.get(extension);
  if (!format) return { error: 'Pilih berkas dengan jenis yang tercantum, atau tempelkan teks.' };
  if (input.size > IMPORT_FILE_MAX_BYTES) return { error: 'Gunakan berkas maksimal 5 MB atau tempelkan teks.' };
  return { format, input };
}

export function CreatorInstrumentImport({ scope, disabled, router, link, onCreated }: ImportedDraftNavigation & {
  scope: SurveyScope;
  disabled: boolean;
}) {
  const id = useId();
  const [open, setOpen] = useState(false);
  const [source, setSource] = useState<'file' | 'text'>('file');
  const [fileName, setFileName] = useState('');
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
    setFileName('');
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
    const selected = validateInstrumentSource(source === 'file' ? fileRef.current?.files?.[0] ?? null : text);
    if ('error' in selected) {
      setError({ message: selected.error, field: true });
      return;
    }
    submitRef.current?.focus();
    setBusy(true);
    let readingSource = true;
    let fallback = 'Instrumen tidak dapat dibaca. Gunakan sumber lain atau coba lagi.';
    try {
      const proposal = await proposeSurveyImport(selected.format, selected.input);
      readingSource = false;
      fallback = 'Draf tidak dapat dibuat. Periksa koneksi lalu coba lagi.';
      await createAndOpenImportedDraft(proposal, draftScope, {
        router, link, onCreated: (pendingCount, hasNotes) => {
          setOpen(false);
          reset();
          onCreated(pendingCount, hasNotes);
        },
      });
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
            <p id={`${id}-error`} role="alert" className={error ? 'text-sm text-destructive' : 'sr-only'}>{error?.message}</p>
            {source === 'file' ? (
              <>
                <Label htmlFor={`${id}-file`}>Berkas instrumen</Label>
                <div className="relative flex min-h-11 min-w-0 flex-wrap items-center gap-x-3 rounded-md border border-input px-3 py-2 text-sm focus-within:ring-[3px] focus-within:ring-ring/50 aria-invalid:border-destructive" aria-invalid={fieldInvalid}>
                  <input ref={fileRef} id={`${id}-file`} type="file" accept={FILE_ACCEPT}
                    className="absolute inset-0 size-full cursor-pointer opacity-0"
                    aria-invalid={fieldInvalid} aria-describedby={`${fieldDescription} ${id}-file-name`}
                    onChange={(event) => { setFileName(event.target.files?.[0]?.name ?? ''); setError(null); }} />
                  <span aria-hidden="true" className="font-medium text-primary">Pilih berkas</span>
                  <span id={`${id}-file-name`} className="min-w-0 wrap-anywhere">{fileName || 'Belum ada berkas dipilih'}</span>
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
