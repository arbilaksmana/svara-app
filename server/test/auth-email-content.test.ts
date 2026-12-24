import { test } from 'node:test';
import assert from 'node:assert/strict';
import { invitationEmail, resetPasswordEmail, verificationEmail } from '../mailer.ts';

const URL_UJI = 'https://svara.contoh.test/api/auth/verify-email?token=abc&callbackURL=%2Fauth%2Flogin';
const SEKARANG = new Date('2026-12-24T03:00:00Z');
const kerangka = (html: string) => html.slice(0, html.indexOf('<h1'));

for (const [nama, buat, tombol] of [
  ['verifikasi', verificationEmail, 'Verifikasi email'],
  ['atur ulang kata sandi', resetPasswordEmail, 'Atur ulang kata sandi'],
] as const) {
  test(`T25: email ${nama} memakai tata letak dan tombol yang sama dengan email lain`, () => {
    const { html } = buat({ url: URL_UJI, validForSeconds: 3600, now: SEKARANG });
    const undangan = invitationEmail({
      surveyTitle: 'Survei', label: 'Kelas 7', invitationId: 'i', invitationUrl: URL_UJI, code: 'UND-1', expiresAt: null,
    }).html;
    assert.equal(kerangka(html), kerangka(undangan));
    const gayaTombol = (isi: string) => /<a href="[^"]*" style="([^"]*display:inline-block[^"]*)"/u.exec(isi)?.[1];
    assert.ok(gayaTombol(html));
    assert.equal(gayaTombol(html), gayaTombol(undangan));
    assert.ok(html.includes(`>${tombol}</a>`));
    assert.ok(html.includes('token=abc&amp;callbackURL='), 'alamat di dalam HTML harus di-escape');
  });

  test(`T25: email ${nama} menyebut lama berlaku pada HTML dan teks biasa`, () => {
    const satuJam = buat({ url: URL_UJI, validForSeconds: 3600, now: SEKARANG });
    for (const isi of [satuJam.html, satuJam.text]) {
      assert.match(isi, /berlaku 1 jam, sampai 24 Des 2026,? (?:pukul )?11[.:]00 WIB/u);
      assert.doesNotMatch(isi, /batas waktu/u);
    }
    assert.match(buat({ url: URL_UJI, validForSeconds: 1800, now: SEKARANG }).text, /berlaku 30 menit, sampai .*10[.:]30 WIB/u);
    assert.match(buat({ url: URL_UJI, validForSeconds: 86_400, now: SEKARANG }).text, /berlaku 24 jam, sampai 25 Des 2026/u);
  });

  test(`T25: email ${nama} tetap lengkap sebagai teks biasa`, () => {
    const { text } = buat({ url: URL_UJI, validForSeconds: 3600, now: SEKARANG });
    assert.ok(text.includes(`\n${URL_UJI}\n`) || text.includes(`: ${URL_UJI}\n`), 'alamat utuh pada barisnya');
    assert.doesNotMatch(text, /<[a-z/]|&amp;/u);
    assert.match(text, /abaikan email ini/u);
  });
}
