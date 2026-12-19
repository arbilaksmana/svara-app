import { buildSmallWorkbook } from '../technostress-xlsx.ts';
import { EXCEL_GUIDE_SHEET, EXCEL_IMPORT_HEADERS, EXCEL_IMPORT_SHEET, EXCEL_SURVEY_SHEET, EXCEL_SURVEY_TITLE } from './excel-template.ts';

export function buildExcelImportTemplate() {
  return buildSmallWorkbook([
    {
      name: EXCEL_SURVEY_SHEET, widths: [26, 60],
      rows: [
        ['Informasi survei', 'Isi'],
        [EXCEL_SURVEY_TITLE, ''],
      ],
    },
    {
      name: EXCEL_IMPORT_SHEET, widths: [24, 48, 21, 36, 18, 12],
      rows: [
        EXCEL_IMPORT_HEADERS,
        ['Akses', 'Pernah berkunjung ke taman?', 'pilihan tunggal', 'Ya;Tidak', '', 'ya'],
        ['Akses', 'Apa saran Anda untuk taman?', 'isian singkat', '', '', 'tidak'],
        ['Fasilitas', 'Bagaimana kondisi jalur taman?', 'skala', 'Buruk;Cukup;Baik', '0;2;4', 'ya'],
      ],
    },
    {
      name: EXCEL_GUIDE_SHEET, widths: [26, 105],
      rows: [
        ['Cara mengisi', 'Keterangan'],
        ['Lembar Survei', 'Isi Judul survei di sel B2, maksimal 200 karakter. Jika kosong, judul draf menjadi Instrumen impor.'],
        ['Lembar Instrumen', 'Ganti baris contoh dengan satu pertanyaan per baris. Jangan ubah kepala kolom.'],
        ['Bagian dan Pertanyaan', 'Tulis nama bagian dan teks pertanyaan. Bagian boleh dikosongkan.'],
        ['Tipe', 'Isi dengan isian singkat, pilihan tunggal, atau skala.'],
        ['Pilihan', 'Pisahkan dengan titik koma (;). Kosongkan untuk isian singkat.'],
        ['Skor', 'Pisahkan dengan titik koma (;), sesuai urutan pilihan. Wajib untuk skala; skor skala harus berbeda.'],
        ['Wajib', 'Isi ya atau tidak.'],
        ['Unggah', 'Simpan sebagai .xlsx, unggah ke Svara, lalu periksa draf di Susun.'],
      ],
    },
  ]);
}
