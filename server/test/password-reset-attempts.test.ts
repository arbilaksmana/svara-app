import { beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import {
  PASSWORD_RESET_WINDOW_MS,
  passwordResetAttemptCopy,
  readPasswordResetAttempts,
  recordPasswordResetAttempt,
} from '../../src/lib/password-reset-attempts.ts';

const KEY = 'svara.password-reset-attempts.v1';
const BASE_TIME = Date.parse('2026-12-10T12:00:00.000Z');

class MemoryStorage implements Storage {
  #items = new Map<string, string>();
  get length() { return this.#items.size; }
  clear() { this.#items.clear(); }
  getItem(key: string) { return this.#items.get(key) ?? null; }
  key(index: number) { return [...this.#items.keys()][index] ?? null; }
  removeItem(key: string) { this.#items.delete(key); }
  setItem(key: string, value: string) { this.#items.set(key, String(value)); }
}

let storage: MemoryStorage;

beforeEach(() => {
  storage = new MemoryStorage();
});

test('penghitung reset sandi mengabaikan JSON rusak dan entri tidak valid', () => {
  storage.setItem(KEY, '{bukan json');
  assert.equal(readPasswordResetAttempts(BASE_TIME, storage).length, 0);

  storage.setItem(KEY, JSON.stringify([null, 'bukan angka', 0, BASE_TIME]));
  assert.equal(readPasswordResetAttempts(BASE_TIME + 1000, storage).length, 1);
});

test('penghitung reset sandi memakai jendela 15 menit yang bergerak', () => {
  const insideWindow = BASE_TIME - PASSWORD_RESET_WINDOW_MS + 1;
  const outsideWindow = BASE_TIME - PASSWORD_RESET_WINDOW_MS - 1;
  storage.setItem(KEY, JSON.stringify([outsideWindow, insideWindow]));

  assert.deepEqual(readPasswordResetAttempts(BASE_TIME, storage), [insideWindow]);

  assert.deepEqual(recordPasswordResetAttempt(BASE_TIME, storage), [insideWindow, BASE_TIME]);
  assert.deepEqual(JSON.parse(storage.getItem(KEY) ?? '[]'), [insideWindow, BASE_TIME]);
});

test('penghitung reset sandi bertahan melewati reload dan dibatasi maksimal lima entri', () => {
  storage.setItem(KEY, JSON.stringify([1, 2, 3, 4].map((offset) => BASE_TIME - offset * 1000)));

  const firstRead = readPasswordResetAttempts(BASE_TIME, storage);
  assert.equal(firstRead.length, 4);

  const afterRecord = recordPasswordResetAttempt(BASE_TIME, storage);
  assert.equal(afterRecord.length, 5);
  assert.equal(readPasswordResetAttempts(BASE_TIME, storage).length, 5, 'state harus terbaca ulang seolah setelah reload');

  const sixth = recordPasswordResetAttempt(BASE_TIME + 1000, storage);
  assert.equal(sixth.length, 5);
  assert.equal(sixth.at(-1), BASE_TIME + 1000);
});

test('penghitung reset sandi gagal diam-diam bila storage perangkat menolak penulisan', () => {
  storage.setItem = () => { throw new Error('quota penuh'); };

  assert.deepEqual(recordPasswordResetAttempt(BASE_TIME, storage), [BASE_TIME]);
  assert.equal(readPasswordResetAttempts(BASE_TIME, storage).length, 0);
});

test('copy penghitung reset sandi tidak menjanjikan ketersediaan rolling persis', () => {
  const tanpaCooldown = passwordResetAttemptCopy(2, 0);
  assert.equal(
    tanpaCooldown,
    'Percobaan di perangkat ini: 2 dari 5. Bila server menolak karena batas, coba lagi setelah jeda 15 menit.',
  );
  assert.doesNotMatch(tanpaCooldown, /dari 5 dalam 15 menit/, 'copy tidak boleh menyiratkan kuota rolling persis');

  assert.equal(
    passwordResetAttemptCopy(2, 60),
    'Tautan baru dapat dikirim ulang dalam 60 detik. Percobaan di perangkat ini: 2 dari 5. Bila server menolak karena batas, coba lagi setelah jeda 15 menit.',
  );
});
