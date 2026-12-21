import { Zip, ZipDeflate, strToU8, zipSync } from 'fflate';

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
const ZIP32_CONTENT_LIMIT = 0xff000000;
const DATA_SHEET = 'Data_Survei';
const GUIDE_SHEET = 'Panduan_Pengisian';
const METADATA_SHEET = 'Metadata_Respons';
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
  ['Komponen Kolom', 'Aturan Penulisan', 'Keterangan'],
  ['Excel umum', 'Bukan file impor Technostress', 'Gunakan ekspor Excel Technostress bila memerlukan file impor Technostress.'],
  ['name', 'Nama sesuai isian', 'Kosong jika tidak diisi atau tidak diminta pada versi tersebut.'],
  ['[Q][Likert] kode - teks', 'Angka Likert', 'Nilai mengikuti skala pertanyaan pada versi asal.'],
  ['[Q][Essay] kode - teks', 'Teks esai', 'Jawaban ditampilkan sesuai izin akses.'],
  ['[Q][Pilihan] kode - teks', 'Label pilihan tunggal', 'Label mengikuti opsi pada versi asal, bukan skor.'],
  ['Kode pertanyaan', 'Periksa versi respons', 'Kode yang sama tidak selalu bermakna sama. Jika label atau jenis berubah, judul kolom menyebut versi label yang ditampilkan. Lihat pemetaan di bawah.'],
  ['[Q][Antarversi] kode - teks', 'Jenis berbeda antarversi', 'Periksa jenis pertanyaan pada versi respons sebelum membandingkan jawaban.'],
  ['Sel kosong', 'Tanpa jawaban yang ditampilkan', 'Pertanyaan yang dilewati, tidak ada pada versi tersebut, atau dibatasi izin dibiarkan kosong.'],
  ['[Opsi tidak terbaca]', 'Pemetaan opsi tidak lengkap', 'Nilai atau referensi yang tersimpan ditampilkan jika tersedia; tidak ada skor yang ditebak.'],
  ['kalkulasi, kategori', 'Selalu kosong', 'Ekspor ini tidak menghitung skor atau kategori.'],
  ['Metadata_Respons', 'Nomor baris awal dan versi', 'baris_Data_Survei adalah nomor baris Excel saat diunduh, sebelum diurutkan atau disunting. Lembar ini juga memuat metadata dan identitas tambahan yang diizinkan.'],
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

function contentTypesXml(sheets: string[]): string {
  const parts = sheets.map((_, idx) => `<Override PartName="/xl/worksheets/sheet${idx + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml" />`).join('');
  return `<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml" /><Default Extension="xml" ContentType="application/xml" /><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml" /><Override PartName="/docProps/core.xml" ContentType="application/vnd.openxmlformats-package.core-properties+xml" /><Override PartName="/docProps/app.xml" ContentType="application/vnd.openxmlformats-officedocument.extended-properties+xml" />${parts}<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml" /></Types>`;
}

function rootRelsXml(): string {
  return '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml" Id="rId1" /><Relationship Type="http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties" Target="docProps/core.xml" Id="rId2" /><Relationship Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/extended-properties" Target="docProps/app.xml" Id="rId3" /></Relationships>';
}

function workbookXml(sheets: string[]): string {
  const entries = sheets.map((name, idx) => `<sheet name="${xmlEscapeText(name).replaceAll('"', '&quot;')}" sheetId="${idx + 1}" state="visible" r:id="rId${idx + 1}" />`).join('');
  return `<workbook xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><workbookPr /><workbookProtection /><bookViews><workbookView visibility="visible" minimized="0" showHorizontalScroll="1" showVerticalScroll="1" showSheetTabs="1" tabRatio="600" firstSheet="0" activeTab="0" autoFilterDateGrouping="1" /></bookViews><sheets>${entries}</sheets><definedNames /><calcPr calcId="124519" fullCalcOnLoad="1" /></workbook>`;
}

function workbookRelsXml(sheets: string[]): string {
  const entries = sheets.map((_, idx) => `<Relationship Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${idx + 1}.xml" Id="rId${idx + 1}" />`).join('');
  return `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${entries}<Relationship Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml" Id="rId${sheets.length + 1}" /></Relationships>`;
}

function coreXml(now: string): string {
  return `<cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:dcterms="http://purl.org/dc/terms/" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance"><dc:creator>Svara</dc:creator><dcterms:created xsi:type="dcterms:W3CDTF">${now}</dcterms:created><dcterms:modified xsi:type="dcterms:W3CDTF">${now}</dcterms:modified></cp:coreProperties>`;
}

function appXml(): string {
  return '<Properties xmlns="http://schemas.openxmlformats.org/officeDocument/2006/extended-properties"><Application>Svara</Application><AppVersion>1.0</AppVersion></Properties>';
}

/** Same OOXML parts as the export writer, for fixed-size workbooks such as the import template. */
export function buildSmallWorkbook(sheets: Array<{ name: string; widths: number[]; rows: WorkbookCell[][] }>): Uint8Array {
  const names = sheets.map(({ name }) => name);
  const parts: Record<string, string> = {
    '[Content_Types].xml': contentTypesXml(names),
    '_rels/.rels': rootRelsXml(),
    'xl/workbook.xml': workbookXml(names),
    'xl/_rels/workbook.xml.rels': workbookRelsXml(names),
    'xl/styles.xml': stylesXml(),
    'docProps/core.xml': coreXml('2000-01-01T00:00:00Z'),
    'docProps/app.xml': appXml(),
  };
  sheets.forEach(({ widths, rows }, index) => {
    parts[`xl/worksheets/sheet${index + 1}.xml`] = worksheetPrefix(widths, `A1:${columnLetter(widths.length)}${rows.length}`) +
      rows.map((row, i) => rowXml(i + 1, row, i === 0 ? 1 : undefined)).join('') + worksheetSuffix;
  });
  return zipSync(Object.fromEntries(Object.entries(parts).map(([name, xml]) => [name, strToU8(xml)])),
    { level: 3, mtime: new Date(2000, 0, 1) });
}

/** Writes the sheets and returns the finalizer, which must wait for a durable success audit. */
export async function writeSurveyWorkbook(options: {
  headers: string[];
  rowCount: number;
  rows: AsyncIterable<WorkbookCell[]>;
  general?: {
    guideMappings: WorkbookCell[][];
    metadataHeaders: string[];
    metadataRows: AsyncIterable<WorkbookCell[]>;
  };
  write: (chunk: Uint8Array) => Promise<void>;
}): Promise<() => Promise<void>> {
  const pending: Uint8Array[] = [];
  let archiveBytes = 0;
  const zip = new Zip((error, chunk) => {
    if (error) throw error;
    archiveBytes += chunk.length;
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
      if (entry.size + bytes.length >= ZIP32_CONTENT_LIMIT) throw new Error('Batas ukuran bagian XLSX terlampaui.');
      entry.push(bytes, final);
      if (archiveBytes >= ZIP32_CONTENT_LIMIT) throw new Error('Batas ukuran arsip XLSX terlampaui.');
      await drain();
    };
  };

  const sheets = options.general ? [DATA_SHEET, GUIDE_SHEET, METADATA_SHEET] : [DATA_SHEET, GUIDE_SHEET];
  const now = new Date().toISOString().replace(/\.\d{3}Z$/, 'Z');
  for (const [name, text] of [
    ['[Content_Types].xml', contentTypesXml(sheets)],
    ['_rels/.rels', rootRelsXml()],
    ['xl/workbook.xml', workbookXml(sheets)],
    ['xl/_rels/workbook.xml.rels', workbookRelsXml(sheets)],
    ['xl/styles.xml', stylesXml()],
    ['docProps/core.xml', coreXml(now)],
    ['docProps/app.xml', appXml()],
  ] as const) {
    await beginEntry(name)(text, true);
  }

  async function writeResponseSheet(index: number, headers: string[], widths: number[], values: AsyncIterable<WorkbookCell[]>) {
    const columnCount = headers.length;
    const sheet = beginEntry(`xl/worksheets/sheet${index}.xml`);
    await sheet(worksheetPrefix(widths, `A1:${columnLetter(columnCount)}${options.rowCount + 1}`));
    await sheet(rowXml(1, headers, 1));
    let rows = 0;
    for await (const row of values) {
      if (row.length !== columnCount) throw new Error(`baris XLSX memiliki ${row.length} sel, bukan ${columnCount}`);
      rows += 1;
      await sheet(rowXml(rows + 1, row));
    }
    if (rows !== options.rowCount) throw new Error(`jumlah baris XLSX berubah selama ekspor: ${rows}, bukan ${options.rowCount}`);
    await sheet(worksheetSuffix, true);
  }

  const dataWidths = options.headers.map((_, index) => (index === 0 || index >= options.headers.length - 2 ? 16 : 38));
  await writeResponseSheet(1, options.headers, dataWidths, options.rows);

  const guide = beginEntry('xl/worksheets/sheet2.xml');
  const mappings = options.general?.guideMappings;
  const guideRows = !options.general ? GUIDE_ROWS : !mappings?.length ? GENERAL_GUIDE_ROWS : [
    ...GENERAL_GUIDE_ROWS, ['Kode pertanyaan', 'Versi | Tipe', 'Teks pada versi asal'], ...mappings,
  ];
  await guide(worksheetPrefix([30, 36, 75], `A1:C${guideRows.length}`));
  for (const [index, row] of guideRows.entries()) {
    const header = index === 0 || (mappings?.length && index === GENERAL_GUIDE_ROWS.length);
    await guide(rowXml(index + 1, [...row], header ? 2 : undefined));
  }
  await guide(worksheetSuffix, true);

  if (options.general) {
    const { metadataHeaders, metadataRows } = options.general;
    await writeResponseSheet(3, metadataHeaders, metadataHeaders.map(() => 24), metadataRows);
  }

  return async () => {
    zip.end();
    await drain();
  };
}
