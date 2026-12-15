'use client';

import { useId, useRef, useState } from 'react';
import type { FormEvent, ReactNode } from 'react';
import type { ImportLocation, ImportProposal, ImportProposalQuestion } from '../../server/import-instrument/types';
import { BusyButton } from '../components/BusyButton';
import { Button } from '../components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogTrigger } from '../components/ui/dialog';
import { Input } from '../components/ui/input';
import { Label } from '../components/ui/label';
import { NativeSelect } from '../components/ui/native-select';
import { Textarea } from '../components/ui/textarea';
import { proposeSurveyImport, type SurveyScope } from '../lib/api';
import { createImportedDraft } from '../lib/store';
import { SURVEY_FIELD_LIMIT as LIMIT } from '../lib/survey-field-limits';

const FILE_LIMIT = 5_000_000;
const TEXT_LIMIT = 200_000;

function sourceLabel(source: ImportLocation): string {
  return [
    source.page && `halaman ${source.page}`,
    source.table && `tabel ${source.table}`,
    source.row && `baris ${source.row}`,
    source.paragraph && `baris/paragraf ${source.paragraph}`,
  ].filter(Boolean).join(', ') || 'lokasi tidak tersedia';
}

function Field({ label, children }: { label: string; children: ReactNode }) {
  return <Label className="flex min-w-0 flex-col items-start gap-2">{label}{children}</Label>;
}

function validateReview(proposal: ImportProposal): string | null {
  if (!proposal.title.trim()) return 'Isi judul survei.';
  if (proposal.title.length > LIMIT.title) return `Persingkat judul menjadi maksimal ${LIMIT.title} karakter.`;
  if (proposal.purpose.length > LIMIT.purpose) return `Persingkat tujuan menjadi maksimal ${LIMIT.purpose} karakter.`;
  if (proposal.instructions.length > LIMIT.instructions) return `Persingkat petunjuk menjadi maksimal ${LIMIT.instructions} karakter.`;
  if (!proposal.questions.length) return 'Tambahkan minimal satu pertanyaan.';
  const bad = proposal.questions.findIndex((question) => !question.type || !question.label.trim() ||
    (question.type !== 'short_text' && (question.options.length < 2 || question.options.some((option) =>
      !option.label.trim() || question.type === 'likert' && option.value === null))));
  return bad < 0 ? null : `Lengkapi teks, tipe, dan pilihan yang diperlukan pada pertanyaan ${bad + 1}, atau hapus pertanyaan itu.`;
}

export function CreatorInstrumentImport({ scope, disabled, onCreated }: {
  scope: SurveyScope;
  disabled: boolean;
  onCreated: (id: string) => void;
}) {
  const id = useId();
  const serial = useRef(0);
  const reviewHeading = useRef<HTMLHeadingElement>(null);
  const sourceHeading = useRef<HTMLHeadingElement>(null);
  const [open, setOpen] = useState(false);
  const [source, setSource] = useState<'file' | 'text'>('file');
  const [file, setFile] = useState<File | null>(null);
  const [text, setText] = useState('');
  const [proposal, setProposal] = useState<ImportProposal | null>(null);
  const [draftScope, setDraftScope] = useState<SurveyScope>(scope);
  const [busy, setBusy] = useState(false);
  const [confirmed, setConfirmed] = useState(false);
  const [error, setError] = useState('');
  const message = (cause: unknown, fallback: string) => setError(cause instanceof Error ? cause.message : fallback);

  function reset() {
    setSource('file');
    setProposal(null);
    setFile(null);
    setText('');
    setConfirmed(false);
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
      setFile(null);
      setText('');
      requestAnimationFrame(() => reviewHeading.current?.focus());
    } catch (cause) {
      message(cause, 'Instrumen tidak dapat dibaca. Gunakan sumber lain atau coba lagi.');
    } finally {
      setBusy(false);
    }
  }

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!proposal || busy) return;
    setError('');
    const invalid = validateReview(proposal);
    if (invalid) return setError(invalid);
    if (!confirmed) return setError('Konfirmasi bahwa Anda telah meninjau instrumen sebelum membuat draf.');
    setBusy(true);
    try {
      const surveyId = await createImportedDraft(draftScope, proposal);
      setOpen(false);
      reset();
      onCreated(surveyId);
    } catch (cause) {
      message(cause, 'Draf tidak dapat dibuat. Periksa koneksi lalu coba lagi.');
    } finally {
      setBusy(false);
    }
  }

  function updateQuestion(key: string, changes: Partial<ImportProposalQuestion>) {
    setProposal((current) => current && ({ ...current, questions: current.questions.map((item) => item.key === key ? { ...item, ...changes } : item) }));
    setConfirmed(false);
  }

  return (
    <Dialog open={open} onOpenChange={(next) => {
      if (busy) return;
      setOpen(next);
      if (next) setDraftScope(scope);
      else reset();
    }}>
      <DialogTrigger asChild><Button type="button" variant="outline" disabled={disabled}>Impor instrumen</Button></DialogTrigger>
      <DialogContent className="max-h-[calc(100dvh-2rem)] overflow-y-auto motion-reduce:animate-none sm:max-w-3xl">
        <DialogHeader>
          <DialogTitle>Impor instrumen</DialogTitle>
          <DialogDescription>Salin pertanyaan dari sumber ke draf baru. Survei tidak diterbitkan dan jawaban responden tidak diimpor.</DialogDescription>
        </DialogHeader>
        {proposal ? (
          <form onSubmit={save} aria-busy={busy} className="grid min-w-0 gap-4">
            <h3 ref={reviewHeading} tabIndex={-1} className="font-semibold">Tinjau hasil impor</h3>
            <p className="text-sm text-muted-foreground">
              Lingkup {draftScope === 'organization' ? 'organisasi' : 'individu'}. Cocokkan dengan sumber sebelum membuat draf.
            </p>
            {proposal.warnings.length > 0 && (
              <section aria-labelledby={`${id}-warnings`} className="min-w-0 rounded-lg border border-border bg-muted p-4 text-sm">
                <h4 id={`${id}-warnings`} className="font-semibold">Catatan untuk ditinjau ({proposal.warnings.length})</h4>
                <ul className="mt-2 grid gap-3">
                  {proposal.warnings.map((warning) => <li className="wrap-anywhere" key={warning.id}>
                    <p className="font-medium">{sourceLabel(warning.location)}</p>
                    <p>{warning.message}</p>
                    {warning.excerpt && <blockquote className="mt-1 border-s-2 border-border ps-2 text-muted-foreground">{warning.excerpt}</blockquote>}
                  </li>)}
                </ul>
              </section>
            )}
            {proposal.unmappedBlocks.length > 0 && (
              <details className="min-w-0 rounded-lg border border-border p-3 text-sm">
                <summary className="cursor-pointer font-medium">Baca teks sumber yang belum dipetakan</summary>
                {proposal.unmappedBlocks.map((block) => <div key={block.id} className="mt-2 wrap-anywhere">
                  <span className="font-medium">{sourceLabel(block.location)}:</span> {block.text}
                </div>)}
              </details>
            )}
            <fieldset disabled={busy} className="grid min-w-0 gap-4">
              <Field label="Judul survei"><Input required maxLength={Math.max(LIMIT.title, proposal.title.length)} value={proposal.title}
                onChange={(event) => { setProposal({ ...proposal, title: event.target.value }); setConfirmed(false); }} /></Field>
              <Field label="Tujuan survei"><Textarea maxLength={Math.max(LIMIT.purpose, proposal.purpose.length)} value={proposal.purpose}
                onChange={(event) => { setProposal({ ...proposal, purpose: event.target.value }); setConfirmed(false); }} /></Field>
              <Field label="Petunjuk pengisian"><Textarea maxLength={Math.max(LIMIT.instructions, proposal.instructions.length)} value={proposal.instructions}
                onChange={(event) => { setProposal({ ...proposal, instructions: event.target.value }); setConfirmed(false); }} /></Field>
              <h4 className="font-semibold">Pertanyaan ({proposal.questions.length})</h4>
              {proposal.questions.map((question, index) => (
                <fieldset key={question.key} className="grid min-w-0 gap-3 rounded-lg border border-border p-3">
                  <legend className="px-1 text-sm font-semibold">Pertanyaan {index + 1}</legend>
                  <p className="text-sm text-muted-foreground">{sourceLabel(question.source)}</p>
                  <Field label="Teks pertanyaan"><Textarea required maxLength={Math.max(LIMIT.questionLabel, question.label.length)} value={question.label}
                    onChange={(event) => updateQuestion(question.key, { label: event.target.value })} /></Field>
                  <div className="grid gap-3 sm:grid-cols-2">
                    <Field label="Tipe jawaban">
                      <NativeSelect className="w-full" value={question.type ?? ''} onChange={(event) => {
                        const value = event.target.value;
                        const type = value === 'short_text' || value === 'single_choice' || value === 'likert' ? value : null;
                        updateQuestion(question.key, { type });
                      }}>
                        <option value="">Pilih tipe</option>
                        <option value="short_text">Teks singkat</option>
                        <option value="single_choice">Pilihan tunggal</option>
                        <option value="likert">Skala Likert</option>
                      </NativeSelect>
                    </Field>
                    <Field label="Bagian"><Input maxLength={Math.max(LIMIT.section, question.section.length)} value={question.section}
                      onChange={(event) => updateQuestion(question.key, { section: event.target.value })} /></Field>
                  </div>
                  <Label><input type="checkbox" checked={question.required}
                    onChange={(event) => updateQuestion(question.key, { required: event.target.checked })} /> Wajib dijawab</Label>
                  {question.type !== 'short_text' && (question.options.length > 0 || question.type !== null) && (
                    <div className="grid min-w-0 gap-2">
                      <p className="text-sm text-muted-foreground">Kosongkan nilai pada pilihan tunggal yang tidak memiliki angka di sumber.</p>
                      {question.options.map((option, optionIndex) => (
                        <div key={optionIndex} className="flex min-w-0 flex-wrap items-end gap-2">
                          <div className="min-w-36 flex-1">
                            <Field label={`Pilihan ${optionIndex + 1}`}><Input required maxLength={Math.max(LIMIT.optionLabel, option.label.length)} value={option.label}
                              onChange={(event) => updateQuestion(question.key, {
                                options: question.options.map((other, i) => i === optionIndex ? { ...other, label: event.target.value } : other),
                              })} /></Field>
                          </div>
                          <div className="w-28">
                            <Field label={`Nilai pilihan ${optionIndex + 1}`}><Input type="number" step="any" value={option.value ?? ''}
                              onChange={(event) => updateQuestion(question.key, {
                                options: question.options.map((other, i) => i === optionIndex ? {
                                  ...other, value: Number.isFinite(event.target.valueAsNumber) ? event.target.valueAsNumber : null,
                                } : other),
                              })} /></Field>
                          </div>
                          <Button type="button" variant="outline" aria-label={`Hapus pilihan ${optionIndex + 1} dari pertanyaan ${index + 1}`}
                            onClick={() => updateQuestion(question.key, { options: question.options.filter((_, i) => i !== optionIndex) })}>Hapus pilihan</Button>
                        </div>
                      ))}
                      <Button type="button" variant="outline" className="justify-self-start" disabled={question.options.length >= 50}
                        onClick={() => updateQuestion(question.key, { options: [...question.options, { label: '', value: null }] })}>Tambah pilihan</Button>
                    </div>
                  )}
                  <Button type="button" variant="outline" className="justify-self-start" aria-label={`Hapus pertanyaan ${index + 1}`} onClick={() => {
                    setProposal({ ...proposal, questions: proposal.questions.filter((item) => item.key !== question.key) });
                    setConfirmed(false);
                  }}>Hapus pertanyaan</Button>
                </fieldset>
              ))}
              <Button type="button" variant="outline" className="justify-self-start" disabled={proposal.questions.length >= 300} onClick={() => {
                const question: ImportProposalQuestion = { key: `manual-${++serial.current}`, label: '', section: '', hint: '', type: null, options: [], required: false, source: {} };
                setProposal({ ...proposal, questions: [...proposal.questions, question] });
                setConfirmed(false);
              }}>Tambah pertanyaan</Button>
              <Label className="items-start">
                <input type="checkbox" checked={confirmed} onChange={(event) => setConfirmed(event.target.checked)} />
                Saya telah meninjau instrumen dan ingin membuat draf baru.
              </Label>
            </fieldset>
            <p role="alert" className="text-sm text-destructive empty:hidden">{error}</p>
            <div className="flex flex-wrap justify-between gap-2">
              <Button type="button" variant="outline" disabled={busy} onClick={() => {
                reset();
                requestAnimationFrame(() => sourceHeading.current?.focus());
              }}>Ganti sumber</Button>
              <BusyButton type="submit" loading={busy} disabled={busy}>Buat draf dari impor</BusyButton>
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
