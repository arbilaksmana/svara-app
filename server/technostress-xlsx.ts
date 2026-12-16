import { Zip, ZipDeflate, strToU8 } from 'fflate';

export type WorkbookCell = string | number | null;
export type WorkbookFormat = 'xlsx' | 'xlsx_general';

interface TechnostressOptionInput {
  label: string;
  value: number | null;
}

interface TechnostressQuestionInput {
  code: string;
  type: 'likert' | 'short_text' | 'single_choice';
  label: string;
  signature: string;
  options: TechnostressOptionInput[];
}

interface TechnostressVersionInput {
  number: number;
  questions: TechnostressQuestionInput[];
}

interface TechnostressInstrumentIssue {
  type:
    | 'duplicate_question_code'
    | 'ambiguous_header'
    | 'unsupported_question_type'
    | 'unsupported_likert_scale'
    | 'invalid_header'
    | 'question_added_removed'
    | 'question_type_changed'
    | 'question_meaning_changed'
    | 'likert_scale_changed';
  question_code?: string;
  header?: string;
  versions: number[];
}

interface TechnostressColumn {
  code: string;
  type: 'likert' | 'short_text';
  header: string;
}

interface TechnostressExportPlan {
  headers: string[];
  columns: TechnostressColumn[];
  issues: TechnostressInstrumentIssue[];
}

interface TechnostressResponseInput {
  respondent_name: string | null;
}

interface TechnostressAnswerInput {
  question_code: string;
  option_id: string | null;
  value: number | null;
  text: string | null;
  skipped: number;
}

interface TechnostressDataIssue {
  type: 'unnamed_response' | 'invalid_likert_value' | 'unsupported_character' | 'text_too_long';
  question_code?: string;
  count: number;
}

const EXCEL_TEXT_MAX = 32767;
const DATA_SHEET = 'Data_Survei';
const GUIDE_SHEET = 'Panduan_Pengisian';
const HEADER_FILL = '001E3A8A';
const HEADER_FONT = '00FFFFFF';

const GUIDE_ROWS = [
  ['Komponen Kolom', 'Aturan Penulisan', 'Keterangan'],
  ['name', 'Wajib diisi', 'Nama siswa responden.'],
  [
    '[Q][Likert] <teks pertanyaan>',
    'Gunakan prefix [Q][Likert] atau [Likert]',
    'Diisi angka skala 1 sampai 5 (1 = paling jelek/kurang, 5 = paling bagus). Jumlah pertanyaan bebas ditambah.',
  ],
  [
    '[Q][Essay] <teks pertanyaan>',
    'Gunakan prefix [Q][Essay] atau [Essay]',
    'Diisi jawaban esai/keluhan siswa untuk bahan analisis Word Cloud.',
  ],
  [
    'kalkulasi, kategori',
    'Opsional (boleh diisi atau dikosongkan)',
    'Jika sudah ada hasil kalkulasi & kategori, sistem memakai nilai tersebut. Jika dikosongkan, sistem otomatis menghitung dari nilai Likert.',
  ],
] as const;

const GENERAL_GUIDE_ROWS = [
  ['Komponen Kolom', 'Isi', 'Keterangan'],
  ['Identitas', 'Sesuai versi survei', 'Identitas yang tidak diisi atau tidak diminta pada versi tersebut dibiarkan kosong.'],
  ['Kode pertanyaan', 'Pilihan tunggal berupa label', 'Label mengikuti opsi versi asal. Nilai Likert ditulis sebagai angka dan jawaban esai sebagai teks.'],
  ['Sel kosong', 'Tanpa jawaban', 'Pertanyaan yang dilewati atau tidak ada pada versi tersebut dibiarkan kosong.'],
  ['[Opsi tidak terbaca]', 'Pemetaan opsi tidak lengkap', 'Nilai atau referensi yang tersimpan ditampilkan jika tersedia; tidak ada skor yang ditebak.'],
] as const;

function supported(question: TechnostressQuestionInput): question is TechnostressQuestionInput & { type: 'likert' | 'short_text' } {
  return question.type === 'likert' || question.type === 'short_text';
}

function headerFor(question: TechnostressQuestionInput): string {
  return question.type === 'likert' ? `[Q][Likert] ${question.label}` : `[Q][Essay] ${question.label}`;
}

export function xlsxTextProblem(value: string): 'unsupported_character' | 'text_too_long' | null {
  if (value.length > EXCEL_TEXT_MAX) return 'text_too_long';
  for (const char of value) {
    const code = char.codePointAt(0)!;
    const valid = code === 0x9 || code === 0xa || code === 0xd
      || (code >= 0x20 && code <= 0xd7ff)
      || (code >= 0xe000 && code <= 0xfffd)
      || (code >= 0x10000 && code <= 0x10ffff);
    if (!valid) return 'unsupported_character';
  }
  return null;
}

function compatibleScale(question: TechnostressQuestionInput): boolean {
  const values = new Set(question.options.map((option) => option.value));
  return question.options.length === 5 && [1, 2, 3, 4, 5].every((value) => values.has(value));
}

function scaleSignature(question: TechnostressQuestionInput): string {
  return question.options
    .map((option) => JSON.stringify([option.value, option.label]))
    .sort()
    .join('\u001e');
}

export function planTechnostressExport(versions: TechnostressVersionInput[]): TechnostressExportPlan {
  const issues: TechnostressInstrumentIssue[] = [];
  const versionNumbers = versions.map((version) => version.number);
  const byVersion = [];
  const relevantCodes = new Set<string>();

  for (const version of versions) {
    const byCode = new Map<string, TechnostressQuestionInput>();
    const headers = new Set<string>();
    for (const question of version.questions) {
      const context = { question_code: question.code, versions: [version.number] };
      if (byCode.has(question.code)) {
        issues.push({ type: 'duplicate_question_code', ...context });
      }
      byCode.set(question.code, question);
      relevantCodes.add(question.code);
      if (!supported(question)) {
        issues.push({ type: 'unsupported_question_type', ...context });
        continue;
      }
      const header = headerFor(question);
      const headerKey = `${question.type}:${question.label.normalize('NFC').trim().toLowerCase()}`;
      if (headers.has(headerKey)) issues.push({ type: 'ambiguous_header', header, ...context });
      headers.add(headerKey);
      if (!question.label.trim() || xlsxTextProblem(header)) {
        issues.push({ type: 'invalid_header', ...context });
      }
      if (question.type === 'likert' && !compatibleScale(question)) {
        issues.push({ type: 'unsupported_likert_scale', ...context });
      }
    }
    byVersion.push(byCode);
  }

  if (versions.length > 1) {
    for (const code of relevantCodes) {
      const context = { question_code: code, versions: versionNumbers };
      const entries = byVersion.map((questions) => questions.get(code)).filter((question) => question !== undefined);
      if (entries.length !== versions.length) {
        issues.push({ type: 'question_added_removed', ...context });
        continue;
      }
      const first = entries[0]!;
      if (entries.some((question) => question.type !== first.type)) {
        issues.push({ type: 'question_type_changed', ...context });
        continue;
      }
      const scale = scaleSignature(first);
      if (first.type === 'likert' && entries.some((question) => scaleSignature(question) !== scale)) {
        issues.push({ type: 'likert_scale_changed', ...context });
      } else if (entries.some((question) => question.signature !== first.signature)) {
        issues.push({ type: 'question_meaning_changed', ...context });
      }
    }
  }

  // Reordering alone is compatible. Use the latest instrument's order and map answers by code.
  const columns = (versions.at(-1)?.questions ?? []).filter(supported)
    .map((question) => ({ code: question.code, type: question.type, header: headerFor(question) }));

  return {
    headers: ['name', ...columns.map((column) => column.header), 'kalkulasi', 'kategori'],
    columns,
    issues,
  };
}

function validateResponse(
  plan: TechnostressExportPlan,
  response: TechnostressResponseInput,
  answers: TechnostressAnswerInput[],
): TechnostressDataIssue[] {
  const issues: TechnostressDataIssue[] = [];
  const add = (type: TechnostressDataIssue['type'], questionCode?: string) => {
    const existing = issues.find((issue) => issue.type === type && issue.question_code === questionCode);
    if (existing) existing.count += 1;
    else issues.push({ type, ...(questionCode ? { question_code: questionCode } : {}), count: 1 });
  };

  if (typeof response.respondent_name !== 'string' || response.respondent_name.trim() === '') add('unnamed_response');
  else {
    const problem = xlsxTextProblem(response.respondent_name);
    if (problem) add(problem);
  }

  const byCode = new Map(answers.map((answer) => [answer.question_code, answer]));
  for (const column of plan.columns) {
    const answer = byCode.get(column.code);
    if (!answer || answer.skipped === 1) continue;
    if (column.type === 'likert') {
      if (answer.value === null && answer.option_id === null && answer.text === null) continue;
      if (typeof answer.value !== 'number' || !Number.isInteger(answer.value) || answer.value < 1 || answer.value > 5) {
        add('invalid_likert_value', column.code);
      }
    } else if (answer.text !== null) {
      const problem = xlsxTextProblem(answer.text);
      if (problem) add(problem, column.code);
    }
  }
  return issues;
}

export function createTechnostressValidator(plan: TechnostressExportPlan) {
  const totals = new Map<string, TechnostressDataIssue>();
  const add = (issue: TechnostressDataIssue) => {
    const key = `${issue.type}:${issue.question_code ?? ''}`;
    const existing = totals.get(key);
    if (existing) existing.count += issue.count;
    else totals.set(key, { ...issue });
  };
  return {
    inspect(response: TechnostressResponseInput, answers: TechnostressAnswerInput[]): void {
      for (const issue of validateResponse(plan, response, answers)) add(issue);
    },
    issues(): TechnostressDataIssue[] {
      return [...totals.values()];
    },
    rowValues(response: TechnostressResponseInput, answers: TechnostressAnswerInput[]): WorkbookCell[] {
      const problems = validateResponse(plan, response, answers);
      if (problems.length > 0) throw new Error(`respons tidak kompatibel dengan format technostress: ${problems.map((issue) => issue.type).join(',')}`);
      const byCode = new Map(answers.map((answer) => [answer.question_code, answer]));
      return [
        response.respondent_name,
        ...plan.columns.map((column) => {
          const answer = byCode.get(column.code);
          if (!answer || answer.skipped === 1) return null;
          if (column.type === 'likert') return answer.value;
          return answer.text === '' ? null : answer.text;
        }),
        null,
        null,
      ];
    },
  };
}

function columnLetter(index: number): string {
  let value = index;
  let out = '';
  while (value > 0) {
    const remainder = (value - 1) % 26;
    out = String.fromCharCode(65 + remainder) + out;
    value = Math.floor((value - 1) / 26);
  }
  return out;
}

function xmlEscapeText(value: string): string {
  if (xlsxTextProblem(value)) throw new Error('teks tidak dapat direpresentasikan dalam XML XLSX');
  // Escape the underscore of Excel's own escape syntax so user text stays literal.
  return value.replace(/_(?=x[0-9a-f]{4}_)/gi, '_x005F_')
    .replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('\r', '&#13;');
}

function inlineStringCell(ref: string, value: string | null, style?: number): string {
  const styleAttr = style === undefined ? '' : ` s="${style}"`;
  if (value === null || value === '') return `<c r="${ref}"${styleAttr} t="inlineStr" />`;
  const preserve = /^\s|\s$/u.test(value) ? ' xml:space="preserve"' : '';
  return `<c r="${ref}"${styleAttr} t="inlineStr"><is><t${preserve}>${xmlEscapeText(value)}</t></is></c>`;
}

function numberCell(ref: string, value: number): string {
  if (!Number.isFinite(value)) throw new Error('nilai numerik XLSX tidak berhingga');
  return `<c r="${ref}" t="n"><v>${value}</v></c>`;
}

function rowXml(rowNumber: number, values: WorkbookCell[], style?: number): string {
  const cells = values.map((value, index) => {
    const ref = `${columnLetter(index + 1)}${rowNumber}`;
    if (typeof value === 'number') return numberCell(ref, value);
    return inlineStringCell(ref, value, style);
  }).join('');
  const height = style === 1 ? ' ht="36" customHeight="1"' : '';
  return `<row r="${rowNumber}"${height}>${cells}</row>`;
}

function worksheetPrefix(widths: number[], dimension: string): string {
  const cols = widths.map((width, index) => `<col width="${width}" customWidth="1" min="${index + 1}" max="${index + 1}" />`).join('');
  return `<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetPr><outlinePr summaryBelow="1" summaryRight="1" /><pageSetUpPr /></sheetPr><dimension ref="${dimension}" /><sheetViews><sheetView workbookViewId="0"><selection activeCell="A1" sqref="A1" /></sheetView></sheetViews><sheetFormatPr baseColWidth="8" defaultRowHeight="15" /><cols>${cols}</cols><sheetData>`;
}

const worksheetSuffix = '</sheetData><pageMargins left="0.75" right="0.75" top="1" bottom="1" header="0.5" footer="0.5" /></worksheet>';

function stylesXml(): string {
  return `<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><numFmts count="0" /><fonts count="2"><font><name val="Calibri" /><family val="2" /><color rgb="00000000" /><sz val="11" /></font><font><b val="1" /><color rgb="${HEADER_FONT}" /></font></fonts><fills count="3"><fill><patternFill /></fill><fill><patternFill patternType="gray125" /></fill><fill><patternFill patternType="solid"><fgColor rgb="${HEADER_FILL}" /><bgColor rgb="${HEADER_FILL}" /></patternFill></fill></fills><borders count="1"><border><left /><right /><top /><bottom /><diagonal /></border></borders><cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" /></cellStyleXfs><cellXfs count="3"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" pivotButton="0" quotePrefix="0" xfId="0" /><xf numFmtId="0" fontId="1" fillId="2" borderId="0" applyFont="1" applyFill="1" applyAlignment="1" pivotButton="0" quotePrefix="0" xfId="0"><alignment horizontal="center" vertical="center" wrapText="1" /></xf><xf numFmtId="0" fontId="1" fillId="2" borderId="0" applyFont="1" applyFill="1" applyAlignment="1" pivotButton="0" quotePrefix="0" xfId="0"><alignment horizontal="center" vertical="center" /></xf></cellXfs><cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0" hidden="0" /></cellStyles><tableStyles count="0" defaultTableStyle="TableStyleMedium9" defaultPivotStyle="PivotStyleLight16" /></styleSheet>`;
}

function contentTypesXml(): string {
  return '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml" /><Default Extension="xml" ContentType="application/xml" /><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml" /><Override PartName="/docProps/core.xml" ContentType="application/vnd.openxmlformats-package.core-properties+xml" /><Override PartName="/docProps/app.xml" ContentType="application/vnd.openxmlformats-officedocument.extended-properties+xml" /><Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml" /><Override PartName="/xl/worksheets/sheet2.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml" /><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml" /></Types>';
}

function rootRelsXml(): string {
  return '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml" Id="rId1" /><Relationship Type="http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties" Target="docProps/core.xml" Id="rId2" /><Relationship Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/extended-properties" Target="docProps/app.xml" Id="rId3" /></Relationships>';
}

function workbookXml(): string {
  return `<workbook xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><workbookPr /><workbookProtection /><bookViews><workbookView visibility="visible" minimized="0" showHorizontalScroll="1" showVerticalScroll="1" showSheetTabs="1" tabRatio="600" firstSheet="0" activeTab="0" autoFilterDateGrouping="1" /></bookViews><sheets><sheet name="${DATA_SHEET}" sheetId="1" state="visible" r:id="rId1" /><sheet name="${GUIDE_SHEET}" sheetId="2" state="visible" r:id="rId2" /></sheets><definedNames /><calcPr calcId="124519" fullCalcOnLoad="1" /></workbook>`;
}

function workbookRelsXml(): string {
  return '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml" Id="rId1" /><Relationship Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet2.xml" Id="rId2" /><Relationship Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml" Id="rId3" /></Relationships>';
}

function coreXml(now: string): string {
  return `<cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:dcterms="http://purl.org/dc/terms/" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance"><dc:creator>Svara</dc:creator><dcterms:created xsi:type="dcterms:W3CDTF">${now}</dcterms:created><dcterms:modified xsi:type="dcterms:W3CDTF">${now}</dcterms:modified></cp:coreProperties>`;
}

function appXml(): string {
  return '<Properties xmlns="http://schemas.openxmlformats.org/officeDocument/2006/extended-properties"><Application>Svara</Application><AppVersion>1.0</AppVersion></Properties>';
}

/** Writes the sheets and returns the finalizer, which must wait for a durable success audit. */
export async function writeSurveyWorkbook(options: {
  format: WorkbookFormat;
  headers: string[];
  rowCount: number;
  rows: AsyncIterable<WorkbookCell[]>;
  write: (chunk: Uint8Array) => Promise<void>;
}): Promise<() => Promise<void>> {
  const pending: Uint8Array[] = [];
  const zip = new Zip((error, chunk) => {
    if (error) throw error;
    pending.push(chunk);
  });
  // ZipDeflate emits synchronously. Drain each push before taking another row.
  const drain = async () => {
    for (const chunk of pending) await options.write(chunk);
    pending.length = 0;
  };
  const beginEntry = (name: string) => {
    const entry = new ZipDeflate(name, { level: 3 });
    zip.add(entry);
    return async (text: string, final = false) => {
      const bytes = strToU8(text);
      // fflate writes ZIP32, so leave room for descriptors and the central directory.
      if (entry.size + bytes.length >= 0xff000000) throw new Error('Batas ukuran bagian XLSX terlampaui.');
      entry.push(bytes, final);
      await drain();
    };
  };

  const now = new Date().toISOString().replace(/\.\d{3}Z$/, 'Z');
  for (const [name, text] of [
    ['[Content_Types].xml', contentTypesXml()],
    ['_rels/.rels', rootRelsXml()],
    ['xl/workbook.xml', workbookXml()],
    ['xl/_rels/workbook.xml.rels', workbookRelsXml()],
    ['xl/styles.xml', stylesXml()],
    ['docProps/core.xml', coreXml(now)],
    ['docProps/app.xml', appXml()],
  ] as const) {
    await beginEntry(name)(text, true);
  }

  const columnCount = options.headers.length;
  const lastColumn = columnLetter(columnCount);
  const dataWidths = options.headers.map((_header, index) => (
    options.format === 'xlsx_general' ? 24 : index === 0 || index >= columnCount - 2 ? 16 : 38
  ));
  const data = beginEntry('xl/worksheets/sheet1.xml');
  await data(worksheetPrefix(dataWidths, `A1:${lastColumn}${options.rowCount + 1}`));
  await data(rowXml(1, options.headers, 1));

  let rows = 0;
  for await (const row of options.rows) {
    if (row.length !== columnCount) throw new Error(`baris XLSX memiliki ${row.length} sel, bukan ${columnCount}`);
    rows += 1;
    await data(rowXml(rows + 1, row));
  }
  if (rows !== options.rowCount) throw new Error(`jumlah baris XLSX berubah selama ekspor: ${rows}, bukan ${options.rowCount}`);
  await data(worksheetSuffix, true);

  const guide = beginEntry('xl/worksheets/sheet2.xml');
  const guideRows = options.format === 'xlsx_general' ? GENERAL_GUIDE_ROWS : GUIDE_ROWS;
  await guide(worksheetPrefix([30, 36, 75], `A1:C${guideRows.length}`));
  for (const [index, row] of guideRows.entries()) {
    await guide(rowXml(index + 1, [...row], index === 0 ? 2 : undefined));
  }
  await guide(worksheetSuffix, true);

  return async () => {
    zip.end();
    await drain();
  };
}
