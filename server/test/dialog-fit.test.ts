import { test } from 'node:test';
import assert from 'node:assert/strict';
import { isValidElement, type ComponentProps, type ReactElement, type ReactNode } from 'react';
import { compile } from 'tailwindcss';
import { DialogContent } from '../../src/components/ui/dialog.tsx';
import { SheetContent } from '../../src/components/ui/sheet.tsx';

type Box = {
  className: string;
  children?: ReactNode;
  onKeyUp?: (event: unknown) => void;
  onOpenAutoFocus?: (event: unknown) => void;
  onCloseAutoFocus?: (event: unknown) => void;
};

function findBox(node: ReactNode): ReactElement<Box> | null {
  if (Array.isArray(node)) {
    for (const child of node) {
      const found = findBox(child);
      if (found) return found;
    }
    return null;
  }
  if (!isValidElement<Box & { 'data-slot'?: string }>(node)) return null;
  return /^(?:dialog|sheet)-content$/u.test(node.props['data-slot'] ?? '') ? node : findBox(node.props.children);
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

/** Halaman tiruan: cukup elemen terfokus dan pencarian id, yaitu yang dipakai pengembalian fokus. */
function fakePage(elements: Record<string, { gone?: boolean; closest?: () => unknown }>) {
  const body = {};
  const page: { body: object; activeElement: unknown; getElementById: (id: string) => unknown } = {
    body,
    activeElement: body,
    getElementById: (id) => nodes[id] ?? null,
  };
  const nodes: Record<string, object> = Object.fromEntries(
    Object.entries(elements).map(([id, options]) => {
      const node = { id, closest: options.closest ?? (() => null), focus: () => { if (!options.gone) page.activeElement = node; } };
      return [id, node];
    }),
  );
  return { page, nodes };
}

const focusEvent = (currentTarget: object) => {
  const event = { currentTarget, defaultPrevented: false, preventDefault: () => { event.defaultPrevented = true; } };
  return event;
};

for (const [name, Content] of [['dialog', DialogContent], ['panel samping', SheetContent]] as const) {
  /** Buka lalu tutup kotak; `during` berjalan setelah kotak hilang dan sebelum fokus dikembalikan. */
  const openAndClose = (
    { page, nodes }: ReturnType<typeof fakePage>,
    opener: string,
    during: () => void = () => {},
    props: object = {},
  ) => {
    const original = Object.getOwnPropertyDescriptor(globalThis, 'document');
    Object.defineProperty(globalThis, 'document', { value: page, configurable: true });
    try {
      const box = findBox(Content({ children: 'isi', ...props }));
      const container = {};
      page.activeElement = nodes[opener];
      box?.props.onOpenAutoFocus?.(focusEvent(container));
      page.activeElement = page.body;
      during();
      const closing = focusEvent(container);
      box?.props.onCloseAutoFocus?.(closing);
      return { focused: (page.activeElement as { id?: string }).id ?? 'BODY', prevented: closing.defaultPrevented };
    } finally {
      if (original) Object.defineProperty(globalThis, 'document', original);
      else Reflect.deleteProperty(globalThis, 'document');
    }
  };

  test(`${name}: fokus kembali ke tombol yang membukanya`, () => {
    assert.deepEqual(openAndClose(fakePage({ hapus: {}, 'konten-utama': {} }), 'hapus'), { focused: 'hapus', prevented: true });
  });

  test(`${name}: dibuka dari menu, fokus kembali ke tombol menu`, () => {
    const fake = fakePage({
      butir: { gone: true, closest: () => ({ getAttribute: () => 'tombol-menu' }) },
      'tombol-menu': {},
      'konten-utama': {},
    });
    assert.equal(openAndClose(fake, 'butir').focused, 'tombol-menu');
  });

  test(`${name}: tombol pembuka ikut terhapus, fokus ke isi halaman`, () => {
    assert.equal(openAndClose(fakePage({ hapus: { gone: true }, 'konten-utama': {} }), 'hapus').focused, 'konten-utama');
  });

  test(`${name}: tujuan fokus dari halaman tidak ditimpa`, () => {
    const fake = fakePage({ hapus: {}, hasil: {}, 'konten-utama': {} });
    assert.equal(openAndClose(fake, 'hapus', () => { fake.page.activeElement = fake.nodes.hasil; }).focused, 'hasil');
    const own = openAndClose(fake, 'hapus', undefined, {
      onCloseAutoFocus: (event: Event) => { event.preventDefault(); (fake.nodes.hasil as { focus: () => void }).focus(); },
    });
    assert.equal(own.focused, 'hasil');
  });
}
