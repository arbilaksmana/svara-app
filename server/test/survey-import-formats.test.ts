import assert from 'node:assert/strict';
import { test } from 'node:test';
import { strFromU8, strToU8, unzipSync, zipSync } from 'fflate';
import { buildExcelImportTemplate } from '../import-instrument/excel-template-download.ts';
import { decodeHtml, decodeMarkdown } from '../import-instrument/html.ts';
import { unzipDocument } from '../import-instrument/office-package.ts';
import { proposeInstrument } from '../import-instrument/proposal.ts';
import { decodeRtf } from '../import-instrument/rtf.ts';
import { ImportInputError } from '../import-instrument/types.ts';
import type { ImportErrorCode } from '../import-instrument/types.ts';
import { docxFixture, pdf, pdfFixture } from './survey-import-fixtures.ts';

const title = 'Survei Taman Kampung';
const likert = ['Sangat tidak setuju', 'Tidak setuju', 'Netral', 'Setuju', 'Sangat setuju'];
const table = `<table>
  <tr><th rowspan="2">No<th rowspan="2">Pertanyaan<th colspan="5">Jawaban
  <tr>${likert.map((label, i) => `<th>${label} (${i + 1})`).join('')}
  <tr><td>1<td>Jalur taman nyaman.<td><td><td><td><td>
</table>`;

const expected = [
  ['Bagian A: Taman', 'Jalur taman nyaman.', 'likert', likert.map((label, i) => ({ label, value: i + 1 }))],
  ['Bagian B: Kunjungan', 'Pernah ke taman?', 'single_choice', [{ label: 'Ya', value: null }, { label: 'Tidak', value: null }]],
  ['Bagian B: Kunjungan', 'Apa saran Anda?', 'short_text', []],
  ['Bagian B: Kunjungan', 'Seberapa puas?', 'likert', [{ label: 'Buruk', value: 2 }, { label: 'Baik', value: 8 }]],
];

test('HTML imports headings, lists and a table with a two-dimensional merged header without active content', async () => {
  const proposal = await proposeInstrument('html', Buffer.from(`<!DOCTYPE html><html><body>
    <h1>${title}</h1><h2>Bagian A: Taman</h2>
    <script>1. Butir palsu?</script><style>1. Butir palsu?</style><iframe>1. Butir palsu?</iframe>
    ${table}<h2>Bagian B: Kunjungan</h2>
    <ol><li>Pernah ke taman?<ul><li>Ya<li>Tidak</ul>
    <li>Apa saran Anda? [isian]<li>Seberapa puas? Pilihan: Buruk (2); Baik (8)</ol>
    </body></html>`));
  assert.equal(proposal.source.kind, 'html');
  assert.equal(proposal.title, title);
  assert.deepEqual(proposal.questions.map(({ section, label, type, options }) => [section, label, type, options]), expected);
});

const rows = [
  [title], ['Bagian A: Taman'],
  ['No', 'Pertanyaan', 'Jawaban', '', '', '', ''],
  ['', '', ...likert.map((option, i) => `${option} (${i + 1})`)],
  ['1', 'Jalur taman nyaman.'],
  ['Bagian B: Kunjungan'],
  ['2', 'Pernah ke taman? (Ya / Tidak)'],
  ['3', 'Apa saran Anda? [isian]'],
  ['4', 'Seberapa puas? Pilihan: Buruk (2); Baik (8)'],
];

for (const separator of [',', ';', '\t']) {
  test(`CSV with BOM and quoted ${JSON.stringify(separator)} separator maps the instrument`, async () => {
    const input = '\ufeff' + rows.map((row) => row.map((value) => `"${value}"`).join(separator)).join('\r\n');
    const proposal = await proposeInstrument('csv', Buffer.from(input));
    assert.equal(proposal.title, title);
    assert.deepEqual(proposal.questions.map(({ section, label, type, options }) => [section, label, type, options]), expected);
  });
}

test('one spreadsheet can repeat the question header with a different scale in the next section', async () => {
  const proposal = await proposeInstrument('csv', Buffer.from([
    'Survei dua skala', 'Bagian A: Taman', 'No,Pertanyaan,Buruk (0),Baik (5)', '1,Jalur nyaman.',
    'Bagian B: Kunjungan', 'No,Pertanyaan,Tidak pernah (0),Sering (4)', '2,Datang ke taman.',
  ].join('\n')));
  assert.deepEqual(proposal.questions.map(({ section, label, type, options }) => [section, label, type, options.map(({ value }) => value)]), [
    ['Bagian A: Taman', 'Jalur nyaman.', 'likert', [0, 5]], ['Bagian B: Kunjungan', 'Datang ke taman.', 'likert', [0, 4]],
  ]);
});

test('a signed direction column is not an option and its sign remains in the question notes', async () => {
  const proposal = await proposeInstrument('csv', Buffer.from([
    'Survei Ruang', 'No,Pertanyaan,Arah,Tidak Setuju (0),Setuju (3)',
    '1,Lampu cukup.,+', '2,Ruangan bising.,-',
  ].join('\n')));
  assert.deepEqual(proposal.questions.map(({ type, options }) => [type, options]), [
    ['likert', [{ label: 'Tidak Setuju', value: 0 }, { label: 'Setuju', value: 3 }]],
    ['likert', [{ label: 'Tidak Setuju', value: 0 }, { label: 'Setuju', value: 3 }]],
  ]);
  assert.deepEqual(proposal.questions.map(({ key }) => (
    proposal.warnings.find(({ questionKey }) => questionKey === key)?.message
  )), [
    'Kolom arah (Arah: +) di sumber tidak diterapkan ke skor. Periksa arah butir sebelum memakai skornya.',
    'Kolom arah (Arah: -) di sumber tidak diterapkan ke skor. Periksa arah butir sebelum memakai skornya.',
  ]);
});

test('spreadsheet quality scales keep printed scores and defer rows with missing scores', async () => {
  const proposal = await proposeInstrument('csv', Buffer.from([
    'Survei Suhu', 'Pertanyaan,Buruk (-2),Sedang (0),Baik (5)', 'Suhu sesuai.',
    'Pertanyaan,Buruk (-2),Sedang,Baik (5)', 'Ventilasi memadai.',
  ].join('\n')));
  assert.deepEqual(proposal.questions.map(({ type, options }) => [type, options.map(({ value }) => value)]), [
    ['likert', [-2, 0, 5]], [null, [-2, null, 5]],
  ]);
  assert.deepEqual(proposal.warnings.map(({ code, questionKey }) => [code, questionKey]), [
    ['ambiguous_choices', proposal.questions[1].key],
  ]);
});

test('a free spreadsheet pairs choices and printed scores by position and saves malformed rows for review', async () => {
  const proposal = await proposeInstrument('xlsx', workbook(sheet([
    ['Survei Keran'], ['No', 'Pertanyaan', 'Pilihan', 'Skor'],
    ['1', 'Kondisi keran?', 'Buruk; Cukup; Baik', '-1,5; 2; 6'],
    ['2', 'Tekanan air?', 'Rendah; Sedang; Tinggi', '0; 4'],
  ]), sheet([])));
  assert.deepEqual(proposal.questions.map(({ label, type, options }) => [label, type, options]), [
    ['Kondisi keran?', 'likert', [{ label: 'Buruk', value: -1.5 }, { label: 'Cukup', value: 2 }, { label: 'Baik', value: 6 }]],
  ]);
  assert.ok(proposal.unmappedBlocks.some(({ text, location }) =>
    text === '2 | Tekanan air? | Rendah; Sedang; Tinggi | 0; 4' && location.row === 4));
});

test('free spreadsheet metadata is not a response option and duplicate role columns are deferred', async () => {
  const proposal = await proposeInstrument('csv', Buffer.from([
    'Pertanyaan,Keterangan,Skor,Pilihan', 'Kondisi pintu?,Periksa engsel,-2;5,Buruk;Baik',
    'Pertanyaan,Pilihan,Skor,Skor', 'Kondisi lantai?,Buruk;Baik,0;2,0;3',
  ].join('\n')));
  assert.deepEqual(proposal.questions.map(({ options }) => options), [
    [{ label: 'Buruk', value: -2 }, { label: 'Baik', value: 5 }],
  ]);
  assert.ok(proposal.warnings.some(({ code, questionKey, message }) =>
    code === 'question_extra_cells' && questionKey === proposal.questions[0].key && message.includes('Keterangan: Periksa engsel')));
  assert.ok(proposal.unmappedBlocks.some(({ text, location }) => text.includes('Kondisi lantai?') && location.row === 4));
});

test('Markdown imports headings, pipe table, links as labels and list choices', async () => {
  const pipe = (row: string[]) => `| ${row.join(' | ')} |`;
  const input = [
    `# ${title}`, '## Bagian A: Taman', pipe(rows[2]), pipe(rows[2].map(() => '---')), pipe(rows[3]), pipe(rows[4]),
    '## Bagian B: Kunjungan', '1. Pernah ke [taman](https://contoh.test)?', '   - Ya', '   - Tidak',
    '2. Apa saran Anda? [isian]', '3. Seberapa puas? Pilihan: Buruk (2); Baik (8)',
    '<script>1. Jangan impor pertanyaan ini?</script>',
  ].join('\n');
  const proposal = await proposeInstrument('md', Buffer.from(input));
  assert.equal(proposal.title, title);
  assert.deepEqual(proposal.questions.map(({ section, label, type, options }) => [section, label, type, options]), expected);
});

const odfMime = 'application/vnd.oasis.opendocument.';
function zip(parts: Record<string, string>) {
  return Buffer.from(zipSync(Object.fromEntries(Object.entries(parts).map(([name, content]) => [name, strToU8(content)]))));
}

function openDocument(kind: 'text' | 'spreadsheet', content: string, styles = '') {
  return zip({
    mimetype: odfMime + kind,
    'content.xml': `<office:document-content xmlns:office="urn:oasis:names:tc:opendocument:xmlns:office:1.0"
      xmlns:table="urn:oasis:names:tc:opendocument:xmlns:table:1.0" xmlns:text="urn:oasis:names:tc:opendocument:xmlns:text:1.0"
      xmlns:style="urn:oasis:names:tc:opendocument:xmlns:style:1.0">${styles}<office:body><office:${kind}>${content}</office:${kind}></office:body></office:document-content>`,
  });
}

function odfRows(values: string[][], offset: number) {
  return values.map((row, index) => `<table:table-row>${row.map((value, col) => {
    if (index === offset && col > 2 || index === offset + 1 && col < 2) return '<table:covered-table-cell/>';
    const spans = index === offset && col < 2 ? ' table:number-rows-spanned="2"'
      : index === offset && col === 2 ? ' table:number-columns-spanned="5"' : '';
    const formula = value === 'Jalur taman nyaman.' ? ' table:formula="of:=A100"' : '';
    return `<table:table-cell${spans}${formula}><text:p>${value}</text:p></table:table-cell>`;
  }).join('')}</table:table-row>`).join('');
}

const odt = openDocument('text', `<text:h text:outline-level="1">${title}</text:h><text:h text:outline-level="2">Bagian A: Taman</text:h>
  <table:table>${odfRows(rows.slice(2, 5), 0)}</table:table><text:h text:outline-level="2">Bagian B: Kunjungan</text:h>
  <text:list text:style-name="Nomor"><text:list-item><text:p>Pernah ke taman?</text:p>
    <text:list text:style-name="Butir"><text:list-item><text:p>Ya</text:p></text:list-item><text:list-item><text:p>Tidak</text:p></text:list-item></text:list>
  </text:list-item><text:list-item><text:p>Apa saran Anda? [isian]</text:p></text:list-item>
  <text:list-item><text:p>Seberapa puas? Pilihan: Buruk (2); Baik (8)</text:p></text:list-item></text:list>`,
  '<office:automatic-styles><text:list-style style:name="Nomor"><text:list-level-style-number text:level="1" style:num-format="1"/></text:list-style></office:automatic-styles>');

const ods = openDocument('spreadsheet', `<table:table table:name="Instrumen">${odfRows(rows, 2)}
  <table:table-row table:number-rows-repeated="1048000"><table:table-cell table:number-columns-repeated="1024"/></table:table-row></table:table>
  <table:table table:name="Catatan" table:style-name="hidden">${odfRows([['1. Butir tersembunyi?']], -2)}</table:table>`,
  '<office:automatic-styles><style:style style:name="hidden" style:family="table"><style:table-properties table:display="false"/></style:style></office:automatic-styles>');

const officeNs = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
function office(kind: 'xl' | 'ppt', main: string, relations: string, parts: Record<string, string>) {
  const base = kind === 'xl' ? 'workbook' : 'presentation';
  const mime = kind === 'xl' ? 'spreadsheetml.sheet' : 'presentationml.presentation';
  return zip({
    '[Content_Types].xml': `<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
      <Override PartName="/${kind}/${base}.xml" ContentType="application/vnd.openxmlformats-officedocument.${mime}.main+xml"/></Types>`,
    [`${kind}/${base}.xml`]: main,
    [`${kind}/_rels/${base}.xml.rels`]: `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${relations}</Relationships>`,
    ...parts,
  });
}
function link(id: number, type: string, target: string) {
  return `<Relationship Id="rId${id}" Type="${officeNs}/${type}" Target="${target}"/>`;
}
function workbook(first: string, second: string, secondState = 'hidden', extras: Record<string, string> = {}) {
  return office('xl', `<workbook xmlns:r="${officeNs}" xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheets>
    <sheet r:id="rId2" name="Instrumen"/><sheet r:id="rId1" name="Catatan" state="${secondState}"/></sheets></workbook>`,
  link(1, 'worksheet', 'worksheets/sheet1.xml') + link(2, 'worksheet', 'worksheets/sheet2.xml'),
  { 'xl/worksheets/sheet2.xml': first, 'xl/worksheets/sheet1.xml': second, ...extras });
}
function sheet(values: string[][], merges: string[] = []) {
  return `<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData>${values.map((row, i) =>
    `<row r="${i + 1}">${row.map((value, c) => {
      const ref = `${String.fromCharCode(65 + c)}${i + 1}`;
      if (value === 'Jalur taman nyaman.') return `<c r="${ref}" t="str"><f>A100</f><v>${value}</v></c>`;
      if (value === title) return `<c r="${ref}" t="s"><v>0</v></c>`;
      return value ? `<c r="${ref}" t="inlineStr"><is><t>${value}</t></is></c>` : '';
    }).join('')}</row>`).join('')}</sheetData><mergeCells>${merges.map((ref) => `<mergeCell ref="${ref}"/>`).join('')}</mergeCells></worksheet>`;
}
const xlsx = workbook(sheet(rows, ['A3:A4', 'B3:B4', 'C3:G3']), sheet([['Butir tersembunyi?']]), 'veryHidden',
  { 'xl/sharedStrings.xml': `<sst><si><r><t>Survei </t></r><r><t>Taman Kampung</t></r></si></sst>` });

function drawing(text: string, format = '') {
  return `<a:p>${format}<a:r><a:t>${text}</a:t></a:r></a:p>`;
}
function shape(paragraphs: string, placeholder?: string) {
  return `<p:sp><p:nvSpPr><p:nvPr>${placeholder ? `<p:ph type="${placeholder}"/>` : ''}</p:nvPr></p:nvSpPr><p:txBody>${paragraphs}</p:txBody></p:sp>`;
}
function slide(content: string) {
  return `<p:sld xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"><p:cSld><p:spTree>${content}</p:spTree></p:cSld></p:sld>`;
}
const ptTable = `<p:graphicFrame><a:graphic><a:graphicData><a:tbl>${rows.slice(2, 5).map((row, i) =>
  `<a:tr>${row.map((value, c) => {
    const flags = i === 0 && c < 2 ? ' rowSpan="2"' : i === 0 && c === 2 ? ' gridSpan="5"'
      : i === 0 && c > 2 ? ' hMerge="1"' : i === 1 && c < 2 ? ' vMerge="1"' : '';
    return `<a:tc${flags}><a:txBody>${drawing(value)}</a:txBody></a:tc>`;
  }).join('')}</a:tr>`).join('')}</a:tbl></a:graphicData></a:graphic></p:graphicFrame>`;
const pptx = office('ppt', `<p:presentation xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main" xmlns:r="${officeNs}">
  <p:sldIdLst><p:sldId id="256" r:id="rId2"/><p:sldId id="257" r:id="rId1"/></p:sldIdLst></p:presentation>`,
  link(1, 'slide', 'slides/slide1.xml') + link(2, 'slide', 'slides/slide2.xml'), {
    'ppt/slides/slide2.xml': slide(shape(drawing(title), 'title') + shape(drawing('Bagian A: Taman')) + ptTable),
    'ppt/slides/slide1.xml': slide(shape(drawing('Bagian B: Kunjungan'), 'title') + shape(rows.slice(6).map((row) =>
      drawing(row[1], '<a:pPr><a:buAutoNum type="arabicPeriod"/></a:pPr>')).join(''))),
  });

for (const [kind, bytes] of [['xlsx', xlsx], ['ods', ods], ['odt', odt], ['pptx', pptx]] as const) {
  test(`${kind.toUpperCase()} preserves question order, merged headers, sections and printed scores`, async () => {
    const proposal = await proposeInstrument(kind, bytes);
    assert.equal(proposal.title, title);
    assert.deepEqual(proposal.questions.map(({ section, label, type, options }) => [section, label, type, options]), expected);
    if (kind === 'xlsx' || kind === 'ods') {
      assert.deepEqual(proposal.warnings.filter((item) => item.code === 'hidden_sheet').map((item) => item.excerpt), ['Catatan']);
    }
    if (kind === 'pptx') assert.deepEqual(proposal.questions.map((item) => item.source.page), [1, 2, 2, 2]);
  });
}

test('RTF imports text, paragraph outlines, and a simple table with a merged header', async () => {
  const rtf = String.raw`{\rtf1\ansi\ansicpg1252
{\outlinelevel0 Survei Taman Kampung\par}{\outlinelevel1 Bagian A: Taman\par}
\trowd\cellx800\cellx4100\clmgf\cellx4600\clmrg\cellx5100\clmrg\cellx5600\clmrg\cellx6100\clmrg\cellx6600
\intbl No\cell Pertanyaan\cell Jawaban\cell\cell\cell\cell\cell\row
\trowd\cellx800\cellx4100\cellx4600\cellx5100\cellx5600\cellx6100\cellx6600
\intbl\cell\cell ${likert.map((label, i) => `${label} (${i + 1})`).join('\\cell ')}\cell\row
\trowd\cellx800\cellx4100\cellx4600\cellx5100\cellx5600\cellx6100\cellx6600
\intbl 1\cell Jalur taman nyaman.\cell\cell\cell\cell\cell\cell\row
{\outlinelevel1 Bagian B: Kunjungan\par}\pard
1. Pernah ke taman? (Ya / Tidak)\par
2. Apa saran Anda? [isian]\par
3. Seberapa puas? Pilihan: Buruk (2); Baik (8)\par}`;
  const proposal = await proposeInstrument('rtf', Buffer.from(rtf));
  assert.equal(proposal.title, title);
  assert.deepEqual(proposal.questions.map(({ section, label, type, options }) => [section, label, type, options]), expected);
});

/** Butir yang sama dari tiga format; setiap tes di bawah hanya mengganti cara butir itu dilipat atau dinomori. */
const foldedQuestions = [
  ['Apakah petugas perpustakaan melayani Anda dengan ramah?', 'single_choice', [['Ya', null], ['Tidak', null]]],
  ['Seberapa sering Anda berkunjung?', 'likert', [['Tidak pernah', 0], ['Kadang', 3], ['Sering', 7]]],
  ['Apa saran Anda untuk perpustakaan?', 'short_text', []],
];
const simplified = (proposal: Awaited<ReturnType<typeof proposeInstrument>>) =>
  proposal.questions.map(({ label, type, options }) => [label, type, options.map((option) => [option.label, option.value])]);

test('HTML treats a newline in the source as a space, so a folded file reads like the browser shows it', async () => {
  const page = (fold: string) => `<html><body><h1>Survei Layanan Perpustakaan${fold}Sekolah</h1>
<ol><li>Apakah petugas perpustakaan melayani${fold}Anda dengan ramah? (Ya / Tidak)</li>
<li>Seberapa sering Anda berkunjung?${fold}Pilihan: Tidak pernah (0); Kadang${fold}(3); Sering (7)</li></ol>
<p>3. Apa saran Anda${fold}untuk perpustakaan? [isian]</p></body></html>`;
  for (const fold of [' ', '\n', '\r\n      ', '\n\t']) {
    const proposal = await proposeInstrument('html', Buffer.from(page(fold)));
    assert.equal(proposal.title, 'Survei Layanan Perpustakaan Sekolah');
    assert.deepEqual(simplified(proposal), foldedQuestions);
    assert.deepEqual(proposal.unmappedBlocks, []);
  }
});

test('HTML still starts a new line at br, at each paragraph and inside pre', async () => {
  const blocks = decodeHtml(`<p>Satu<br>dua\nlagi</p><div>tiga<p>empat</p>lima</div><pre>enam\ntujuh</pre>
<table><tr><td><p>a</p><p>b\nc</p></td><td>d<br>e</td></tr></table>`).blocks;
  assert.deepEqual(blocks.map((block) => block.kind === 'paragraph' ? block.text : block.rows.map((row) => row.cells.map((item) => item.text))), [
    'Satu\ndua lagi', 'tiga', 'empat', 'lima', 'enam\ntujuh', [['a\nb c', 'd\ne']],
  ]);
});

test('Markdown joins wrapped lines and drops the backslash before a symbol', async () => {
  const proposal = await proposeInstrument('md', Buffer.from(`# Survei Layanan \\#1

1.  Apakah petugas perpustakaan melayani
    Anda dengan ramah? (Ya / Tidak)
2.  Seberapa sering Anda berkunjung? Pilihan: Tidak pernah (0); Kadang
    (3); Sering (7)
3\\. Apa saran Anda untuk perpustakaan? \\[isian\\]
`));
  assert.equal(proposal.title, 'Survei Layanan #1');
  assert.deepEqual(simplified(proposal), foldedQuestions);
  assert.deepEqual(proposal.unmappedBlocks, []);
});

test('Markdown keeps lines apart when they are choices, labels, hard breaks or separate sentences', async () => {
  const lines = (source: string) => decodeMarkdown(source).blocks.map((block) => block.kind === 'paragraph' ? block.text : 'tabel');
  assert.deepEqual(lines('1. Pernah ke taman\n   a. Ya\n   b. Tidak'), ['Pernah ke taman', 'a. Ya', 'b. Tidak']);
  assert.deepEqual(lines('1. Pernah ke taman\n   Ya / Tidak'), ['Pernah ke taman', 'Ya / Tidak']);
  assert.deepEqual(lines('1. Pernah ke taman\n   Pilihan: Ya; Tidak'), ['Pernah ke taman', 'Pilihan: Ya; Tidak']);
  assert.deepEqual(lines('Baris satu\nBaris dua'), ['Baris satu', 'Baris dua']);
  assert.deepEqual(lines('1. Baris satu  \n   lanjutan'), ['Baris satu', 'lanjutan']);
  assert.deepEqual(lines('1. Baris satu\\\n   lanjutan'), ['Baris satu', 'lanjutan']);
  const sentence = 'Saya merasa taman di kampung ini sudah cukup bersih dan nyaman dikunjungi.';
  assert.deepEqual(lines(`${sentence}\n${sentence}`), [sentence, sentence]);
  assert.deepEqual(lines('Nilai \\*tanpa\\* tebal dan **tebal \\_x\\_** serta C:\\taman'), ['Nilai *tanpa* tebal dan tebal _x_ serta C:\\taman']);
});

test('RTF uses the automatic list number written by the word processor', async () => {
  const item = (label: string, value: string) => `{\\pard \\ls1\\ilvl0 {\\listtext\\tab ${label}\\tab} ${value}\\par}`;
  const proposal = await proposeInstrument('rtf', Buffer.from(`{\\rtf1\\ansi {\\pard\\outlinelevel0 Survei Layanan\\par}
${item('1.', 'Apakah petugas perpustakaan melayani Anda dengan ramah? (Ya / Tidak)')}
${item('2.', 'Seberapa sering Anda berkunjung? Pilihan: Tidak pernah (0); Kadang (3); Sering (7)')}
{\\pard{\\pntext\\f0 3.\\tab}{\\*\\pn\\pnlvlbody\\pndec{\\pntxta .}}Apa saran Anda untuk perpustakaan? [isian]\\par}}`));
  assert.deepEqual(simplified(proposal), foldedQuestions);
  assert.deepEqual(proposal.unmappedBlocks, []);

  const choices = decodeRtf(`{\\rtf1\\ansi ${item('1.', 'Pernah ke taman?')}{\\pard\\ls1\\ilvl1{\\listtext\\'b7\\tab}Ya\\par}{\\pard\\ls1\\ilvl1{\\listtext a)\\tab}Tidak\\par}\\pard Selesai\\par}`);
  assert.deepEqual(choices.blocks.map((block) => block.kind === 'paragraph' && [block.text, block.list]), [
    ['Pernah ke taman?', { label: '1.', ordered: true, level: 0 }],
    ['Ya', { label: '-', ordered: false, level: 1 }],
    ['Tidak', { label: 'a)', ordered: true, level: 1 }],
    ['Selesai', undefined],
  ]);
});

test('RTF standard punctuation keeps ranges, quoted words and bullet choices readable', async () => {
  const proposal = await proposeInstrument('rtf', Buffer.from(String.raw`{\rtf1\ansi
Judul: Survei Ruang\par
1. Suhu \endash 5\emdash apakah \ldblquote dingin\rdblquote\~?\par
\bullet\tab \lquote Ya\rquote\par
\bullet\tab Tidak\par
}`));
  assert.deepEqual(proposal.questions.map(({ label, options }) => [label, options.map((option) => option.label)]), [
    ['Suhu \u20135\u2014apakah \u201cdingin\u201d\u00a0?', ['\u2018Ya\u2019', 'Tidak']],
  ]);
});

test('XLSX template preserves the declared type, literal labels, choice order, scores and required flags', async () => {
  const header = ['Bagian', 'Pertanyaan', 'Tipe', 'Pilihan', 'Skor', 'Wajib'];
  const bytes = workbook(sheet([
    header,
    ['Awal', '1. Apa usul Anda? [isian]', 'isian singkat', '', '', 'tidak'],
    ['Awal', 'Pilih satu', 'pilihan tunggal', 'Buruk (2);Baik (8)', '2;8', 'ya'],
    ['Akhir', 'Baris yang keliru', 'skala', 'Ya;Tidak', '4', 'ya'],
    ['Akhir', 'Nilai Anda', 'skala', 'X;Z;Y', '4;-2;0,5', 'tidak'],
    ['Akhir', 'Tebak jawaban?', 'tidak dikenal', 'Ya;Tidak', '', 'tidak'],
    ['Akhir', 'Pernah ke taman?', 'pilihan tunggal', 'Tidak;Ya', '', 'ya'],
  ]), sheet([['Petunjuk'], ['1. Contoh ini bukan pertanyaan?']]), 'visible');
  const proposal = await proposeInstrument('xlsx', bytes);
  assert.equal(proposal.title, 'Instrumen impor');
  assert.deepEqual(proposal.questions.map(({ label, type, section, required, options, source }) =>
    [label, type, section, required, options.map(({ label, value }) => [label, value]), source.row]), [
    ['1. Apa usul Anda? [isian]', 'short_text', 'Awal', false, [], 2],
    ['Pilih satu', 'single_choice', 'Awal', true, [['Buruk (2)', 2], ['Baik (8)', 8]], 3],
    ['Nilai Anda', 'likert', 'Akhir', false, [['X', 4], ['Z', -2], ['Y', 0.5]], 5],
    ['Pernah ke taman?', 'single_choice', 'Akhir', true, [['Tidak', null], ['Ya', null]], 7],
  ]);
  assert.deepEqual(proposal.warnings.filter(({ code }) => code === 'invalid_template_row').map(({ location }) => location.row), [4, 6]);
  assert.deepEqual(proposal.unmappedBlocks.map(({ text, location }) => [text, location.table, location.row]), [
    ['Akhir | Baris yang keliru | skala | Ya;Tidak | 4 | ya', 1, 4],
    ['Akhir | Tebak jawaban? | tidak dikenal | Ya;Tidak | tidak', 1, 6],
    ['Petunjuk', 2, 1],
    ['1. Contoh ini bukan pertanyaan?', 2, 2],
  ]);
});

test('XLSX imports the survey title entered in the downloaded Svara template', async () => {
  const parts = unzipSync(buildExcelImportTemplate());
  assert.match(strFromU8(parts['xl/workbook.xml']), /name="Survei"/u);
  const surveyPart = 'xl/worksheets/sheet1.xml';
  const survey = strFromU8(parts[surveyPart]);
  assert.match(survey, /<c r="A2"[^>]*><is><t>Judul survei<\/t><\/is><\/c>/u);
  assert.match(survey, /<c r="B2"[^>]*\/>/u);
  const guide = strFromU8(parts['xl/worksheets/sheet3.xml']);
  assert.match(guide, /Lembar Survei.*Judul survei/u);
  parts[surveyPart] = strToU8(survey.replace(/<c r="B2"[^>]*\/>/u,
    '<c r="B2" t="inlineStr"><is><t>  Evaluasi jalur taman  </t></is></c>'));

  const proposal = await proposeInstrument('xlsx', Buffer.from(zipSync(parts)));
  assert.equal(proposal.title, 'Evaluasi jalur taman');
  assert.equal(proposal.questions.length, 3);
  assert.deepEqual(proposal.warnings, []);
});

const errorCode = (code: ImportErrorCode, message?: RegExp) => (error: unknown) =>
  error instanceof ImportInputError && error.code === code && (!message || message.test(error.message));

test('non-UTF-8 CSV is rejected with a clear re-export instruction instead of replacing characters', async () => {
  const input = Buffer.from('Survei Kaf\u00e9\nPertanyaan,Jawaban\nPilihannya?,Ya', 'latin1');
  await assert.rejects(proposeInstrument('csv', input), errorCode('corrupt_file', /Simpan ulang sebagai CSV UTF-8/u));
});

test('checks signatures and structures rather than trusting the requested format', async () => {
  await assert.rejects(proposeInstrument('xlsx', odt), errorCode('format_mismatch'));
  await assert.rejects(proposeInstrument('odt', xlsx), errorCode('format_mismatch'));
  await assert.rejects(proposeInstrument('md', pdfFixture), errorCode('format_mismatch'));
  await assert.rejects(proposeInstrument('html', Buffer.from('Ini bukan HTML.')), errorCode('format_mismatch'));
  await assert.rejects(proposeInstrument('xlsx', xlsx.subarray(0, 125)), errorCode('corrupt_file'));
  await assert.rejects(proposeInstrument('csv', Buffer.from('Pertanyaan,Pilihan\n"Tidak ditutup,Ya')), errorCode('corrupt_file'));
  await assert.rejects(proposeInstrument('xlsx', workbook('<worksheet><sheetData></worksheet>', sheet([]))), errorCode('corrupt_file'));
});

test('DOCX requires the manifest to declare exactly one ordinary Word main part', async () => {
  const parts = unzipSync(docxFixture);
  const manifest = strFromU8(parts['[Content_Types].xml']);
  const contentType = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml';
  const altered = (value: string) => Buffer.from(zipSync({ ...parts, '[Content_Types].xml': strToU8(value) }));
  delete parts['[Content_Types].xml'];
  await assert.rejects(proposeInstrument('docx', Buffer.from(zipSync(parts))), errorCode('format_mismatch'));
  await assert.rejects(proposeInstrument('docx', altered(manifest.replace(contentType,
    'application/vnd.ms-word.document.macroEnabled.main+xml'))), errorCode('format_mismatch'));
  await assert.rejects(proposeInstrument('docx', altered(manifest.replace('</Types>', `<Override PartName="/word/document.xml" ContentType="${contentType}"/></Types>`))),
    errorCode('corrupt_file'));
  await assert.rejects(proposeInstrument('docx', xlsx), errorCode('format_mismatch'));
  assert.equal((await proposeInstrument('docx', docxFixture)).source.kind, 'docx');
});

test('old binary Office formats give specific steps to save a new copy', async () => {
  const compound = Buffer.from([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]);
  for (const [old, updated] of [['doc', 'docx'], ['xls', 'xlsx'], ['ppt', 'pptx']] as const) {
    await assert.rejects(proposeInstrument(old, compound), errorCode('legacy_office_format', new RegExp(`Simpan sebagai \\.${updated}`, 'u')));
  }
});

test('declarations and embedded RTF objects are rejected instead of read', async () => {
  const xxe = '<!DOCTYPE worksheet [<!ENTITY contoh "teks internal">]><worksheet><sheetData/></worksheet>';
  await assert.rejects(proposeInstrument('xlsx', workbook(xxe, sheet([]))), errorCode('unsafe_document'));
  const deep = `<worksheet><sheetData>${'<a>'.repeat(82)}Teks${'</a>'.repeat(82)}</sheetData></worksheet>`;
  await assert.rejects(proposeInstrument('xlsx', workbook(deep, sheet([]))), errorCode('input_too_large'));
  const object = String.raw`{\rtf1\ansi Survei{\object{\*\objdata 00}}\par}`;
  await assert.rejects(proposeInstrument('rtf', Buffer.from(object)), errorCode('unsafe_document'));
});

test('upload size, compression ratio and archive entry count have independent caps', async () => {
  const compressible = 'A'.repeat(120_000);
  const bomb = workbook(sheet(rows), sheet([]), 'hidden', { 'xl/media/ignored.txt': compressible });
  assert.ok(bomb.length < 10_000);
  await assert.rejects(proposeInstrument('xlsx', bomb), errorCode('input_too_large'));
  const many = Object.fromEntries(Array.from({ length: 1024 }, (_, index) => [`xl/media/item${index}.txt`, '']));
  await assert.rejects(proposeInstrument('xlsx', workbook(sheet(rows), sheet([]), 'hidden', many)), errorCode('input_too_large'));
  await assert.rejects(proposeInstrument('csv', Buffer.alloc(5_000_001)), errorCode('input_too_large', /5 MB/u));
});

test('archive directory limits precede selection or extraction of even the first part', () => {
  const entries = Object.fromEntries(Array.from({ length: 1025 }, (_, index) => [`part${index}.xml`, strToU8('<root/>')]));
  function keep(): boolean {
    assert.fail('parts must not be selected for extraction from an over-budget directory');
  }
  assert.throws(() => unzipDocument(zipSync(entries), keep), errorCode('input_too_large'));

  // Ordinary, moderately compressible entries that fit individually but exceed the combined limit.
  let seed = 42;
  const sample = Uint8Array.from({ length: 16_384 }, () => {
    seed = (Math.imul(seed, 1_664_525) + 1_013_904_223) >>> 0;
    return seed >>> 24;
  });
  const part = Uint8Array.from({ length: 6_010_000 }, (_, index) => sample[index % sample.length]);
  const onePart = zipSync({ 'part.xml': part });
  assert.ok(Buffer.from(part).equals(unzipDocument(onePart, () => true)['part.xml']));
  const archive = zipSync({ 'a.xml': part, 'b.xml': part, 'c.xml': part, 'd.xml': part });
  assert.throws(() => unzipDocument(archive, keep), errorCode('input_too_large'));
});

test('PDF with a raster image and no text recommends the original source rather than OCR', async () => {
  await assert.rejects(proposeInstrument('pdf', pdf([[]], [612, 792], true)),
    errorCode('no_readable_text', /PDF yang teksnya bisa disalin, atau tempelkan teks/u));
});
