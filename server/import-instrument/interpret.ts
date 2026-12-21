import type {
  DecodedInstrument, ImportLocation, ImportParagraphBlock, ImportProposal, ImportProposalOption,
  ImportProposalQuestion, ImportSourceKind, ImportTableBlock, ImportUnmappedBlock, ImportWarning, ImportWarningCode,
} from './types.ts';
import { IMPORT_MAX_OPTIONS, IMPORT_MAX_QUESTIONS, excerptOf, importLimit } from './types.ts';
import { SURVEY_FIELD_LIMIT } from '../survey-field-limits.ts';
import { pdfDirection, pdfQuestionHeader } from './pdf-layout.ts';
import { numberedResponseBlank, pdfScoringField } from './pdf-scales.ts';
import { instructionScaleRange, looksLikeInstructions } from './instructions.ts';

const questionHeader = /^(?:pertanyaan|pernyataan|butir|question|statement|item)(?:\s*\/\s*(?:pertanyaan|pernyataan))*$/iu;
const optionsHeader = /^(?:pilihan(?: jawaban)?|options?|choices?)$/iu;
const scoresHeader = /^(?:skor|scores?)$/iu;
const metadataHeader = /^(?:keterangan|catatan|komentar|rubrik|remarks?|notes?|comments?)$/iu;
const numberHeader = /^(?:no\.?|nomor|number|#)$/iu;
const dimensionHeader = /^(?:dimensi|dimension|domain|subscale|aspek|aspect|faktor|factor)\s+[^.!?]+$/iu;
const numberMarker = /^(?:\(?\d{1,3}[.)]|\d{1,3}\s*[-:])\s+/u;
const letterMarker = /^(?:\(?[a-z][.)]|[-*\u2022])\s+/iu;
const answerBlank = /(?<!_)_{3,}(?![\p{L}\p{N}_])|(?<![\p{L}\p{N}_])_{3,}(?!_)|(?<!\S)[.\u2026]{4,}(?!\S)|\.{4,}(?=\s*$)|\.{5,}(?=\()/u;
const freeTextCue = /\[(?:jawaban (?:bebas|singkat)|teks (?:bebas|singkat)|isian|free text|short answer)\]|\b(?:jawaban (?:bebas|singkat)|isian singkat|free text|short answer)\s*:?\s*$/iu;
const freeText = new RegExp(`${freeTextCue.source}|_{3,}|\\.{4,}`, 'iu');
const surroundedAnswerBlank = new RegExp(`\\s*(?:${answerBlank.source})\\s*`, 'gu');
const requiredText = /\[(?:wajib|required)\]/iu;
const unsupported = /(?:pilih (?:lebih (?:dari )?satu|semua|beberapa)|pilihan ganda kompleks|(?:centang|check) (?:semua|all)|select (?:all|multiple)|multiple answers|unggah (?:berkas|file)|urutkan (?:pilihan|jawaban)|rank (?:the|these))/iu;
const singleSelection = /\b(?:pilih (?:tepat |salah )?satu|(?:select|choose) (?:exactly |only )?one)\b/iu;
const checkbox = /[\u25a1\u2610]|\[\s*\]/u;
const instructionsHeading = /^(?:petunjuk(?: pengisian)?|cara pengisian|instruksi|instructions?)\s*(?::\s*|$)/iu;
const identityHeading = /^(?:identitas|biodata|data (?:diri|responden)|respondent (?:details|information))\b/iu;
const identityField = /^(?:nama(?: lengkap)?|kelas|usia|umur|jenis kelamin|email|e-mail|alamat|sekolah|program keahlian)\s*:/iu;
const pdfIdentityField = /^(?:nama (?:responden|validator)|tanggal(?: pengisian)?)\s*:/iu;
const respondentNameField = /^(?:nama(?: lengkap)?(?: responden)?|(?:full |respondent )?name)\s*(?:[[(]\s*(wajib|required|opsional|optional|tidak wajib)\s*[\])]\s*)?[:\uFF1A]\s*[_.\u2026\s]*$/iu;
const textSection = /^(?:bagian|section|subbagian|aspek|dimensi)\s+\S/iu;
const enumeratedSection = /^([A-Z]|[IVX]{2,5})[.)]\s+\p{Lu}[^?!_:;]{0,119}$/u;
const romanSections = ['I', 'II', 'III', 'IV', 'V', 'VI', 'VII', 'VIII', 'IX', 'X'];
const sharedHeading = /^(?:pilihan(?: jawaban)?(?: bersama| untuk [^:]+)?|skala(?: jawaban| untuk [^:]+)?|opsi(?: jawaban)?|shared (?:choices|options)|answer scale)\s*:\s*/iu;
const titlePattern = /^(?:(?:survei|survey|angket|kuesioner|questionnaire|instrumen)\b|(?:skala|scale)\s+\p{L})/iu;
const abbreviatedTitle = /^(?:[A-Z]{2,10}|\p{Lu}(?:\s+\p{Lu}){1,9})\s*[-\u2013]\s*(?:\d{1,2}|[A-Z]{1,3})$/u;
const genericTitle = /^(?:survei|survey|angket|kuesioner|questionnaire|instrumen|skala|scale)[.:]?$/iu;
const purposeHeading = /^(?:tujuan(?: survei)?|purpose)\s*:\s*/iu;
const numericLabel = /^[+-]?\d+(?:[.,]\d+)?$/u;
const pdfBlank = /^(?:_{3}|[.\u2026]{3})[_.\u2026\s]*$/u;
const pdfChoiceMarker = /(?:^|\s)(?:[\u25a1\u25cb\u25ef\u2610]|\(\s*\)|\[\s*\])\s*/gu;

function stripAnswerBlanks(text: string): string {
  return text.replace(surroundedAnswerBlank, ' ').trim();
}
const pdfReviewHeading = /^(?:komentar(?: dan saran)?|kesimpulan)\b[^?]*:/iu;
const pdfCondition = /^(?:\(?\d{0,3}[a-z][.)]\s+)?((?:jika|apabila|bila|kalau)\s+(?:pernah|belum|ya|tidak))\b(?:(\s*[,:\-\u2013\u2014]\s*)(\S.*))?/iu;
const pdfBinary = /\?\s*(?:\(\s*)?(?:(pernah)\s*\/\s*(belum)|(ya)\s*\/\s*(tidak))\s*(?:\)\s*)?$/iu;
const scoredOptionSuffix = /\s[+-]?\d+(?:[.,]\d+)?\s*$/u;
const pdfTrailingChoice = /\[\s*\]$/u;
const pdfRatingCriterion = /^\(?([a-z])[.)]\s+(.+?)\s*\[\s*\]$/iu;
const pdfOpenClosingPrompt = /^(?:terakhir|sebagai penutup)[,:]\s+.*\b(?:apa yang (?:ingin|akan)|saran|masukan)\b.*\?$/iu;
const pdfSectionPrefix = /^(?:bagian|section|subbagian)\s+[\p{L}\d]+[.:]\s*/iu;
const pdfRatingRange = /\b(?:skala|(?:beri(?:kan)?|isi(?:kan)?)\s+(?:nilai|skor))\s+(\d{1,3})(?:\s*\(([^()]+)\))?\s*(?:[-\u2013\u2014]|sampai(?:\s+dengan)?|hingga|s\.d\.)\s*(\d{1,3})(?:\s*\(([^()]+)\))?(?![\d.,]\d|\d)/iu;
const definedRatingRange = /\b(?:skala|scale)\s*:?\s*(\d{1,3})\s*=\s*(\p{L}[^=]*?)\s*(?:\.{3}|\u2026|sampai(?:\s+dengan)?|hingga)\s*(\d{1,3})\s*=\s*(\p{L}[^=]*?)\.?\s*$/iu;
const neutralRating = /^(?:n|netral|ragu[ -]?ragu|cukup|biasa saja|tidak yakin|neutral)$/iu;
// Each scale lists its levels from highest to lowest, independent of source order.
const agreementScale = [
  /^(?:ss|sangat setuju|strongly agree)$/iu, /^(?:s|setuju|agree)$/iu,
  /^(?:n|netral|ragu[ -]?ragu|cukup|biasa saja|tidak yakin|neutral|neither agree nor disagree)$/iu,
  /^(?:ts|tidak setuju|disagree)$/iu, /^(?:sts|sangat tidak setuju|strongly disagree)$/iu,
];
const frequencyScale = [
  /^(?:sl|selalu|always)$/iu, /^(?:sr|sering|often)$/iu, /^(?:kk|kadang(?:[ -]kadang)?|sometimes)$/iu,
  /^(?:jr|jarang|rarely)$/iu, /^(?:tp|tidak pernah|never)$/iu,
];
const satisfactionScale = [
  /^(?:sangat puas|very satisfied)$/iu, /^(?:puas|satisfied)$/iu, neutralRating,
  /^(?:(?:tidak|kurang) puas|dissatisfied)$/iu, /^(?:sangat tidak puas|very dissatisfied)$/iu,
];
const qualityScale = [
  /^(?:sangat baik|very good)$/iu, /^(?:baik|good)$/iu, neutralRating,
  /^(?:buruk|(?:tidak|kurang) baik|poor)$/iu, /^(?:sangat buruk|sangat tidak baik|very poor)$/iu,
];
const polarityScale = [
  /^(?:paling positif|most positive|sangat positif|very positive)$/iu,
  /^(?:positif|positive)$/iu, /^(?:tengah|midpoint|n|netral|neutral)$/iu,
  /^(?:negatif|negative)$/iu,
  /^(?:paling negatif|most negative|sangat negatif|very negative)$/iu,
];

function ordinalRanks(labels: string[], scale: RegExp[], bipolar = false): number[] | undefined {
  if (labels.length < 2) return;
  const ranks = labels.map((label) => scale.findIndex((rank) => rank.test(label)));
  if (ranks.includes(-1) || new Set(ranks).size !== ranks.length) return;
  if (bipolar && !(ranks.some((rank) => rank < 2) && ranks.some((rank) => rank > 2))) return;
  return ranks;
}

function ratingRangeOf(text: string): ImportProposalOption[] {
  const match = definedRatingRange.exec(text) ?? pdfRatingRange.exec(text);
  if (!match) return [];
  const [, start, startLabel, end, endLabel] = match;
  const first = Number(start);
  const step = Number(end) < first ? -1 : 1;
  const size = Math.abs(Number(end) - first) + 1;
  if (size < 2 || size > IMPORT_MAX_OPTIONS) return [];
  return Array.from({ length: size }, (_, i) => ({
    label: (i === 0 ? startLabel?.trim() : i === size - 1 ? endLabel?.trim() : undefined) || String(first + step * i),
    value: first + step * i,
  }));
}

function markedOptions(text: string, legend: ReadonlyMap<string, ImportProposalOption>): ImportProposalOption[] {
  const markers = [...text.matchAll(pdfChoiceMarker)];
  if (!markers.length || markers[0].index !== 0) return [];
  const options = markers.map((marker, index) =>
    optionOf(text.slice(marker.index + marker[0].length, markers[index + 1]?.index), legend));
  return options.every(({ label }) => label) ? options : [];
}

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

function separateScores(choices: string, scores: string): ImportProposalOption[] {
  const labels = choices.split(';').map((label) => label.trim());
  const values = scores.split(';').map((score) => scoreNumericLabel({ label: score.trim(), value: null }).value);
  if (labels.length < 2 || labels.length !== values.length || labels.some((label) => !label) || values.includes(null)) return [];
  return labels.map((label, index) => ({ label, value: values[index] }));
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

function addPdfLegend(text: string, legend: Map<string, ImportProposalOption>): boolean {
  const definitions = [...text.matchAll(/(?:^|[\s;:])([A-Z]{1,5}|\d{1,2})\s*=\s*/gu)];
  if (definitions.length < 2) return addLegend(text, legend);
  for (const [index, definition] of definitions.entries()) {
    const key = definition[1];
    const value = text.slice(definition.index + definition[0].length, definitions[index + 1]?.index)
      .split(/[.;](?=\s|$)/u, 1)[0].trim().replace(/[;,|]+$/u, '').trim();
    if (!value) continue;
    if (numericLabel.test(key)) legend.set(key, { label: value, value: Number(key) });
    else if (numericLabel.test(value)) legend.set(key, { label: key, value: Number(value.replace(',', '.')) });
    else legend.set(key, optionOf(value, new Map()));
  }
  return true;
}

function numberedLegendOf(lines: ReturnType<typeof paragraphLines>, start: number) {
  const options: ImportProposalOption[] = [];
  let end = start;
  for (; end < lines.length; end++) {
    const block = lines[end];
    if (block.kind !== 'paragraph' || block.list || block.location.page !== lines[start].location.page) break;
    const match = /^\s*(\d{1,2})\s*(?:[:=]|[-\u2013\u2014](?=\s))\s*(\p{L}[^:!?]{0,100})$/u.exec(block.text);
    if (!match || options.length && Number(match[1]) !== (options.at(-1)?.value ?? 0) + 1) break;
    options.push({ label: match[2].trim().replace(/[.;]$/u, ''), value: Number(match[1]) });
    if (options.length > IMPORT_MAX_OPTIONS) return;
  }
  if (options.length < 3) return;
  return { options, end };
}

function paragraphLines(document: DecodedInstrument) {
  return document.blocks.flatMap((block): Array<ImportParagraphBlock | ImportTableBlock> => block.kind === 'table'
    ? [block]
    : block.text.split('\n').map((text, index) => ({ ...block, text, list: index === 0 ? block.list : undefined })));
}

function spreadsheetPreamble(document: DecodedInstrument): DecodedInstrument {
  return { ...document, blocks: document.blocks.flatMap((block): DecodedInstrument['blocks'] => {
    if (block.kind !== 'table') return [block];
    const header = block.rows.findIndex((row) => row.cells.some(({ text }) => questionHeader.test(text)));
    const before = header < 0 ? block.rows : block.rows.slice(0, header);
    const paragraphs: ImportParagraphBlock[] = before.flatMap((row) => {
      const values = row.cells.filter(({ text }) => text);
      return values.length === 1 ? [{
        kind: 'paragraph', index: block.index, text: values[0].text,
        location: { ...block.location, row: row.index, column: values[0].column + 1 },
      }] : [];
    });
    const used = new Set(paragraphs.map(({ location }) => location.row));
    const rows = block.rows.filter(({ index }) => !used.has(index));
    return rows.some((row) => row.cells.some(({ text }) => text)) ? [...paragraphs, { ...block, rows }] : paragraphs;
  }) };
}

export function interpretInstrument(document: DecodedInstrument, kind: ImportSourceKind): ImportProposal {
  const proposal: ImportProposal = {
    title: '', purpose: '', object_label: '', instructions: '', questions: [], warnings: [], unmappedBlocks: [],
    source: { kind, blockCount: document.blocks.length },
  };
  const warn = (code: ImportWarningCode, message: string, text: string, location: ImportLocation,
    questionKey?: string, details?: Pick<ImportWarning, 'direction'>) => {
    proposal.warnings.push({ id: `w${proposal.warnings.length + 1}`, code, message, excerpt: excerptOf(text), location, questionKey, ...details });
  };
  for (const warning of document.warnings ?? []) warn(warning.code, warning.message, warning.excerpt, warning.location);
  if (document.template) {
    proposal.title = document.template.title;
    proposal.questions = document.template.questions;
    proposal.unmappedBlocks = document.template.unmappedRows.map((row, index) => ({ ...row, id: `u${index + 1}`, kind: 'table' }));
    if (!proposal.questions.length) warn('questions_missing', 'Belum ada baris pertanyaan yang valid. Periksa lembar instrumen, lalu unggah lagi.', '', {});
    return proposal;
  }
  const newerDocument = kind !== 'pdf' && kind !== 'docx' && kind !== 'text';
  const spreadsheet = kind === 'xlsx' || kind === 'ods' || kind === 'csv';
  const unmapped = (text: string, location: ImportLocation, reason: string, blockKind: 'paragraph' | 'table' = 'paragraph',
    code: ImportWarningCode = 'unclassified_block', questionKey?: string, details?: Pick<ImportWarning, 'direction'>): ImportUnmappedBlock => {
    const block: ImportUnmappedBlock = {
      id: `u${proposal.unmappedBlocks.length + 1}`, kind: blockKind, text, location, reason,
      ...(code === 'question_direction' || code === 'question_extra_cells' ? { noteCode: code, questionKey } : {}),
    };
    proposal.unmappedBlocks.push(block);
    warn(code, reason, text, location, questionKey, details);
    return block;
  };
  const legend = new Map<string, ImportProposalOption>();
  let numberedLegend: ImportProposalOption[] = [];
  let pdfBlankLegend: { options: ImportProposalOption[]; page?: number; next?: number } | undefined;
  let shared: ImportProposalOption[] = [];
  let sharedIsScale = false;
  let sectionRange: ImportProposalOption[] = [];
  let sharedUnsupported = false;
  let documentUnsupported = false;
  let documentSingleSelection = false;
  let sectionSingleSelection = false;
  let awaitingShared = false;
  let section = '';
  let sectionMarkers: readonly string[] = [];
  let nextSectionMarker = 0;
  let mode: 'identity' | 'instructions' | 'normal' = 'normal';
  let pending: {
    text: string; source: ImportLocation; options: ImportProposalOption[]; unsupported: boolean;
    condition?: string; checkbox?: boolean; singleSelection?: boolean; layoutReview?: string;
  } | undefined;
  let criteria: { options: ImportProposalOption[]; page?: number; nextLetter: number } | undefined;
  let reviewNote: { lines: string[]; source: ImportLocation } | undefined;
  const instructions: string[] = [];
  let firstSource: { text: string; location: ImportLocation } | undefined;
  let instructionsSource: { text: string; location: ImportLocation } | undefined;
  let proposalTextSize = 0;

  function addQuestion(text: string, source: ImportLocation, ownOptions: ImportProposalOption[], unsupportedShape: boolean, declaredScale = false, questionSection = section) {
    if (proposal.questions.length >= IMPORT_MAX_QUESTIONS || ownOptions.length > IMPORT_MAX_OPTIONS) {
      throw importLimit(`Instrumen maksimal ${IMPORT_MAX_QUESTIONS} pertanyaan dengan ${IMPORT_MAX_OPTIONS} pilihan per pertanyaan.`);
    }
    const isFree = freeText.test(text);
    const required = requiredText.test(text);
    const label = stripAnswerBlanks(text.replace(requiredText, '').replace(freeTextCue, ''));
    const options = ownOptions.map((option) => ({ ...option, label: stripAnswerBlanks(option.label) }));
    const labels = options.map(({ label }) => label.replace(/\s+/gu, ' ').trim());
    const agreement = ordinalRanks(labels, agreementScale, !declaredScale && kind !== 'pdf');
    const ranks = agreement ?? ordinalRanks(labels, frequencyScale)
      ?? ordinalRanks(labels, satisfactionScale, !declaredScale)
      ?? ordinalRanks(labels, qualityScale, !declaredScale)
      ?? ordinalRanks(labels, polarityScale, !declaredScale);
    const suggestedScores = !unsupportedShape && !isFree && options.length >= 2
      && options.every(({ value }) => value === null) && ranks !== undefined;
    if (suggestedScores) {
      const scores = ranks.map((rank) => 1 + ranks.filter((other) => other > rank).length);
      options.forEach((option, index) => { option.value = scores[index]; });
    }
    proposalTextSize += label.length + questionSection.length + options.reduce((sum, option) => sum + option.label.length, 0);
    if (proposalTextSize > 300_000) throw importLimit();
    const frequency = options.filter(({ label: choice }) => /^(?:selalu|sering|kadang(?:[ -]kadang)?|jarang|tidak pernah|always|often|sometimes|rarely|never)$/iu.test(choice)).length >= 2;
    const scaleLabels = options.every(({ label: choice }) => numericLabel.test(choice)
      || /\b(?:setuju|puas|baik|buruk|agree|satisfi(?:ed|cation))\b/iu.test(choice)
      || newerDocument && /^(?:netral|sedang|ragu(?:[ -]ragu)?)$/iu.test(choice));
    const looksLikeScale = declaredScale || suggestedScores || ranks !== undefined || frequency || scaleLabels;
    const scores = options.flatMap(({ value }) => value === null ? [] : [value]);
    const hasScale = looksLikeScale && scores.length >= 2 && scores.length === options.length && new Set(scores).size === scores.length;
    let missingScaleEndpoints = false;
    if (hasScale) {
      for (const [index, option] of options.entries()) {
        const endpoint = index === 0 || index === options.length - 1;
        const numberOnly = numericLabel.test(option.label) && Number(option.label.replace(',', '.')) === option.value;
        if (numberOnly) option.label = '';
        if (endpoint && !option.label) missingScaleEndpoints = true;
      }
    }
    const distinctLabels = options.map((option) => option.label.toLocaleLowerCase('id')).filter((label) => !hasScale || label);
    const duplicate = new Set(distinctLabels).size < distinctLabels.length;
    const unknownScale = declaredScale && options.length >= 2 && !scores.length && !ranks;
    const incompleteScale = looksLikeScale && scores.length > 0 && !hasScale;
    const type = !label || unsupportedShape || duplicate || unknownScale || incompleteScale || (isFree && options.length > 0) ||
      (!hasScale && options.some((option) => !option.label)) || (options.length === 1)
      ? null : options.length >= 2 ? hasScale ? 'likert' : 'single_choice' : isFree ? 'short_text' : null;
    const question: ImportProposalQuestion = { key: `q${proposal.questions.length + 1}`, type, required, section: questionSection, label, hint: '', options, source };
    proposal.questions.push(question);
    if (type === 'likert' && missingScaleEndpoints) {
      warn('scale_endpoint_labels_missing', 'Label ujung skala belum ditemukan. Angka dari sumber dipertahankan. Cocokkan dengan dokumen jika perlu menambahkan label.', text, source, question.key);
    }
    if (suggestedScores) {
      warn('scores_suggested', 'Skor tidak tertulis di dokumen. Pilihan paling positif mendapat skor tertinggi.', text, source, question.key);
    }
    if (label.length > SURVEY_FIELD_LIMIT.questionLabel || questionSection.length > SURVEY_FIELD_LIMIT.section
      || options.some((option) => option.label.length > SURVEY_FIELD_LIMIT.optionLabel)) {
      warn('field_too_long', 'Teks butir, bagian, atau pilihan terlalu panjang. Persingkat sebelum membuat draf.', text, source, question.key);
    }
    if (unsupportedShape) {
      warn('unsupported_question_shape', 'Format jawaban mungkin tidak didukung. Pilih tipe yang sesuai secara manual atau hapus butir ini.', text, source, question.key);
    } else if (unknownScale) {
      warn('ambiguous_choices', 'Arah skala belum jelas dan skor tidak tertulis. Tentukan skor dari sumber sebelum menambah butir.', text, source, question.key);
    } else if (incompleteScale) {
      warn('ambiguous_choices', 'Skor skala belum lengkap atau ada skor yang sama. Cocokkan skor dengan sumber sebelum menambah butir.', text, source, question.key);
    } else if (!type) {
      warn('ambiguous_choices', 'Tipe atau pilihan jawaban belum jelas. Cocokkan dengan sumber, lalu pilih tipe dan lengkapi jawaban atau hapus butir ini.', text, source, question.key);
    }
    if (frequency && /(?:apakah.{0,35}setuju|seberapa\s+setuju|do you agree|how (?:much do you agree|strongly do you agree))/iu.test(label)) {
      warn('choice_semantics_mismatch', 'Butir meminta persetujuan, tetapi sumber memakai pilihan frekuensi. Pilihan asli dipertahankan; periksa kecocokannya.', text, source, question.key);
    }
    return question;
  }

  function finishPending() {
    if (!pending) return;
    const isFree = freeText.test(pending.text);
    const single = pending.singleSelection || singleSelection.test(pending.text) || sectionSingleSelection || documentSingleSelection;
    const unsupportedShape = pending.unsupported || (!isFree && (
      sharedUnsupported || documentUnsupported || (Boolean(pending.checkbox) && !single)
    ));
    const canUseRange = !pending.options.length && !isFree && !unsupportedShape && !pending.condition;
    const ownRange = canUseRange && /[?:.]\s*(?:skala|scale|beri(?:kan)?|isi(?:kan)?)(?:\s+|:)/iu.test(pending.text) ? ratingRangeOf(pending.text) : [];
    const options = pending.options.length || isFree || pending.condition ? pending.options : shared;
    const uncertainPrinted = kind === 'pdf' && options === pending.options && options.length >= 2 &&
      options.filter(({ label, value }) => value === null && scoredOptionSuffix.test(label)).length >= 2;
    if (ownRange.length || canUseRange && !options.length && sectionRange.length) {
      addRangeQuestion(pending.text, pending.source, ownRange.length ? ownRange : sectionRange);
    } else {
      const question = addQuestion(pending.text, pending.source, options, unsupportedShape || uncertainPrinted, options === shared && sharedIsScale);
      if (uncertainPrinted) {
        warn('pdf_layout_review', 'Angka di akhir pilihan bisa berupa skor, tetapi letaknya belum jelas. Cocokkan pilihan dan skor dengan sumber.', pending.text, pending.source, question.key);
      }
      if (question.type && pending.layoutReview) {
        warn('pdf_layout_review', pending.layoutReview, pending.text, pending.source, question.key);
      }
      if (pending.condition) {
        question.hint = pending.condition;
        warn('conditional_not_applied', 'Percabangan belum aktif. Pertanyaan ini akan tampil untuk semua responden.', pending.text, pending.source, question.key);
      }
    }
    pending = undefined;
  }

  function addRangeQuestion(text: string, source: ImportLocation, options: ImportProposalOption[]) {
    const question = addQuestion(text, source, options, false, true);
    warn('scale_range_expanded', 'Pilihan angka dibuat dari rentang di sumber. Angka di antaranya mengikuti rentang, bukan daftar skor terpisah.', text, source, question.key);
  }

  function finishReviewNote() {
    if (!reviewNote) return;
    unmapped(reviewNote.lines.join('\n'), reviewNote.source, 'Catatan penilaian dari sumber tidak dijadikan butir. Periksa sebelum membuat draf.');
    reviewNote = undefined;
  }

  function matrix(block: ImportTableBlock) {
    if (!newerDocument) {
      matrixSegment(block);
      return;
    }
    let start = 0;
    let seenHeader = false;
    for (const [index, row] of block.rows.entries()) {
      if (!row.cells.some(({ text }) => questionHeader.test(text))) continue;
      if (seenHeader) {
        matrixSegment({ ...block, rows: block.rows.slice(start, index) });
        start = index;
      }
      seenHeader = true;
    }
    matrixSegment(start ? { ...block, rows: block.rows.slice(start) } : block);
  }

  function matrixSegment(block: ImportTableBlock) {
    const rowText = (row: ImportTableBlock['rows'][number]) => row.cells.map((cell) => cell.text).filter(Boolean).join(' | ');
    const marker = kind === 'pdf' ? pdfQuestionHeader : questionHeader;
    const header = block.rows.findIndex((row) => row.cells.some((cell) => marker.test(cell.text.trim())));
    const col = block.rows[header]?.cells.find((cell) => marker.test(cell.text.trim()))?.column;
    if (header < 0 || col === undefined) {
      for (const row of block.rows) {
        const text = rowText(row);
        if (text) unmapped(text, { ...block.location, row: row.index }, 'Struktur tabel belum dikenali. Gunakan teks sumber untuk menambah atau memperbaiki butir.', 'table');
      }
      return;
    }
    const headerCells = block.rows[header].cells;
    const numberColumn = headerCells.find((cell) => cell.column < col && numberHeader.test(cell.text))?.column;
    const aspectColumn = kind === 'pdf' ? headerCells.find((cell) => /^(?:aspek|aspect)$/iu.test(cell.text))?.column : undefined;
    const direction = headerCells.find((cell) => pdfDirection.test(cell.text) && (kind === 'pdf' ||
      block.rows.slice(header + 1).some((row) => row.cells.some((value) =>
        value.column === cell.column && /^[+\-\u2212\u2013]$/u.test(value.text)))));
    const heading = headerCells.filter((cell) => cell.column > col && cell.text && cell !== direction && !metadataHeader.test(cell.text));
    const answeredHeading = heading.find((cell) => /^(?:jawaban|pilihan(?: jawaban)?|answer|response)$/iu.test(cell.text));
    const choiceColumns = spreadsheet ? headerCells.filter((cell) => optionsHeader.test(cell.text)) : [];
    const scoreColumns = spreadsheet ? headerCells.filter((cell) => scoresHeader.test(cell.text)) : [];
    const pairedColumns = choiceColumns.length === 1 && scoreColumns.length === 1;
    const ambiguousPair = choiceColumns.length > 1 || choiceColumns.length > 0 && scoreColumns.length > 1;
    let start = header + 1;
    const delimitedGroup = (kind === 'csv' || kind === 'md') && answeredHeading &&
      (block.rows[start]?.cells.filter((cell) => cell.column >= answeredHeading.column && cell.text).length ?? 0) > 1;
    const choices = answeredHeading && heading.length === 1 && (answeredHeading.colSpan > 1 || delimitedGroup)
      ? (block.rows[start++]?.cells.filter((cell) => cell.column >= answeredHeading.column &&
        (delimitedGroup || cell.column < answeredHeading.column + answeredHeading.colSpan) && cell.text) ?? [])
      : heading.filter((cell) => cell !== answeredHeading && !(spreadsheet && scoresHeader.test(cell.text)));
    const headerOptions = choices.map((cell) => {
      const option = optionOf(cell.text, legend);
      const expanded = option.value !== null ? legend.get(option.label.toUpperCase()) : undefined;
      return expanded ? { label: expanded.label, value: option.value } : option;
    });
    const legendForHeadings = headerOptions.map((option) => numberedLegend.find(({ label }) =>
      label.toLocaleLowerCase('id').replace(/\s+/gu, ' ') === option.label.toLocaleLowerCase('id').replace(/\s+/gu, ' ')));
    const headingsHaveLegend = headerOptions.length >= 2 && legendForHeadings.every((option) => option !== undefined);
    if (headingsHaveLegend) {
      for (const [index, option] of legendForHeadings.entries()) {
        if (headerOptions[index].value === null && option) headerOptions[index] = option;
      }
    }
    const options = headerOptions.every(({ label }) => numericLabel.test(label)) ? headerOptions.map(scoreNumericLabel) : headerOptions;
    const compactPdfScale = kind === 'pdf' && choices.length >= 2 && choices.every((cell) => /^\d{1,2}\s*=\s*\p{L}{1,5}$/u.test(cell.text));
    const tableIsScale = Boolean(direction) || headingsHaveLegend || compactPdfScale ||
      kind === 'pdf' && choices.length > 0 && choices.every((cell) => numericLabel.test(cell.text));
    if (kind === 'pdf') {
      warn('pdf_table_approximated', 'Kolom tabel PDF diperkirakan dari posisi teks. Cocokkan urutan butir dan pilihan dengan dokumen.', rowText(block.rows[header]), block.location);
    }
    for (const row of block.rows.slice(0, header)) {
      if (rowText(row)) unmapped(rowText(row), { ...block.location, row: row.index }, 'Baris sebelum kepala tabel belum dipetakan.', 'table');
    }
    let aspect = '';
    for (const row of block.rows.slice(start)) {
      const source = { ...block.location, row: row.index };
      const populated = row.cells.filter(({ text }) => text);
      const single = populated.length === 1 ? populated[0] : undefined;
      const rowSection = row.section || (single && (
        (newerDocument || numberColumn !== undefined) && (textSection.test(single.text) || dimensionHeader.test(single.text)) ||
        single.colSpan > 1 && single.column <= col && single.column + single.colSpan > col && !/[?!]$/u.test(single.text)
      ) ? single.text : '');
      if (rowSection) {
        section = rowSection;
        aspect = '';
        continue;
      }
      aspect = row.cells.find((cell) => cell.column === aspectColumn)?.text || aspect;
      const label = row.cells.find((cell) => cell.column === col)?.text.replace(/\s+/gu, ' ').trim();
      if (!label) {
        if (rowText(row)) unmapped(rowText(row), source, 'Tidak ada teks butir pada kolom pertanyaan. Periksa baris ini.', 'table');
        continue;
      }
      if (ambiguousPair) {
        unmapped(rowText(row), source, 'Ada beberapa kolom pilihan atau skor. Tentukan pasangan kolom sebelum menambah butir.', 'table');
        continue;
      }
      const byColumn = !pairedColumns ? undefined : separateScores(
        row.cells.find((cell) => cell.column === choiceColumns[0].column)?.text ?? '',
        row.cells.find((cell) => cell.column === scoreColumns[0].column)?.text ?? '',
      );
      if (byColumn && !byColumn.length) {
        unmapped(rowText(row), source, 'Pisahkan pilihan dan skor dengan titik koma. Isi satu skor untuk setiap pilihan sesuai urutannya.', 'table');
        continue;
      }
      const extra = row.cells.filter((cell) => cell.column !== direction?.column && cell.text && !/^[_ .]+$/u.test(cell.text)
        && (cell.column > col || headerCells.some((head) => head.column === cell.column && metadataHeader.test(head.text)))
        && !(pairedColumns && (cell.column === choiceColumns[0].column || cell.column === scoreColumns[0].column)));
      const binary = newerDocument ? pdfBinary.exec(label) : null;
      const line = binary ? binaryOptions(label, binary) : inlineOptions(label, legend);
      const rowOptions = byColumn ?? (line.options.length ? line.options
        : newerDocument && freeText.test(label) ? [] : options.length ? options : freeText.test(label) ? [] : shared);
      const question = addQuestion(line.label, source, rowOptions, unsupported.test(label) || sharedUnsupported || documentUnsupported,
        rowOptions === options && tableIsScale || rowOptions === shared && sharedIsScale, aspect || section);
      if (rowOptions === options && compactPdfScale && options.some(({ label }) => /^(?:\p{Lu}){1,5}$/u.test(label))) {
        warn('pdf_scale_labels_unresolved', 'Skor dan singkatan tercetak dipertahankan. Periksa apakah label jawaban perlu diperjelas sesuai legenda.', label, source, question.key);
      }
      const directionSign = row.cells.find((cell) => cell.column === direction?.column)?.text;
      if (direction && directionSign) {
        const detail = { heading: direction.text, sign: directionSign };
        unmapped(`${label} | ${directionSign}`, { ...source, column: direction.column + 1 },
          `Kolom arah (${detail.heading}: ${detail.sign}) di sumber tidak diterapkan ke skor. Periksa arah butir sebelum memakai skornya.`,
          'table', 'question_direction', question.key, { direction: detail });
      }
      if (extra.length) {
        const details = extra.map((cell) => {
          const heading = headerCells.find((head) => head.column === cell.column)?.text;
          return heading && metadataHeader.test(heading) ? `${heading}: ${cell.text}` : cell.text;
        }).join(' | ');
        const message = `Isi sel tambahan tidak diterapkan: ${excerptOf(details, 200)}. Cocokkan dengan sumber.`;
        unmapped(`${label} | ${details}`, source, message, 'table', 'question_extra_cells', question.key);
      }
    }
  }

  function binaryOptions(label: string, binary: RegExpExecArray) {
    return {
      label: label.slice(0, binary.index + 1),
      options: [binary[1] ?? binary[3], binary[2] ?? binary[4]].map((choice) => ({ label: choice, value: null })),
    };
  }

  const lines = paragraphLines(spreadsheet ? spreadsheetPreamble(document) : document);
  let legendEndsAt = 0;
  for (const [index, block] of lines.entries()) {
    if (index < legendEndsAt) continue;
    if (block.kind === 'table') {
      finishPending();
      finishReviewNote();
      criteria = undefined;
      matrix(block);
      mode = 'normal';
      continue;
    }
    const text = block.text.trim();
    if (kind === 'pdf') {
      if (reviewNote && (reviewNote.source.page !== block.location.page || block.headingLevel || textSection.test(text) || numberMarker.test(text))) {
        finishReviewNote();
      }
      if (pdfReviewHeading.test(text)) {
        finishPending();
        finishReviewNote();
        reviewNote = { lines: [], source: block.location };
      }
      if (reviewNote) {
        if (text && !pdfBlank.test(text)) reviewNote.lines.push(text);
        continue;
      }
    }
    if (!text) {
      if (kind === 'pdf' && block.location.row === undefined) warn('blank_pdf_page', 'Tidak ada teks terbaca di halaman ini. Periksa dokumen dan tambahkan butir yang belum terbaca secara manual.', '', block.location);
      continue;
    }
    const first = firstSource === undefined && proposal.questions.length === 0;
    firstSource ??= { text, location: block.location };
    if (block.pdfScaleInstructions) {
      instructions.push(text);
      instructionsSource ??= { text, location: block.location };
      continue;
    }
    if (block.pdfInstructionChoiceRange) {
      const range = instructionScaleRange(text);
      const reason = range
        ? `Petunjuk menyebut ${range.join('\u2013')}, tetapi pilihan jawaban memakai ${block.pdfInstructionChoiceRange.join('\u2013')}.`
        : 'Rentang di petunjuk tidak sesuai dengan pilihan jawaban.';
      unmapped(text, block.location, reason, 'paragraph', 'instruction_scale_conflict').choiceRange = block.pdfInstructionChoiceRange;
      continue;
    }
    if (kind === 'pdf' && block.pdfResponseLegend) {
      finishPending();
      pdfBlankLegend = { options: block.pdfResponseLegend, page: block.location.page };
      instructions.push(block.pdfResponseLegend.map(({ label, value }) => `${value} = ${label}`).join('; '));
      instructionsSource ??= { text, location: block.location };
      continue;
    }
    const leadingBlank = kind === 'pdf' ? numberedResponseBlank.exec(text) : null;
    if (leadingBlank) {
      finishPending();
      const page = block.location.page;
      const n = Number(/^\d{1,3}/u.exec(text)?.[0]);
      const compatible = pdfBlankLegend && page !== undefined && pdfBlankLegend.page !== undefined
        && (page === pdfBlankLegend.page || page === pdfBlankLegend.page + 1 && n === pdfBlankLegend.next);
      if (compatible && pdfBlankLegend) {
        addQuestion(leadingBlank[1], block.location, pdfBlankLegend.options, documentUnsupported || sharedUnsupported, true);
        pdfBlankLegend.next = n + 1;
        pdfBlankLegend.page = page;
      } else {
        unmapped(text, block.location, 'Letak kolom jawaban mendahului butir dan skalanya belum jelas. Cocokkan dengan sumber.');
      }
      continue;
    }
    if (block.pdfLayoutUnresolved || kind === 'pdf' && pdfScoringField.test(text)) {
      finishPending();
      unmapped(text, block.location, block.pdfLayoutUnresolved
        ? 'Susunan kolom atau nomor butir belum jelas. Pisahkan butir sesuai sumber.'
        : 'Kolom atau penghitungan untuk petugas tidak dijadikan pertanyaan.');
      continue;
    }
    const definitions = (kind === 'docx' || kind === 'pdf') && numberedLegendOf(lines, index);
    if (definitions) {
      finishPending();
      numberedLegend = definitions.options;
      for (const option of numberedLegend) legend.set(String(option.value), option);
      if (kind === 'docx') {
        shared = numberedLegend;
        sharedIsScale = true;
        mode = 'normal';
      }
      legendEndsAt = definitions.end;
      instructions.push(...lines.slice(index, legendEndsAt).flatMap((line) => line.kind === 'paragraph' ? [line.text.trim()] : []));
      instructionsSource ??= { text, location: block.location };
      continue;
    }
    const unmarked = text.replace(letterMarker, '').trim();
    const numbered = numberMarker.test(text) || Boolean(block.list?.ordered && /^\d+[.)]?$/u.test(block.list.label));
    const label = text.replace(numberMarker, '').trim();
    const identityTitle = identityHeading.test(unmarked) || kind === 'pdf' && identityHeading.test(unmarked.replace(pdfSectionPrefix, ''));
    const fieldLabel = kind === 'pdf' ? label : text;
    const nameField = (mode === 'identity' || !numbered && !pending && proposal.questions.length === 0)
      ? respondentNameField.exec(label.replace(letterMarker, '')) : null;
    const next = lines[index + 1];
    const sectionMarker = kind !== 'pdf' && next?.kind === 'paragraph' && numberMarker.test(next.text.trim()) &&
      !awaitingShared && (!pending || freeText.test(pending.text)) ? enumeratedSection.exec(text)?.[1] : undefined;
    if (sectionMarker && !sectionMarkers.length && !pending && !proposal.questions.length) {
      if (sectionMarker === 'I') sectionMarkers = romanSections;
      else if (sectionMarker === 'A') sectionMarkers = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ'.split('');
    }
    const isEnumeratedSection = Boolean(sectionMarker && sectionMarker === sectionMarkers[nextSectionMarker]);
    if (kind === 'pdf') {
      const criterion = pdfRatingCriterion.exec(text);
      if (criteria && criterion && criteria.page === block.location.page && criterion[1].toLowerCase().charCodeAt(0) === criteria.nextLetter) {
        addRangeQuestion(criterion[2], block.location, criteria.options);
        criteria.nextLetter++;
        continue;
      }
      criteria = undefined;
      const nextCriterion = next?.kind === 'paragraph' && next.location.page === block.location.page && pdfRatingCriterion.exec(next.text.trim());
      if (nextCriterion && nextCriterion[1].toLowerCase() === 'a' && /:$/u.test(text) && !textSection.test(text)) {
        const range = ratingRangeOf(text);
        if (range.length) {
          finishPending();
          criteria = { options: range, page: block.location.page, nextLetter: 97 };
          instructions.push(text);
          instructionsSource ??= { text, location: block.location };
          mode = 'normal';
          continue;
        }
      }
      const condition = pdfCondition.exec(label);
      if (condition) {
        finishPending();
        if (condition[3]) {
          const body = inlineOptions(condition[3], legend);
          pending = { text: `${condition[1]}${condition[2]}${body.label}`, source: block.location,
            options: body.options, unsupported: unsupported.test(body.label), condition: condition[1] };
          mode = 'normal';
        } else {
          unmapped(text, block.location, 'Percabangan belum aktif dan pertanyaan lanjutan belum dikenali. Periksa teks sumber.', 'paragraph', 'conditional_not_applied');
        }
        continue;
      }
      if (!numbered && /\|[^|]*\|/u.test(text)) {
        finishPending();
        unmapped(text, block.location, 'Belum jelas apakah baris ini contoh atau pertanyaan. Periksa teks sumber.');
        continue;
      }
    }
    if (kind !== 'pdf' && pdfCondition.exec(label)?.[2]) {
      finishPending();
      unmapped(text, block.location, 'Percabangan belum aktif. Periksa petunjuk dari sumber sebelum menerbitkan survei.', 'paragraph', 'conditional_not_applied');
      continue;
    }
    const binary = pdfBinary.exec(label);
    const trailingChoices = kind === 'pdf' && /[:?]$/u.test(label) && next?.kind === 'paragraph' &&
      next.location.page === block.location.page && pdfTrailingChoice.test(next.text.trim());
    const trailingChoice = kind === 'pdf' && pending ? pdfTrailingChoice.exec(unmarked) : null;
    const pdfLegend = kind === 'pdf' && !pending && addPdfLegend(text, legend);
    const markedChoices = pending ? markedOptions(text, legend) : [];
    const authoredTitle = /^(?:judul|title)\s*:\s*/iu;
    const boldTitle = block.bold && !/[.:?!]$/u.test(text) && next?.kind === 'paragraph' &&
      (next.headingLevel === 2 || textSection.test(next.text.trim()));
    const beforeContent = index < 24 && !proposal.questions.length && !pending && !section && mode === 'normal' &&
      (block.location.page === undefined || block.location.page === 1);
    const candidate = !numbered && !instructionsHeading.test(text) && !identityTitle && !textSection.test(text)
      && !genericTitle.test(text) && !sharedHeading.test(text) && !freeText.test(text) && !/[?!]$/u.test(text);
    const questionnaireTitle = titlePattern.test(text) || /^(?:\p{L}+\s+){1,6}(?:scale|questionnaire)(?:\s+\([^()]+\))?$/iu.test(text);
    if (!proposal.title && (authoredTitle.test(text) || candidate && (
      first && (block.headingLevel === 1 || /^title$/iu.test(block.styleName ?? '') || boldTitle
        || kind === 'pdf' && /^(?:lembar|penilaian)\b/iu.test(text)) ||
      beforeContent && (questionnaireTitle || kind === 'pdf' && abbreviatedTitle.test(text)
        || kind === 'docx' && block.bold && /\s\([A-Z]{2,10}\)$/u.test(text))
    ))) {
      proposal.title = text.replace(authoredTitle, '');
      if (proposal.title.length > SURVEY_FIELD_LIMIT.title) warn('field_too_long', 'Judul maksimal 200 karakter. Persingkat sebelum membuat draf.', text, block.location);
    } else if (!proposal.purpose && purposeHeading.test(text) && text.replace(purposeHeading, '').trim()) {
      finishPending();
      proposal.purpose = text.replace(purposeHeading, '');
      if (proposal.purpose.length > SURVEY_FIELD_LIMIT.purpose) warn('field_too_long', 'Tujuan survei terlalu panjang. Persingkat sebelum membuat draf.', text, block.location);
    } else if (nameField || identityTitle || identityField.test(fieldLabel) || kind === 'pdf' && pdfIdentityField.test(fieldLabel) ||
      (mode === 'identity' && !instructionsHeading.test(unmarked)
      && !block.headingLevel && !pdfLegend
      && !textSection.test(label.replace(letterMarker, '')) && !label.includes('?') && !sharedHeading.test(text))) {
      finishPending();
      if (identityTitle) mode = 'identity';
      if (nameField && proposal.identityName !== 'optional') {
        proposal.identityName = /^(?:wajib|required)$/iu.test(nameField[1] ?? '') ? 'required' : 'optional';
      }
      unmapped(text, block.location, 'Cocokkan pengaturan identitas responden di Susun dengan sumber.', 'paragraph', 'identity_not_imported');
    } else if (instructionsHeading.test(unmarked) && !(pending && (unsupported.test(text) || singleSelection.test(text)))) {
      finishPending();
      mode = 'instructions';
      if (!section) {
        documentUnsupported ||= unsupported.test(text);
        documentSingleSelection ||= singleSelection.test(text);
      } else {
        sharedUnsupported ||= unsupported.test(text);
        sectionSingleSelection ||= singleSelection.test(text);
      }
      instructions.push(text);
      instructionsSource ??= { text, location: block.location };
    } else if (isEnumeratedSection || textSection.test(label.replace(letterMarker, '')) || !numbered && (block.headingLevel || /^#{1,6}\s/u.test(text))) {
      finishPending();
      if (isEnumeratedSection) nextSectionMarker++;
      section = text.replace(/^#{1,6}\s+/u, '');
      shared = [];
      sharedIsScale = false;
      sectionRange = kind === 'pdf' ? ratingRangeOf(text) : [];
      sharedUnsupported = unsupported.test(text);
      sectionSingleSelection = singleSelection.test(text);
      awaitingShared = false;
      mode = 'normal';
    } else if (!numbered && !markedChoices.length && !trailingChoice && !letterMarker.test(text)
      && (unsupported.test(text) || singleSelection.test(text)) && !sharedHeading.test(text)
      && /^(?:pilih|centang|select|choose|check)\b/iu.test(text.replace(instructionsHeading, '')) && !text.endsWith('?')) {
      if (pending) {
        pending.unsupported ||= unsupported.test(text);
        pending.singleSelection ||= singleSelection.test(text);
        unmapped(text, block.location, 'Petunjuk pemilihan pada butir. Cocokkan dengan sumber sebelum membuat draf.');
      } else {
        if (!section) {
          documentUnsupported ||= unsupported.test(text);
          documentSingleSelection ||= singleSelection.test(text);
        } else {
          sharedUnsupported ||= unsupported.test(text);
          sectionSingleSelection ||= singleSelection.test(text);
        }
        instructions.push(text);
        instructionsSource ??= { text, location: block.location };
      }
    } else if (sharedHeading.test(text) || unsupported.test(text) && !numbered && !pending) {
      finishPending();
      const choices = text.replace(sharedHeading, '');
      shared = choices === text || !choices.trim() ? [] : listedOptions(choices, legend);
      sharedIsScale = /^(?:skala|answer scale)\b/iu.test(text);
      if (sharedIsScale) shared = shared.map(scoreNumericLabel);
      if (shared.length === 1) {
        unmapped(text, block.location, 'Daftar pilihan bersama belum jelas. Tambahkan pemisah titik koma atau pilihan berhuruf, atau edit pilihan saat meninjau.');
        shared = [];
      }
      awaitingShared = !shared.length && choices.trim() === '';
      sharedUnsupported ||= unsupported.test(text);
      if (sharedHeading.test(text)) mode = 'normal';
      instructions.push(text);
      instructionsSource ??= { text, location: block.location };
    } else if (pdfLegend || kind !== 'pdf' && !pending && addLegend(text, legend)) {
      instructions.push(text);
      instructionsSource ??= { text, location: block.location };
    } else if (block.pdfScale) {
      finishPending();
      mode = 'normal';
      const matched = block.pdfScaleLabelsUnresolved ? block.pdfScale.map((option) => {
        const mapped = numericLabel.test(option.label) ? legend.get(option.label) : undefined;
        return mapped ? { ...option, label: mapped.label } : option;
      }) : block.pdfScale;
      const question = addQuestion(label, block.location, matched, sharedUnsupported || documentUnsupported || unsupported.test(label), true);
      if (block.pdfScaleLabelsUnresolved && !block.pdfScale.every(({ label }) => numericLabel.test(label))
        && matched.some((option, i) => option === block.pdfScale?.[i])) {
        warn('pdf_scale_labels_unresolved', 'Angka tercetak dipertahankan, tetapi pemetaan label jawaban dari posisi teks belum pasti. Cocokkan dengan sumber.', text, block.location, question.key);
      }
    } else if (kind === 'pdf' && pdfBlank.test(text)) {
      if (pending && !pending.options.length && !freeText.test(pending.text)) pending.text += ' ____';
    } else if (pending && markedChoices.length) {
      pending.options.push(...markedChoices);
      pending.checkbox ||= checkbox.test(text);
    } else if (pending && trailingChoice?.index) {
      pending.options.push(optionOf(unmarked.slice(0, trailingChoice.index), legend));
      pending.checkbox = true;
    } else if ((letterMarker.test(text) || block.list && (!block.list.ordered || /^[a-z][.)]$/iu.test(block.list.label)))
      && (pending || awaitingShared)) {
      (pending?.options ?? shared).push(optionOf(unmarked, legend));
      if (kind === 'pdf' && pending && !/\?\s*$/u.test(pending.text) && /^[-*\u2022]\s/u.test(text)) {
        pending.layoutReview ??= 'Daftar pada PDF bisa merupakan pilihan jawaban atau petunjuk. Cocokkan dengan sumber.';
      }
    } else if (pending && freeText.test(text) && /^(?:jawaban|answer|\[|_|\.{4})/iu.test(text)) {
      pending.text += ` ${text}`;
    } else if (binary || trailingChoices || (numbered && (mode !== 'instructions' || label.includes('?') || freeText.test(label) || inlineOptions(label, legend).options.length > 0 ||
      (next?.kind === 'paragraph' && letterMarker.test(next.text.trim()))))
      || (!numbered && (text.endsWith('?') || freeText.test(text)) && mode !== 'instructions')) {
      finishPending();
      awaitingShared = false;
      mode = 'normal';
      const line = binary ? binaryOptions(label, binary) : inlineOptions(label, legend);
      const openClosing = kind === 'pdf' && !line.options.length && pdfOpenClosingPrompt.test(line.label);
      let layoutReview: string | undefined;
      if (kind === 'pdf' && freeText.test(label) && (!numbered && !openClosing && !/^[\p{L}\s]+:\s*_{3,}$/u.test(label) || /_{3,}.*\p{L}/u.test(label))) {
        layoutReview = 'Garis kosong pada PDF bisa merupakan isian, contoh, atau catatan. Periksa apakah baris ini harus dijawab.';
      }
      pending = { text: openClosing ? `${line.label} ____` : line.label, source: block.location,
        options: line.options, unsupported: unsupported.test(label), layoutReview };
    } else if (mode === 'instructions') {
      instructions.push(block.list ? `${block.list.label} ${text}` : text);
    } else {
      const source = block.list ? `${block.list.label} ${text}` : text;
      const excerpt = unmapped(source, block.location, 'Teks ini belum dikenali. Cocokkan dengan dokumen asli.');
      if (looksLikeInstructions(source)) excerpt.instructionCandidate = true;
    }
  }
  finishPending();
  finishReviewNote();
  proposal.instructions = instructions.join('\n');
  if (instructionsSource && proposal.instructions.length > SURVEY_FIELD_LIMIT.instructions) {
    warn('field_too_long', 'Petunjuk pengisian terlalu panjang. Persingkat sebelum membuat draf.', instructionsSource.text, instructionsSource.location);
  }
  if (!proposal.title) warn('title_missing', 'Judul tidak dikenali. Isi judul sebelum membuat draf.', firstSource?.text ?? '', firstSource?.location ?? {});
  if (!proposal.questions.length) warn('questions_missing', 'Belum ada butir yang dikenali. Tambahkan butir dari sumber sebelum membuat draf.', firstSource?.text ?? '', firstSource?.location ?? {});
  return proposal;
}
