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
import { ApiError, proposeSurveyImport, type SurveyScope } from '../lib/api';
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
      return { error: `Teks melebihi ${TEXT_LIMIT_LABEL} karakter. Persingkat teks agar cukup untuk satu draf. Setiap impor membuat draf baru.` };
    }
    if (!input.trim()) return { error: 'Tempelkan teks pertanyaan terlebih dahulu.' };
    return { format: 'text', input };
  }
  if (!input?.name) return { error: 'Pilih berkas yang berisi pertanyaan.' };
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
    let fallback = 'Berkas atau teks tidak dapat dibaca. Gunakan sumber lain atau coba lagi.';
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
      const message = cause instanceof ApiError && !cause.code.startsWith('http_') && cause.status < 500 ? cause.message : fallback;
      setError({ message, field: readingSource && cause instanceof ApiError && cause.status >= 400 && cause.status < 500 && cause.status !== 429 });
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
      <DialogTrigger asChild><Button type="button" variant="outline" disabled={disabled}>Impor pertanyaan</Button></DialogTrigger>
      <DialogContent showCloseButton={false} onEscapeKeyDown={(event) => { if (busy) event.preventDefault(); }}
        onInteractOutside={(event) => { if (busy) event.preventDefault(); }}
        className="max-h-[calc(100dvh-2rem)] grid-rows-[auto_minmax(0,1fr)] gap-0 overflow-hidden p-0 motion-reduce:animate-none">
        <DialogHeader className="gap-1.5 border-b py-3 ps-4 pe-14 text-start sm:py-4 sm:ps-6">
          <DialogTitle className="leading-snug">Impor pertanyaan</DialogTitle>
          <DialogDescription>
            Buka hasil impor di Susun sebagai draf yang belum terbit.
          </DialogDescription>
          <p role="status" className={busy ? 'text-sm text-muted-foreground' : 'sr-only'}>
            {busy ? 'Tunggu hingga draf terbuka di Susun.' : ''}
          </p>
        </DialogHeader>
        <form onSubmit={read} className="grid min-h-0 grid-rows-[minmax(0,1fr)_auto]">
          <div className="min-h-0 overflow-y-auto overscroll-contain px-4 py-3 sm:px-6">
            <fieldset disabled={busy} className="min-w-0">
              <legend className="sr-only">Sumber pertanyaan</legend>
              <div className="mb-2 flex flex-wrap gap-x-4">
                <Label className="min-h-11"><input type="radio" name={`${id}-source`} checked={source === 'file'} onChange={() => changeSource('file')} /> Unggah berkas</Label>
                <Label className="min-h-11"><input type="radio" name={`${id}-source`} checked={source === 'text'} onChange={() => changeSource('text')} /> Tempel teks</Label>
              </div>
              {source === 'file' ? (
                <div className="grid gap-2">
                  <Label htmlFor={`${id}-file`}>Berkas pertanyaan</Label>
                  <div className="relative flex min-h-11 min-w-0 flex-wrap items-center gap-x-3 rounded-md border border-input px-3 py-2 text-sm has-[:focus-visible]:outline-3 has-[:focus-visible]:outline-offset-2 has-[:focus-visible]:outline-ring aria-invalid:border-destructive" aria-invalid={fieldInvalid}>
                    <input ref={fileRef} id={`${id}-file`} type="file" accept={FILE_ACCEPT}
                      className="absolute inset-0 size-full cursor-pointer opacity-0"
                      aria-invalid={fieldInvalid} aria-describedby={fieldDescription}
                      onChange={(event) => { setFileName(event.target.files?.[0]?.name ?? ''); setError(null); }} />
                    <span aria-hidden="true" className="font-medium text-primary">{fileName ? 'Ganti berkas' : 'Pilih berkas'}</span>
                    <bdi aria-hidden="true" className="min-w-0 wrap-anywhere">{fileName || 'Belum ada berkas dipilih'}</bdi>
                  </div>
                  <p id={`${id}-help`} className="text-sm text-muted-foreground">Maksimal 5 MB: DOCX, PDF berisi teks, XLSX, ODS, CSV, ODT, PPTX, RTF, HTML, atau Markdown.</p>
                </div>
              ) : (
                <div className="grid gap-2">
                  <Label htmlFor={`${id}-text`}>Teks pertanyaan</Label>
                  <p id={`${id}-help`} className="text-sm text-muted-foreground">Maksimal {TEXT_LIMIT_LABEL} karakter per draf impor.</p>
                  <Textarea ref={textRef} id={`${id}-text`} rows={6} value={text} aria-invalid={fieldInvalid} aria-describedby={fieldDescription}
                    onChange={(event) => { setText(event.target.value); setError(null); }} />
                </div>
              )}
            </fieldset>
            <p id={`${id}-error`} role="alert" className={fieldInvalid ? 'mt-2 border-s-2 border-destructive ps-3 text-sm text-destructive' : 'sr-only'}>{fieldInvalid && error?.message}</p>
            {source === 'file' && (
              <a href="/api/v1/survey-import/template.xlsx" download className="inline-flex min-h-11 w-fit items-center text-sm font-medium text-primary underline underline-offset-4">Unduh template Excel Svara</a>
            )}
            <p className="mt-2 text-sm text-muted-foreground">
              {source === 'file' && 'Berkas asli tidak disimpan. '}
              Cuplikan impor hanya dapat dilihat oleh yang mengelola survei ini. Hapus identitas dan jawaban yang tidak diperlukan sebelum mengimpor.
            </p>
          </div>
          <div className="flex flex-col items-end border-t px-4 py-3 sm:px-6">
            <p role="alert" className={error && !error.field ? 'mb-2 self-start text-sm text-destructive' : 'sr-only'}>{!fieldInvalid && error?.message}</p>
            <BusyButton ref={submitRef} type="submit" className="h-auto min-h-11 w-full whitespace-normal aria-disabled:opacity-70 sm:w-auto" disabled={false} aria-disabled={busy} loading={busy}>
              {busy ? 'Sedang mengimpor' : 'Impor dan buka Susun'}
            </BusyButton>
          </div>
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
