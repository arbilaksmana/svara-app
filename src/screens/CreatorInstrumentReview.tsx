import { useEffect, useId, useRef, useState } from 'react';
import type { FormEvent } from 'react';
import type { ImportProposal, ImportUnmappedBlock, ImportWarning } from '../../server/import-instrument/types';
import { BusyButton } from '../components/BusyButton';
import { Button } from '../components/ui/button';
import { Input } from '../components/ui/input';
import { Label } from '../components/ui/label';
import { Textarea } from '../components/ui/textarea';
import type { SurveyScope } from '../lib/api';
import { importSourceLabel } from '../lib/import-review';
import {
  MAX_IMPORT_QUESTIONS, newReviewQuestion, prepareReview, reviewQuestion, type ReviewMetadata, type ReviewQuestion,
} from './creator-import-draft';
import { ImportQuestionCard, ReviewError, ReviewField, ReviewWarning, reviewAria } from './creator-import-question';

const summaryClass = 'min-h-8 cursor-pointer rounded-sm py-1 text-sm font-semibold focus-visible:outline-2 focus-visible:outline-ring';

export function CreatorInstrumentReview({ original, scope, busy, error, onBack, onSave }: {
  original: ImportProposal;
  scope: SurveyScope;
  busy: boolean;
  error: string;
  onBack: () => void;
  onSave: (proposal: ImportProposal) => void;
}) {
  const prefix = useId();
  const sequence = useRef(0);
  const [metadata, setMetadata] = useState<ReviewMetadata>(() => ({
    title: original.title, purpose: original.purpose, instructions: original.instructions, object_label: original.object_label,
  }));
  const [questions, setQuestions] = useState(() => original.questions.map(reviewQuestion));
  const [editing, setEditing] = useState<string | null>(null);
  const [leaveUnmapped, setLeaveUnmapped] = useState(false);
  const [confirmScores, setConfirmScores] = useState(false);
  const [submitted, setSubmitted] = useState(false);
  const [focus, setFocus] = useState({ field: 'heading' });

  useEffect(() => {
    const element = document.getElementById(`${prefix}-${focus.field}`);
    if (element) {
      for (let details = element.closest('details'); details; details = details.parentElement?.closest('details') ?? null) {
        details.open = true;
      }
      element.focus();
    }
  }, [focus, prefix]);

  const id = (name: string) => `${prefix}-${name}`;
  const focusField = (field: string) => setFocus({ field });
  const included = questions.filter(({ skipped }) => !skipped);
  const capacity = included.length < MAX_IMPORT_QUESTIONS;
  const usedBlocks = new Set(included.flatMap(({ blockId }) => blockId ? [blockId] : []));
  const remaining = original.unmappedBlocks.length - usedBlocks.size;
  const warningsByKey = new Map<string, ImportWarning[]>();
  const documentWarnings: ImportWarning[] = [];
  const suggestedScoreKeys = new Set<string>();
  const originalKeys = new Set(original.questions.map(({ key }) => key));
  for (const warning of original.warnings) {
    if (warning.questionKey && originalKeys.has(warning.questionKey)) {
      const warnings = warningsByKey.get(warning.questionKey) ?? [];
      warnings.push(warning);
      warningsByKey.set(warning.questionKey, warnings);
      if (warning.code === 'scores_suggested') suggestedScoreKeys.add(warning.questionKey);
    } else {
      documentWarnings.push(warning);
    }
  }
  const needsScoreConfirmation = included.some(({ key, type, options }) =>
    suggestedScoreKeys.has(key) && type !== 'short_text' && options.some(({ score }) => score.trim()));
  const scoreConfirmationError = submitted && needsScoreConfirmation && !confirmScores
    ? 'Periksa skor usulan, lalu centang konfirmasi untuk membuat draf.' : undefined;
  const prepared = submitted ? prepareReview(original, metadata, questions, leaveUnmapped) : null;
  const issues = new Map(prepared?.issues?.map((issue) => [issue.field, issue.message]));
  const fields = { id, error: (name: string) => issues.get(name) };

  function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    setSubmitted(true);
    const result = prepared ?? prepareReview(original, metadata, questions, leaveUnmapped);
    if (result.issues) {
      const first = result.issues[0];
      if (first.questionKey) setEditing(first.questionKey);
      focusField(first.field);
      return;
    }
    if (needsScoreConfirmation && !confirmScores) {
      focusField('confirm-scores');
      return;
    }
    onSave(result.proposal);
  }

  function updateMetadata(name: keyof ReviewMetadata, value: string) {
    setMetadata((current) => ({ ...current, [name]: value }));
  }

  function updateQuestion(key: string, patch: Partial<ReviewQuestion>) {
    if (suggestedScoreKeys.has(key) && (patch.options || patch.type !== undefined || patch.skipped !== undefined)) {
      setConfirmScores(false);
    }
    setQuestions((current) => current.map((item) => item.key === key ? { ...item, ...patch } : item));
  }

  function addQuestion(block?: ImportUnmappedBlock) {
    if (!capacity) return;
    const existing = block && questions.find(({ blockId }) => blockId === block.id);
    const key = existing?.key ?? `manual-${++sequence.current}`;
    if (existing) updateQuestion(key, { skipped: false });
    else setQuestions((current) => [...current, newReviewQuestion(key, block)]);
    if (block) setLeaveUnmapped(false);
    setEditing(key);
    focusField(`${key}-label`);
  }

  function toggleSkipped(question: ReviewQuestion) {
    updateQuestion(question.key, { skipped: !question.skipped });
    if (question.blockId) setLeaveUnmapped(false);
    if (question.skipped) {
      setEditing(question.key);
      focusField(`${question.key}-type`);
    } else {
      if (editing === question.key) setEditing(null);
      focusField(`${question.key}-skip`);
    }
  }

  return (
    <form onSubmit={save} noValidate aria-busy={busy} className="grid min-w-0 gap-4">
      <div className="grid gap-1">
        <h3 id={id('heading')} tabIndex={-1} className="font-semibold">Tinjau hasil impor</h3>
        <p className="text-sm text-muted-foreground">
          Cocokkan pertanyaan dan pilihan dengan sumber. Perbaiki yang belum tepat atau lewati yang tidak sesuai.
        </p>
      </div>
      <fieldset disabled={busy} className="grid min-w-0 gap-5">
        <legend className="sr-only">Isi draf impor</legend>
        <div className="grid gap-3">
          <ReviewField fields={fields} name="title" label="Judul survei">
            {(aria) => <Input {...aria} required value={metadata.title} onChange={(event) => updateMetadata('title', event.target.value)} />}
          </ReviewField>
          <details className="min-w-0">
            <summary className={summaryClass}>Tujuan, petunjuk, dan objek survei</summary>
            <div className="grid gap-4 pt-2">
              <ReviewField fields={fields} name="purpose" label="Tujuan survei">
                {(aria) => <Textarea {...aria} rows={2} value={metadata.purpose} onChange={(event) => updateMetadata('purpose', event.target.value)} />}
              </ReviewField>
              <ReviewField fields={fields} name="instructions" label="Petunjuk pengisian">
                {(aria) => <Textarea {...aria} rows={3} value={metadata.instructions} onChange={(event) => updateMetadata('instructions', event.target.value)} />}
              </ReviewField>
              <ReviewField fields={fields} name="object_label" label="Objek survei">
                {(aria) => <Input {...aria} value={metadata.object_label} onChange={(event) => updateMetadata('object_label', event.target.value)} />}
              </ReviewField>
            </div>
          </details>
        </div>
        {(documentWarnings.length > 0 || original.unmappedBlocks.length > 0) && (
          <section aria-label="Catatan sumber" className="grid min-w-0 gap-2 rounded-lg border bg-muted/50 p-3 sm:p-4">
            {documentWarnings.length > 0 && (
              <details className="min-w-0">
                <summary className={summaryClass}>Peringatan dokumen ({documentWarnings.length})</summary>
                <ul className="grid gap-3 py-2 text-sm">
                  {documentWarnings.map((warning) => <ReviewWarning key={warning.id} warning={warning} />)}
                </ul>
              </details>
            )}
            {original.unmappedBlocks.length > 0 && (
              <>
                <details className="min-w-0">
                  <summary className={summaryClass}>Teks yang belum dikenali ({original.unmappedBlocks.length})</summary>
                  <ul className="grid min-w-0 gap-3 py-2">
                    {original.unmappedBlocks.map((block, index) => {
                      const location = importSourceLabel(block.location);
                      const used = usedBlocks.has(block.id);
                      return (
                        <li key={block.id} className="grid min-w-0 gap-2 rounded-md border bg-background p-3 text-sm wrap-anywhere">
                          <p className="text-xs font-medium text-muted-foreground">Teks {index + 1}{location ? ` · ${location}` : ''}</p>
                          <p className="whitespace-pre-wrap">{block.text}</p>
                          <p className="text-muted-foreground">{block.reason}</p>
                          {used ? <p className="font-medium">Disertakan sebagai pertanyaan.</p> : (
                            <Button type="button" variant="outline" size="sm" disabled={!capacity}
                              aria-label={`Tambah teks ${index + 1} sebagai pertanyaan`} className="justify-self-start"
                              onClick={() => addQuestion(block)}>Tambah sebagai pertanyaan</Button>
                          )}
                        </li>
                      );
                    })}
                  </ul>
                </details>
                {remaining > 0 && (
                  <div className="grid gap-2">
                    <Label className="min-h-8 items-start py-1 leading-normal">
                      <input type="checkbox" className="mt-1" {...reviewAria(id('leave-unmapped'), issues.get('leave-unmapped'))}
                        checked={leaveUnmapped} onChange={(event) => setLeaveUnmapped(event.target.checked)} />
                      Buat draf tanpa {remaining} teks yang belum dijadikan pertanyaan
                    </Label>
                    <ReviewError id={id('leave-unmapped')} message={issues.get('leave-unmapped')} />
                  </div>
                )}
              </>
            )}
          </section>
        )}
        <section aria-labelledby={id('questions-heading')} className="grid min-w-0 gap-3">
          <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
            <h4 id={id('questions-heading')} className="font-semibold">Pertanyaan</h4>
            <p role="status" className="text-sm text-muted-foreground">
              {included.length} disertakan · {questions.length - included.length} dilewati
            </p>
          </div>
          {questions.length === 0 && <p className="text-sm text-muted-foreground">Tidak ada pertanyaan yang dikenali. Tambahkan pertanyaan dari sumber.</p>}
          {questions.length > 0 && (
            <ol className="grid min-w-0 gap-3">
              {questions.map((question, index) => (
                <ImportQuestionCard key={question.key} question={question} index={index}
                  warnings={warningsByKey.get(question.key) ?? []} editing={editing === question.key} fields={fields}
                  onToggle={() => setEditing(editing === question.key ? null : question.key)}
                  onSkip={() => toggleSkipped(question)} onChange={(patch) => {
                    updateQuestion(question.key, patch);
                    if (question.type === 'short_text' && patch.options?.length === 0) focusField(`${question.key}-type`);
                  }}
                  onAddOption={() => {
                    const key = `manual-${++sequence.current}`;
                    updateQuestion(question.key, { options: [...question.options, { key, label: '', score: '' }] });
                    focusField(`${question.key}-option-${key}-label`);
                  }}
                  onRemoveOption={(key) => {
                    const index = question.options.findIndex((option) => option.key === key);
                    const next = question.options[index + 1] ?? question.options[index - 1];
                    updateQuestion(question.key, { options: question.options.filter((option) => option.key !== key) });
                    focusField(next ? `${question.key}-option-${next.key}-label` :
                      `${question.key}-${question.type === 'short_text' ? 'type' : 'add-option'}`);
                  }} />
              ))}
            </ol>
          )}
          <Button type="button" variant="outline" size="sm" className="justify-self-start" disabled={!capacity}
            {...reviewAria(id('add-question'), issues.get('add-question'))} onClick={() => addQuestion()}>
            Tambah pertanyaan
          </Button>
          {!capacity && <p className="text-sm text-muted-foreground">Maksimal {MAX_IMPORT_QUESTIONS} pertanyaan disertakan.</p>}
          <ReviewError id={id('add-question')} message={issues.get('add-question')} />
        </section>
        {needsScoreConfirmation && (
          <div className="grid gap-2">
            <Label className="min-h-8 items-start py-1 leading-normal">
              <input type="checkbox" className="mt-1" {...reviewAria(id('confirm-scores'), scoreConfirmationError)}
                checked={confirmScores} onChange={(event) => setConfirmScores(event.target.checked)} />
              Konfirmasi skor untuk pertanyaan dengan skor usulan
            </Label>
            <ReviewError id={id('confirm-scores')} message={scoreConfirmationError} />
          </div>
        )}
      </fieldset>
      <div className="grid gap-2 border-t pt-4">
        <p className="text-sm text-muted-foreground">
          Hasil impor disimpan sebagai draf {scope === 'organization' ? 'organisasi' : 'individu'}, tanpa diterbitkan.
        </p>
        <p role="alert" className="text-sm text-destructive empty:hidden">{error}</p>
        <div className="flex flex-wrap justify-between gap-2">
          <Button type="button" variant="outline" disabled={busy} onClick={onBack}>Ganti sumber</Button>
          <BusyButton type="submit" loading={busy} disabled={busy}>Buat draf &amp; buka editor</BusyButton>
        </div>
      </div>
    </form>
  );
}
