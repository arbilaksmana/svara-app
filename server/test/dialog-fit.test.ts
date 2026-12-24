import { test } from 'node:test';
import assert from 'node:assert/strict';
import { isValidElement, type ComponentProps, type ReactElement, type ReactNode } from 'react';
import { compile } from 'tailwindcss';
import { DialogContent } from '../../src/components/ui/dialog.tsx';

type Box = { className: string; children?: ReactNode; onKeyUp?: (event: unknown) => void };

function findBox(node: ReactNode): ReactElement<Box> | null {
  if (Array.isArray(node)) {
    for (const child of node) {
      const found = findBox(child);
      if (found) return found;
    }
    return null;
  }
  if (!isValidElement<Box & { 'data-slot'?: string }>(node)) return null;
  return node.props['data-slot'] === 'dialog-content' ? node : findBox(node.props.children);
}

/** CSS yang benar-benar berlaku pada kotak dialog, dibuat oleh Tailwind dari kelas akhirnya. */
async function dialogCss(props: ComponentProps<typeof DialogContent> = {}): Promise<Map<string, string>> {
  const box = findBox(DialogContent({ children: 'isi', ...props }));
  assert.ok(box, 'kotak dialog harus dirender');
  const { build } = await compile('@tailwind utilities;');
  const css = build(box.props.className.split(/\s+/));
  // Hanya deklarasi tanpa varian (hover:, sm:, ...): blok bersarang dibuang dari dalam ke luar.
  const applied = new Map<string, string>();
  for (const [, body] of css.matchAll(/^\.[^{]+\{([^{}]*)\}/gmu)) {
    for (const [, name, value] of body.matchAll(/([\w-]+):\s*([^;]+);/gu)) applied.set(name, value.trim());
  }
  return applied;
}

test('dialog dasar tidak lebih tinggi dari layar dan isinya dapat digulir', async () => {
  for (const className of [undefined, 'sm:max-w-md', 'sm:max-w-3xl']) {
    const css = await dialogCss({ className });
    assert.equal(css.get('max-height'), 'calc(100dvh - 2rem)', `${className}: tinggi harus dibatasi tinggi layar`);
    assert.equal(css.get('overflow-y'), 'auto', `${className}: isi yang lebih tinggi harus dapat digulir`);
  }
});

test('dialog dengan guliran di dalam tidak ikut bergulir di kotak luarnya', async () => {
  // Impor pertanyaan (hidden) dan Pratinjau responden (visible) menggulir bagian isinya sendiri.
  for (const overflow of ['hidden', 'visible']) {
    const css = await dialogCss({ className: `max-h-[calc(100dvh-2rem)] overflow-${overflow}` });
    assert.equal(css.get('overflow'), overflow);
    assert.equal(css.has('overflow-y'), false, `overflow-${overflow}: guliran bawaan harus kalah`);
  }
});

test('batas tinggi khusus dari pemanggil tetap dipakai', async () => {
  const css = await dialogCss({ className: 'max-h-[90vh] overflow-y-auto' });
  assert.equal(css.get('max-height'), '90vh');
  assert.equal(css.get('overflow-y'), 'auto');
});

test('fokus yang dipindah dengan Tab selalu digulirkan ke dalam pandangan', () => {
  // Radix memutar fokus di ujung dialog dengan preventScroll, jadi Tutup bisa terfokus di luar layar.
  const calls: unknown[] = [];
  const box = findBox(DialogContent({ children: 'isi', onKeyUp: () => calls.push('pemanggil') }));
  const target = { scrollIntoView: (options: unknown) => calls.push(options) };
  assert.ok(box?.props.onKeyUp);

  box.props.onKeyUp({ key: 'Tab', target });
  assert.deepEqual(calls, ['pemanggil', { block: 'nearest' }]);

  calls.length = 0;
  box.props.onKeyUp({ key: 'a', target });
  assert.deepEqual(calls, ['pemanggil'], 'mengetik tidak boleh menggeser dialog');
});
