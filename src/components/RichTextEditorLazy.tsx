'use client';

import { createLazyPart } from '../lib/lazy-part';
import { richTextHtml, richTextPlainText } from '../lib/rich-text';
import { cn } from '../lib/utils';
import type { RichTextEditor as Editor } from './RichTextEditor';

const useRichTextEditor = createLazyPart(() => import('./RichTextEditor').then((module) => module.RichTextEditor));

/**
 * Editor teks kaya yang pustakanya (tiptap, sekitar 140 KB gzip) diunduh setelah halaman tampil.
 * Selama menunggu, isi yang sama ditampilkan dengan ukuran yang sama sehingga halaman tidak bergeser.
 */
export function RichTextEditor(props: Parameters<typeof Editor>[0]) {
  const { part: LoadedEditor, failed } = useRichTextEditor();
  if (LoadedEditor) return <LoadedEditor {...props} />;

  const { value, ariaLabel, placeholder, className, textClassName } = props;
  const empty = !richTextPlainText(value);
  return (
    <div className={cn('relative w-full', className)}>
      {empty ? <span aria-hidden="true" className={cn('pointer-events-none absolute left-0 top-0 text-n400', textClassName)}>{placeholder}</span> : null}
      <div
        role="textbox"
        aria-label={ariaLabel}
        aria-multiline="true"
        aria-readonly="true"
        aria-busy={!failed}
        className={cn('rich-text min-h-[1.5em] w-full whitespace-pre-wrap wrap-break-word', textClassName)}
        dangerouslySetInnerHTML={{ __html: empty ? '<p><br></p>' : richTextHtml(value) }}
      />
      {failed && <p role="alert" className="mt-1 text-caption text-danger">Editor gagal dimuat. Muat ulang halaman ini untuk mengubah teks.</p>}
    </div>
  );
}
