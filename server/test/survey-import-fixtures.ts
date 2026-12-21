import { strToU8, zipSync } from 'fflate';
import { buildSmallWorkbook } from '../technostress-xlsx.ts';

export const title = 'Survei Kebun Uji';
export const labels = ['Seberapa sering kebun dirawat?', 'Apakah Anda setuju kebun diperluas?'];
export const options = [
  { label: 'Selalu', value: 7 },
  { label: 'Sering', value: 4 },
  { label: 'Tidak Pernah', value: 0 },
];
const legend = 'SL = Selalu (7) SR = Sering (4) TP = Tidak Pernah (0)';
export const textFixture = [title, 'Bagian A', 'Pilihan bersama: Selalu (7); Sering (4); Tidak Pernah (0)', ...labels.map((label, i) => `${i + 1}. ${label}`)].join('\n');

export function largeXlsxFixture(count = 200) {
  // Use multibyte text so the saved JSON crosses 512 KiB without exceeding the import character budget.
  const detail = '\u56de\u7b54\u306e\u8a73\u7d30\u3092\u3054\u8a18\u5165\u304f\u3060\u3055\u3044\u3002';
  const choices = Array.from({ length: 8 }, (_, i) => `Pilihan ${i + 1}: ${detail.repeat(6)}`);
  return buildSmallWorkbook([{
    name: 'Instrumen',
    widths: [24, 48, 21, 36, 18, 12],
    rows: [
      ['Bagian', 'Pertanyaan', 'Tipe', 'Pilihan', 'Skor', 'Wajib'],
      ...Array.from({ length: count }, (_, i) => [
        `Bagian ${Math.floor(i / 25) + 1}`, `Pertanyaan ${i + 1}: ${detail.repeat(10)}`,
        'skala', choices.join(';'), '0;1;2;3;4;5;6;7', i % 2 === 0 ? 'ya' : 'tidak',
      ]),
    ],
  }]);
}

export function p(text: string, properties = '') {
  return `<w:p>${properties ? `<w:pPr>${properties}</w:pPr>` : ''}<w:r><w:t>${text.replaceAll('&', '&amp;').replaceAll('<', '&lt;')}</w:t></w:r></w:p>`;
}

export function word(body: string, extras: Record<string, Uint8Array> = {}) {
  return Buffer.from(zipSync({
    '[Content_Types].xml': strToU8('<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>'),
    '_rels/.rels': strToU8('<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>'),
    'word/document.xml': strToU8(`<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>${body}</w:body></w:document>`),
    ...extras,
  }));
}

const cell = (text = '', properties = '') => `<w:tc><w:tcPr>${properties}</w:tcPr>${p(text)}</w:tc>`;
const row = (...cells: string[]) => `<w:tr>${cells.join('')}</w:tr>`;

export const docxFixture = word(p(title, '<w:pStyle w:val="Title"/>') + p(legend) + p('Bagian A') + '<w:tbl>' +
  row(cell('No', '<w:vMerge w:val="restart"/>'), cell('Pertanyaan', '<w:vMerge w:val="restart"/>'), cell('Jawaban', '<w:gridSpan w:val="3"/>')) +
  row(cell('', '<w:vMerge/>'), cell('', '<w:vMerge/>'), cell('SL'), cell('SR'), cell('TP')) +
  labels.map((label, i) => row(cell(`${i + 1}.`), cell(label), cell(), cell(), cell())).join('') + '</w:tbl>');

export function pdf(pages: ReadonlyArray<ReadonlyArray<[number, number, string]>>, [width, height] = [612, 792], imageOnly = false) {
  const kids = pages.map((_, index) => `${4 + index * 2} 0 R`).join(' ');
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>', `<< /Type /Pages /Kids [${kids}] /Count ${pages.length} >>`,
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
  ];
  for (const [index, page] of pages.entries()) {
    const content = imageOnly ? 'q 50 0 0 50 36 700 cm BI /W 1 /H 1 /BPC 8 /CS /G /F /AHx ID\n00>\nEI Q'
      : page.map(([x, y, text]) => `BT /F1 11 Tf ${x} ${y} Td (${text.replace(/[\\()]/gu, '\\$&')}) Tj ET`).join('\n');
    objects.push(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${width} ${height}] /Resources << /Font << /F1 3 0 R >> >> /Contents ${5 + index * 2} 0 R >>`,
      `<< /Length ${Buffer.byteLength(content)} >>\nstream\n${content}\nendstream`);
  }
  let output = '%PDF-1.4\n';
  const offsets = objects.map((object, index) => {
    const offset = Buffer.byteLength(output);
    output += `${index + 1} 0 obj\n${object}\nendobj\n`;
    return offset;
  });
  const xref = Buffer.byteLength(output);
  output += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  for (const offset of offsets) output += `${String(offset).padStart(10, '0')} 00000 n \n`;
  return Buffer.from(`${output}trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`);
}

export const pdfFixture = pdf([[
  [36, 750, title], [36, 720, legend], [36, 699, 'Bagian A'], [36, 674, 'No'], [82, 674, 'Pertanyaan'], [405, 674, 'Jawaban'],
  [405, 652, 'SL'], [460, 652, 'SR'], [515, 652, 'TP'],
  ...labels.flatMap((label, index): Array<[number, number, string]> => [[36, 630 - index * 22, `${index + 1}.`], [82, 630 - index * 22, label]]),
]]);

export const pdf05Anchors = [
  ['Membingungkan', 'Jelas'], ['Lambat', 'Cepat'], ['Membosankan', 'Menarik'], ['Rumit', 'Sederhana'],
  ['Kuno', 'Modern'], ['Sulit dipelajari', 'Mudah dipelajari'], ['Tidak dapat diandalkan', 'Dapat diandalkan'], ['Tidak berguna', 'Berguna'],
];
export const pdf05InstructionTail = 'Semakin dekat angka ke salah satu kata, semakin sesuai kata tersebut dengan penilaian';

// Reproduce the text positions from 05.pdf without checking the original document in.
export function pdf05Fixture(firstSentence = 'Lingkari angka 1-7.') {
  return pdf([[
    [189, 749, 'PENILAIAN TAMPILAN APLIKASI MOBILE'],
    [56, 732, `${firstSentence} ${pdf05InstructionTail}`], [56, 717, 'Anda.'],
    ...pdf05Anchors.flatMap(([left, right], i): Array<[number, number, string]> => {
      const y = 698 - 14 * i;
      return [[56, y, left], ...Array.from({ length: 7 }, (_, j): [number, number, string] => [186 + 34 * j, y, String(j + 1)]), [415, y, right]];
    }),
  ]], [595, 842]);
}
