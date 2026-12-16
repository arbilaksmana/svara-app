'use client';

import { useId, useRef, useState } from 'react';
import type { FormEvent, ReactNode } from 'react';
import type { ImportProposal } from '../../server/import-instrument/types';
import { BusyButton } from '../components/BusyButton';
import { Button } from '../components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogTrigger } from '../components/ui/dialog';
import { Input } from '../components/ui/input';
import { Label } from '../components/ui/label';
import { Textarea } from '../components/ui/textarea';
import { proposeSurveyImport, type SurveyScope } from '../lib/api';
import { rememberImportReview } from '../lib/import-review';
import { createImportedDraft } from '../lib/store';
import { SURVEY_FIELD_LIMIT as LIMIT } from '../lib/survey-field-limits';

const FILE_LIMIT = 5_000_000;
const TEXT_LIMIT = 200_000;

function Field({ label, children }: { label: string; children: ReactNode }) {
  return <Label className="flex min-w-0 flex-col items-start gap-2">{label}{children}</Label>;
}

function sourceProblem(proposal: ImportProposal): string | null {
  if (!proposal.questions.length) return 'Tidak ada pertanyaan yang bisa diimpor.';
  if (proposal.purpose.length > LIMIT.purpose) return `Tujuan survei melebihi ${LIMIT.purpose} karakter.`;
  if (proposal.instructions.length > LIMIT.instructions) return `Petunjuk pengisian melebihi ${LIMIT.instructions} karakter.`;
  for (const [index, question] of proposal.questions.entries()) {
    const label = `Pertanyaan ${index + 1}`;
    if (!question.label.trim()) return `${label} tidak memiliki teks.`;
    if (question.label.length > LIMIT.questionLabel || question.hint.length > LIMIT.hint || question.section.length > LIMIT.section) {
      return `${label} atau bagian terkait terlalu panjang.`;
    }
    if (question.type === 'short_text') continue;
    if (!question.type || question.options.length < 2) return `${label} perlu tipe dan pilihan jawaban yang jelas.`;
    const labels = question.options.map((option) => option.label.trim().toLocaleLowerCase('id'));
    const values = question.options.flatMap((option) => option.value === null ? [] : [option.value]);
    if (labels.some((value) => !value) || question.options.some((option) => option.label.length > LIMIT.optionLabel) ||
      new Set(labels).size !== labels.length || new Set(values).size !== values.length ||
      (question.type === 'likert' && values.length !== labels.length)) {
      return `${label} memiliki pilihan jawaban yang tidak valid.`;
    }
  }
  return null;
}

export function CreatorInstrumentImport({ scope, disabled, onCreated }: {
  scope: SurveyScope;
  disabled: boolean;
  onCreated: (id: string) => void;
}) {
  const id = useId();
  const reviewHeading = useRef<HTMLHeadingElement>(null);
  const sourceHeading = useRef<HTMLHeadingElement>(null);
  const [open, setOpen] = useState(false);
  const [source, setSource] = useState<'file' | 'text'>('file');
  const [file, setFile] = useState<File | null>(null);
  const [text, setText] = useState('');
  const [proposal, setProposal] = useState<ImportProposal | null>(null);
  const [draftScope, setDraftScope] = useState<SurveyScope>(scope);
  const [busy, setBusy] = useState(false);
  const [replacementTitle, setReplacementTitle] = useState('');
  const [error, setError] = useState('');
  const message = (cause: unknown, fallback: string) => setError(cause instanceof Error ? cause.message : fallback);

  const questionKeys = new Set(proposal?.questions.map((question) => question.key));
  const problem = proposal ? sourceProblem(proposal) : null;
  const needsTitle = !!proposal && (!proposal.title.trim() || proposal.title.length > LIMIT.title);
  const flagged = new Set(proposal?.warnings.flatMap(({ code, questionKey }) =>
    code !== 'identity_not_imported' && questionKey && questionKeys.has(questionKey) ? [questionKey] : [],
  )).size;

  function reset() {
    setSource('file');
    setProposal(null);
    setFile(null);
    setText('');
    setReplacementTitle('');
    setError('');
  }

  async function read(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    setError('');
    const extension = file?.name.split('.').at(-1)?.toLowerCase();
    if (source === 'file' && (extension !== 'docx' && extension !== 'pdf')) return setError('Pilih berkas DOCX atau PDF berbasis teks.');
    if (source === 'file' && file && file.size > FILE_LIMIT) return setError('Gunakan berkas maksimal 5 MB atau tempelkan teks.');
    if (source === 'text' && !text.trim()) return setError('Tempelkan teks instrumen terlebih dahulu.');
    setBusy(true);
    try {
      const result = source === 'file' && file && (extension === 'docx' || extension === 'pdf')
        ? await proposeSurveyImport(extension, file)
        : await proposeSurveyImport('text', text);
      setProposal(result);
      requestAnimationFrame(() => reviewHeading.current?.focus());
    } catch (cause) {
      message(cause, 'Instrumen tidak dapat dibaca. Gunakan sumber lain atau coba lagi.');
    } finally {
      setBusy(false);
    }
  }

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!proposal || busy || problem) return;
    setError('');
    const title = (needsTitle ? replacementTitle : proposal.title).trim();
    if (!title) return setError('Isi judul survei.');
    setBusy(true);
    try {
      const detail = await createImportedDraft(draftScope, { ...proposal, title });
      rememberImportReview(proposal, detail);
      setOpen(false);
      reset();
      onCreated(detail.survey.id);
    } catch (cause) {
      message(cause, 'Draf tidak dapat dibuat. Periksa koneksi lalu coba lagi.');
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
      <DialogContent className="max-h-[calc(100dvh-2rem)] overflow-y-auto motion-reduce:animate-none">
        <DialogHeader>
          <DialogTitle>Impor instrumen</DialogTitle>
          <DialogDescription>Salin pertanyaan dari sumber ke draf baru tanpa menerbitkannya.</DialogDescription>
        </DialogHeader>
        {proposal ? (
          <form onSubmit={save} aria-busy={busy} className="grid min-w-0 gap-4">
            <div className="grid gap-1">
              <h3 ref={reviewHeading} tabIndex={-1} className="font-semibold">Tinjau hasil impor</h3>
              <p className="text-sm text-muted-foreground">
                {proposal.questions.length} pertanyaan ditemukan{flagged > 0 && ` · ${flagged} perlu dicek`}
              </p>
            </div>
            {problem ? (
              <p role="alert" className="text-sm text-destructive">{problem} Perbaiki sumber, lalu coba impor kembali.</p>
            ) : (
              <>
                {needsTitle ? (
                  <Field label="Judul survei">
                    <Input required maxLength={LIMIT.title} value={replacementTitle} disabled={busy}
                      onChange={(event) => setReplacementTitle(event.target.value)} />
                  </Field>
                ) : <p className="wrap-anywhere font-semibold">{proposal.title}</p>}
                <p className="text-sm text-muted-foreground">
                  Draf {draftScope === 'organization' ? 'organisasi' : 'individu'}. Periksa dan edit isinya di Susun.
                </p>
              </>
            )}
            <p role="alert" className="text-sm text-destructive empty:hidden">{error}</p>
            <div className="flex flex-wrap justify-between gap-2">
              <Button type="button" variant="outline" disabled={busy} onClick={() => {
                setProposal(null);
                setFile(null);
                setReplacementTitle('');
                setError('');
                requestAnimationFrame(() => sourceHeading.current?.focus());
              }}>Ganti sumber</Button>
              {!problem && <BusyButton type="submit" loading={busy} disabled={busy}>Buat draf &amp; buka editor</BusyButton>}
            </div>
          </form>
        ) : (
          <form onSubmit={read} aria-busy={busy} className="grid gap-4">
            <h3 ref={sourceHeading} tabIndex={-1} className="font-semibold">Pilih sumber instrumen</h3>
            <fieldset disabled={busy} className="grid gap-3">
              <legend className="sr-only">Sumber instrumen</legend>
              <div className="flex flex-wrap gap-4">
                <Label><input type="radio" name={`${id}-source`} checked={source === 'file'} onChange={() => { setSource('file'); setError(''); }} /> Unggah berkas</Label>
                <Label><input type="radio" name={`${id}-source`} checked={source === 'text'} onChange={() => { setSource('text'); setError(''); }} /> Tempel teks</Label>
              </div>
              {source === 'file' ? (
                <>
                  <Field label="Berkas instrumen"><Input type="file" accept=".docx,.pdf" aria-describedby={`${id}-format`}
                    onChange={(event) => setFile(event.target.files?.[0] ?? null)} /></Field>
                  <p id={`${id}-format`} className="text-sm text-muted-foreground">DOCX atau PDF berbasis teks, maksimal 5 MB. Untuk hasil pindai, tempelkan teks dari sumber lain.</p>
                </>
              ) : <Field label="Teks instrumen"><Textarea rows={8} maxLength={TEXT_LIMIT} value={text} onChange={(event) => setText(event.target.value)} /></Field>}
              <p className="text-sm text-muted-foreground">Berkas tidak disimpan. Hapus identitas atau jawaban yang tidak diperlukan sebelum mengimpor.</p>
            </fieldset>
            <p role="alert" className="text-sm text-destructive empty:hidden">{error}</p>
            <BusyButton type="submit" className="justify-self-end" disabled={busy} loading={busy}>Tinjau instrumen</BusyButton>
          </form>
        )}
      </DialogContent>
    </Dialog>
  );
}
