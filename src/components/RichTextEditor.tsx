'use client';

import { useEffect, useState } from 'react';
import { EditorContent, useEditor, type Editor } from '@tiptap/react';
import StarterKit from '@tiptap/starter-kit';
import { richTextEditorValue, richTextPlainText } from '../lib/rich-text';
import { cn } from '../lib/utils';

function normalizedHtml(editor: Editor): string {
  const html = editor.getHTML();
  return richTextPlainText(html) ? html : '';
}

function ToolbarButton({ label, pressed, onClick, disabled }: { label: string; pressed?: boolean; onClick: () => void; disabled?: boolean }) {
  return (
    <button
      type="button"
      aria-label={label}
      aria-pressed={pressed ?? false}
      title={label}
      disabled={disabled}
      onMouseDown={(event) => event.preventDefault()}
      onClick={onClick}
      className={cn(
        'grid min-h-9 min-w-9 place-items-center rounded-md px-2 text-caption font-bold text-n700 hover:bg-n100 focus-visible:outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50 disabled:opacity-40',
        pressed && 'bg-action-soft text-action',
      )}
    >
      {label}
    </button>
  );
}

export function RichTextEditor({
  value,
  onChange,
  ariaLabel,
  placeholder,
  className,
  textClassName,
}: {
  value: string;
  onChange: (value: string) => void;
  ariaLabel: string;
  placeholder: string;
  className?: string;
  textClassName?: string;
}) {
  const [focused, setFocused] = useState(false);
  const editor = useEditor({
    extensions: [
      StarterKit.configure({
        heading: false,
        blockquote: false,
        codeBlock: false,
        horizontalRule: false,
        code: false,
        strike: false,
        link: {
          openOnClick: false,
          autolink: true,
          protocols: ['http', 'https', 'mailto'],
          HTMLAttributes: { rel: 'noopener noreferrer', target: '_blank' },
        },
      }),
    ],
    content: richTextEditorValue(value),
    // Berkas ini hanya dimuat di browser (lihat RichTextEditorLazy), jadi isi langsung ada di render pertama.
    immediatelyRender: true,
    onUpdate: ({ editor: current }) => onChange(normalizedHtml(current)),
    editorProps: {
      attributes: {
        'aria-label': ariaLabel,
        role: 'textbox',
        'aria-multiline': 'true',
        class: cn('rich-text min-h-[1.5em] w-full rounded-sm focus:outline-2 focus:outline-offset-2 focus:outline-action', textClassName),
      },
    },
  });

  useEffect(() => {
    if (!editor) return;
    const next = richTextEditorValue(value);
    if (next !== normalizedHtml(editor) && next !== editor.getHTML()) {
      editor.commands.setContent(next, { emitUpdate: false });
    }
  }, [editor, value]);

  const empty = !richTextPlainText(value);
  return (
    <div
      className={cn('relative w-full', className)}
      onFocusCapture={() => setFocused(true)}
      onBlurCapture={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setFocused(false);
      }}
    >
      {focused && editor ? (
        <div role="toolbar" aria-label={`Format ${ariaLabel}`} className="sticky top-14 z-10 [@media(max-height:500px)]:top-2 mb-1 flex w-fit max-w-full flex-wrap items-center gap-0.5 rounded-lg border border-n200 bg-n0 p-1 shadow-raised">
          <ToolbarButton label="Tebal" pressed={editor.isActive('bold')} onClick={() => editor.chain().focus().toggleBold().run()} />
          <ToolbarButton label="Miring" pressed={editor.isActive('italic')} onClick={() => editor.chain().focus().toggleItalic().run()} />
          <ToolbarButton label="Garis bawah" pressed={editor.isActive('underline')} onClick={() => editor.chain().focus().toggleUnderline().run()} />
          <ToolbarButton label="Tautan" pressed={editor.isActive('link')} onClick={() => {
            const previous = editor.getAttributes('link').href as string | undefined;
            const input = window.prompt('Masukkan tautan http, https, atau mailto. Kosongkan untuk melepas tautan.', previous ?? 'https://');
            if (input === null) return;
            const trimmed = input.trim();
            if (!trimmed) editor.chain().focus().unsetLink().run();
            else if (/^(https?:|mailto:)/i.test(trimmed)) editor.chain().focus().extendMarkRange('link').setLink({ href: trimmed }).run();
          }} />
          <ToolbarButton label="Daftar berpoin" pressed={editor.isActive('bulletList')} onClick={() => editor.chain().focus().toggleBulletList().run()} />
          <ToolbarButton label="Daftar bernomor" pressed={editor.isActive('orderedList')} onClick={() => editor.chain().focus().toggleOrderedList().run()} />
          <ToolbarButton label="Hapus format" onClick={() => editor.chain().focus().unsetAllMarks().clearNodes().run()} />
        </div>
      ) : null}
      {empty ? <span aria-hidden="true" className={cn('pointer-events-none absolute left-0 top-0 text-n400', textClassName)}>{placeholder}</span> : null}
      <EditorContent editor={editor} />
    </div>
  );
}
