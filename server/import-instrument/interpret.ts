import type {
  DecodedInstrument, ImportLocation, ImportParagraphBlock, ImportProposal, ImportProposalOption,
  ImportProposalQuestion, ImportSourceKind, ImportTableBlock, ImportWarningCode,
} from './types.ts';
import { excerptOf, importLimit } from './types.ts';
import { SURVEY_FIELD_LIMIT } from '../survey-field-limits.ts';

const questionHeader = /^(?:pertanyaan|pernyataan|butir|question|statement|item)(?:\s*\/\s*(?:pertanyaan|pernyataan))*$/iu;
const numberMarker = /^(?:\(?\d{1,3}[.)]|\d{1,3}\s*[-:])\s+/u;
const letterMarker = /^(?:\(?[a-z][.)]|[-*\u2022])\s+/iu;
const freeText = /(?:\[(?:jawaban (?:bebas|singkat)|teks (?:bebas|singkat)|isian|free text|short answer)\]|\b(?:jawaban (?:bebas|singkat)|isian singkat|free text|short answer)\s*:?\s*$|_{3,}|\.{4,})/iu;
const requiredText = /\[(?:wajib|required)\]/iu;
const unsupported = /(?:pilih (?:lebih dari satu|semua|beberapa)|pilihan ganda kompleks|(?:centang|check) (?:semua|all)|select (?:all|multiple)|multiple answers|unggah (?:berkas|file)|urutkan (?:pilihan|jawaban)|rank (?:the|these))/iu;
const instructionsHeading = /^(?:petunjuk(?: pengisian)?|cara pengisian|instruksi|instructions?)\s*(?::\s*|$)/iu;
const identityHeading = /^(?:identitas|biodata|data (?:diri|responden)|respondent (?:details|information))\b/iu;
const identityField = /^(?:nama(?: lengkap)?|kelas|usia|umur|jenis kelamin|email|e-mail|alamat|sekolah|program keahlian)\s*:/iu;
const textSection = /^(?:bagian|section|subbagian|aspek|dimensi)\s+\S/iu;
const sharedHeading = /^(?:pilihan(?: jawaban)?(?: bersama| untuk [^:]+)?|skala(?: jawaban| untuk [^:]+)?|opsi(?: jawaban)?|shared (?:choices|options)|answer scale)\s*:\s*/iu;
const titlePattern = /^(?:survei|survey|angket|kuesioner|questionnaire|instrumen)\b/iu;
const purposeHeading = /^(?:tujuan(?: survei)?|purpose)\s*:\s*/iu;
const numericLabel = /^[+-]?\d+(?:[.,]\d+)?$/u;

function optionOf(text: string, legend: ReadonlyMap<string, ImportProposalOption>): ImportProposalOption {
  const label = text.trim();
  const known = legend.get(label.toUpperCase());
  if (known) return { ...known };
  const leading = /^([+-]?\d+(?:[.,]\d+)?)(?:\s*=\s*|\s+[-\u2013\u2014]\s+)(.+)$/u.exec(label);
  const trailing = /^(.+?)\s*(?:\(([+-]?\d+(?:[.,]\d+)?)\)|=\s*([+-]?\d+(?:[.,]\d+)?))$/u.exec(label);
  if (leading || trailing) {
    const value = Number((leading?.[1] ?? trailing?.[2] ?? trailing?.[3])?.replace(',', '.'));
    if (Number.isFinite(value)) return { label: (leading?.[2] ?? trailing?.[1] ?? label).trim(), value };
  }
  return { label, value: null };
}

function scoreNumericLabel(option: ImportProposalOption): ImportProposalOption {
  const value = numericLabel.test(option.label) ? Number(option.label.replace(',', '.')) : Number.NaN;
  return option.value === null && Number.isFinite(value) ? { ...option, value } : option;
}

function listedOptions(text: string, legend: ReadonlyMap<string, ImportProposalOption>): ImportProposalOption[] {
  const markers = [...text.matchAll(/(?:^|\s+)\(?([a-z])[.)]\s+/giu)];
  if (markers.length >= 2 && markers.every((marker, index) => marker[1].toLowerCase().charCodeAt(0) === 97 + index)) {
    return markers.map((marker, index) =>
      optionOf(text.slice(marker.index + marker[0].length, markers[index + 1]?.index).trim().replace(/[;|]\s*$/u, ''), legend));
  }
  // Do not split commas or slashes: both are common inside choice labels or numbers.
  return text.split(/\s*[;|]\s*/u).filter(Boolean).map((part) => optionOf(part, legend));
}

function inlineOptions(text: string, legend: ReadonlyMap<string, ImportProposalOption>) {
  const marked = /\s+\(?a[.)]\s+/iu.exec(text);
  const delimited = /(?:\s+(?:pilihan(?: jawaban)?|opsi|options)\s*:|\s+[|])\s*/iu.exec(text);
  const start = delimited ?? marked;
  if (!start) return { label: text, options: [] };
  const options = listedOptions(text.slice(start.index + (delimited ? start[0].length : 0)), legend);
  return options.length >= 2 ? { label: text.slice(0, start.index).trim(), options } : { label: text, options: [] };
}

function addLegend(text: string, legend: Map<string, ImportProposalOption>): boolean {
  const matches = [...text.matchAll(/(?:^|[\s;])([A-Z]{1,5})\s*=\s*/gu)];
  if (!matches.length || matches[0].index !== 0) return false;
  for (const [index, match] of matches.entries()) {
    const value = text.slice(match.index + match[0].length, matches[index + 1]?.index).trim().replace(/[;|]\s*$/u, '');
    if (value) legend.set(match[1], optionOf(value, new Map()));
  }
  return true;
}

function paragraphLines(document: DecodedInstrument) {
  return document.blocks.flatMap((block): Array<ImportParagraphBlock | ImportTableBlock> => block.kind === 'table'
    ? [block]
    : block.text.split('\n').map((text, index) => ({ ...block, text, list: index === 0 ? block.list : undefined })));
}

export function interpretInstrument(document: DecodedInstrument, kind: ImportSourceKind): ImportProposal {
  const proposal: ImportProposal = {
    title: '', purpose: '', object_label: '', instructions: '', questions: [], warnings: [], unmappedBlocks: [],
    source: { kind, blockCount: document.blocks.length },
  };
  const warn = (code: ImportWarningCode, message: string, text: string, location: ImportLocation, questionKey?: string) => {
    proposal.warnings.push({ id: `w${proposal.warnings.length + 1}`, code, message, excerpt: excerptOf(text), location, questionKey });
  };
  const unmapped = (text: string, location: ImportLocation, reason: string, blockKind: 'paragraph' | 'table' = 'paragraph', code: ImportWarningCode = 'unclassified_block') => {
    proposal.unmappedBlocks.push({ id: `u${proposal.unmappedBlocks.length + 1}`, kind: blockKind, text, location, reason });
    warn(code, reason, text, location);
  };
  const legend = new Map<string, ImportProposalOption>();
  let shared: ImportProposalOption[] = [];
  let sharedUnsupported = false;
  let awaitingShared = false;
  let section = '';
  let mode: 'identity' | 'instructions' | 'normal' = 'normal';
  let pending: { text: string; source: ImportLocation; options: ImportProposalOption[]; unsupported: boolean } | undefined;
  const instructions: string[] = [];
  let firstSource: { text: string; location: ImportLocation } | undefined;
  let instructionsSource: { text: string; location: ImportLocation } | undefined;
  let proposalTextSize = 0;

  function addQuestion(text: string, source: ImportLocation, ownOptions: ImportProposalOption[], unsupportedShape: boolean) {
    if (proposal.questions.length >= 300 || ownOptions.length > 50) throw importLimit('Instrumen maksimal 300 pertanyaan dengan 50 pilihan per pertanyaan.');
    const isFree = freeText.test(text);
    const required = requiredText.test(text);
    const label = text.replace(requiredText, '').replace(freeText, '').trim() || text;
    const options = ownOptions.map((option) => ({ ...option }));
    proposalTextSize += label.length + section.length + options.reduce((sum, option) => sum + option.label.length, 0);
    if (proposalTextSize > 300_000) throw importLimit();
    const duplicate = new Set(options.map((option) => option.label.toLocaleLowerCase('id'))).size < options.length;
    const frequency = options.filter(({ label: choice }) => /^(?:selalu|sering|kadang(?:[ -]kadang)?|jarang|tidak pernah|always|often|sometimes|rarely|never)$/iu.test(choice)).length >= 2;
    const scaleLabels = options.every(({ label: choice }) => numericLabel.test(choice)
      || /\b(?:setuju|puas|baik|buruk|agree|satisfi(?:ed|cation))\b/iu.test(choice));
    const hasScale = (frequency || scaleLabels) && options.length >= 2 && options.every(({ value }) => value !== null)
      && new Set(options.map(({ value }) => value)).size === options.length;
    const type = unsupportedShape || duplicate || (isFree && options.length > 0) || (options.length === 1)
      ? null : options.length >= 2 ? hasScale ? 'likert' : 'single_choice' : isFree ? 'short_text' : null;
    const question: ImportProposalQuestion = { key: `q${proposal.questions.length + 1}`, type, required, section, label, hint: '', options, source };
    proposal.questions.push(question);
    if (label.length > SURVEY_FIELD_LIMIT.questionLabel || section.length > SURVEY_FIELD_LIMIT.section
      || options.some((option) => option.label.length > SURVEY_FIELD_LIMIT.optionLabel)) {
      warn('field_too_long', 'Teks butir, bagian, atau pilihan terlalu panjang. Persingkat sebelum membuat draf.', text, source, question.key);
    }
    if (unsupportedShape) {
      warn('unsupported_question_shape', 'Format jawaban mungkin tidak didukung. Pilih tipe yang sesuai secara manual atau hapus butir ini.', text, source, question.key);
    } else if (!type) {
      warn('ambiguous_choices', 'Tipe atau pilihan jawaban belum jelas. Cocokkan dengan sumber, lalu pilih tipe dan lengkapi jawaban atau hapus butir ini.', text, source, question.key);
    }
    if (frequency && /(?:apakah.{0,35}setuju|seberapa\s+setuju|do you agree|how (?:much do you agree|strongly do you agree))/iu.test(label)) {
      warn('choice_semantics_mismatch', 'Butir meminta persetujuan, tetapi sumber memakai pilihan frekuensi. Pilihan asli dipertahankan; periksa kecocokannya.', text, source, question.key);
    }
  }

  function finishPending() {
    if (!pending) return;
    const options = pending.options.length || freeText.test(pending.text) ? pending.options : shared;
    addQuestion(pending.text, pending.source, options, pending.unsupported || (!pending.options.length && sharedUnsupported));
    pending = undefined;
  }

  function matrix(block: ImportTableBlock) {
    const rowText = (row: ImportTableBlock['rows'][number]) => row.cells.map((cell) => cell.text).filter(Boolean).join(' | ');
    const header = block.rows.findIndex((row) => row.cells.some((cell) => questionHeader.test(cell.text.trim())));
    const col = block.rows[header]?.cells.find((cell) => questionHeader.test(cell.text.trim()))?.column;
    if (header < 0 || col === undefined) {
      for (const row of block.rows) {
        const text = rowText(row);
        if (text) unmapped(text, { ...block.location, row: row.index }, 'Struktur tabel belum dikenali. Gunakan teks sumber untuk menambah atau memperbaiki butir.', 'table');
      }
      return;
    }
    const heading = block.rows[header].cells.filter((cell) => cell.column > col && cell.text);
    const answeredHeading = heading.find((cell) => /^(?:jawaban|pilihan(?: jawaban)?|answer|response)$/iu.test(cell.text));
    let start = header + 1;
    const choices = answeredHeading && heading.length === 1 && answeredHeading.colSpan > 1
      ? (block.rows[start++]?.cells.filter((cell) => cell.column >= answeredHeading.column && cell.column < answeredHeading.column + answeredHeading.colSpan && cell.text) ?? [])
      : heading.filter((cell) => cell !== answeredHeading);
    const headerOptions = choices.map((cell) => optionOf(cell.text, legend));
    const options = headerOptions.every(({ label }) => numericLabel.test(label)) ? headerOptions.map(scoreNumericLabel) : headerOptions;
    if (kind === 'pdf') {
      warn('pdf_table_approximated', 'Kolom tabel PDF diperkirakan dari posisi teks. Cocokkan urutan butir dan pilihan dengan dokumen.', rowText(block.rows[header]), block.location);
    }
    for (const row of block.rows.slice(0, header)) {
      if (rowText(row)) unmapped(rowText(row), { ...block.location, row: row.index }, 'Baris sebelum kepala tabel belum dipetakan.', 'table');
    }
    for (const row of block.rows.slice(start)) {
      const source = { ...block.location, row: row.index };
      const label = row.cells.find((cell) => cell.column === col)?.text.replace(/\s+/gu, ' ').trim();
      if (!label) {
        if (rowText(row)) unmapped(rowText(row), source, 'Tidak ada teks butir pada kolom pertanyaan. Periksa baris ini.', 'table');
        continue;
      }
      const filled = row.cells.some((cell) => cell.column > col && cell.text && !/^[_ .]+$/u.test(cell.text));
      if (filled) warn('unclassified_block', 'Isi pada kolom jawaban tidak diimpor. Periksa apakah baris ini bagian dari instrumen.', label, source);
      const line = inlineOptions(label, legend);
      addQuestion(line.label, source, line.options.length ? line.options : options.length ? options : freeText.test(label) ? [] : shared, unsupported.test(label) || sharedUnsupported);
    }
  }

  const lines = paragraphLines(document);
  for (const [index, block] of lines.entries()) {
    if (block.kind === 'table') {
      finishPending();
      matrix(block);
      mode = 'normal';
      continue;
    }
    const text = block.text.trim();
    if (!text) {
      if (kind === 'pdf' && block.location.row === undefined) warn('blank_pdf_page', 'Tidak ada teks terbaca di halaman ini. Periksa dokumen dan tambahkan butir yang belum terbaca secara manual.', '', block.location);
      continue;
    }
    const first = firstSource === undefined && proposal.questions.length === 0;
    firstSource ??= { text, location: block.location };
    const unmarked = text.replace(letterMarker, '').trim();
    const numbered = numberMarker.test(text) || Boolean(block.list?.ordered && /^\d+[.)]?$/u.test(block.list.label));
    const label = text.replace(numberMarker, '').trim();
    const next = lines[index + 1];
    const authoredTitle = /^(?:judul|title)\s*:\s*/iu;
    if (!proposal.title && (authoredTitle.test(text) || (first && !numbered && !instructionsHeading.test(text)
      && !identityHeading.test(unmarked) && !textSection.test(text) &&
      (block.headingLevel === 1 || /^title$/iu.test(block.styleName ?? '') || titlePattern.test(text))))) {
      proposal.title = text.replace(authoredTitle, '');
      if (proposal.title.length > SURVEY_FIELD_LIMIT.title) warn('field_too_long', 'Judul maksimal 200 karakter. Persingkat sebelum membuat draf.', text, block.location);
    } else if (!proposal.purpose && purposeHeading.test(text) && text.replace(purposeHeading, '').trim()) {
      finishPending();
      proposal.purpose = text.replace(purposeHeading, '');
      if (proposal.purpose.length > SURVEY_FIELD_LIMIT.purpose) warn('field_too_long', 'Tujuan survei terlalu panjang. Persingkat sebelum membuat draf.', text, block.location);
    } else if (identityHeading.test(unmarked) || identityField.test(text) || (mode === 'identity' && !instructionsHeading.test(unmarked)
      && !textSection.test(label.replace(letterMarker, '')) && !label.includes('?') && !sharedHeading.test(text))) {
      finishPending();
      if (identityHeading.test(unmarked)) mode = 'identity';
      unmapped(text, block.location, 'Identitas tidak mengubah pengaturan responden. Periksa pengaturan identitas di Susun bila diperlukan.', 'paragraph', 'identity_not_imported');
    } else if (instructionsHeading.test(unmarked)) {
      finishPending();
      mode = 'instructions';
      instructions.push(text);
      instructionsSource ??= { text, location: block.location };
    } else if (textSection.test(label.replace(letterMarker, '')) || !numbered && (block.headingLevel || /^#{1,6}\s/u.test(text))) {
      finishPending();
      section = text.replace(/^#{1,6}\s+/u, '');
      shared = [];
      sharedUnsupported = false;
      awaitingShared = false;
      mode = 'normal';
    } else if (sharedHeading.test(text) || unsupported.test(text) && !numbered && !pending) {
      finishPending();
      const choices = text.replace(sharedHeading, '');
      shared = choices === text || !choices.trim() ? [] : listedOptions(choices, legend);
      if (/^(?:skala|answer scale)\b/iu.test(text)) shared = shared.map(scoreNumericLabel);
      if (shared.length === 1) {
        unmapped(text, block.location, 'Daftar pilihan bersama belum jelas. Tambahkan pemisah titik koma atau pilihan berhuruf, atau edit pilihan saat meninjau.');
        shared = [];
      }
      awaitingShared = !shared.length && choices.trim() === '';
      sharedUnsupported = unsupported.test(text);
      if (sharedHeading.test(text)) mode = 'normal';
      instructions.push(text);
      instructionsSource ??= { text, location: block.location };
    } else if (!pending && addLegend(text, legend)) {
      instructions.push(text);
      instructionsSource ??= { text, location: block.location };
    } else if ((letterMarker.test(text) || block.list && (!block.list.ordered || /^[a-z][.)]$/iu.test(block.list.label)))
      && (pending || awaitingShared)) {
      (pending?.options ?? shared).push(optionOf(unmarked, legend));
    } else if (pending && freeText.test(text) && /^(?:jawaban|answer|\[|_|\.{4})/iu.test(text)) {
      pending.text += ` ${text}`;
    } else if ((numbered && (mode !== 'instructions' || label.includes('?') || freeText.test(label) || inlineOptions(label, legend).options.length > 0 ||
      (next?.kind === 'paragraph' && letterMarker.test(next.text.trim()))))
      || (!numbered && (text.endsWith('?') || freeText.test(text)) && mode !== 'instructions')) {
      finishPending();
      awaitingShared = false;
      mode = 'normal';
      const line = inlineOptions(label, legend);
      pending = { text: line.label, source: block.location, options: line.options, unsupported: unsupported.test(label) };
    } else if (mode === 'instructions') {
      instructions.push(block.list ? `${block.list.label} ${text}` : text);
    } else {
      unmapped(text, block.location, 'Teks ini belum dikenali. Gunakan sebagai judul, petunjuk, atau butir bila sesuai.');
    }
  }
  finishPending();
  proposal.instructions = instructions.join('\n');
  if (instructionsSource && proposal.instructions.length > SURVEY_FIELD_LIMIT.instructions) {
    warn('field_too_long', 'Petunjuk pengisian terlalu panjang. Persingkat sebelum membuat draf.', instructionsSource.text, instructionsSource.location);
  }
  if (!proposal.title) warn('title_missing', 'Judul tidak dikenali. Isi judul sebelum membuat draf.', firstSource?.text ?? '', firstSource?.location ?? {});
  if (!proposal.questions.length) warn('questions_missing', 'Belum ada butir yang dikenali. Tambahkan butir dari sumber sebelum membuat draf.', firstSource?.text ?? '', firstSource?.location ?? {});
  return proposal;
}
