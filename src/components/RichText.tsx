import { richTextHtml } from '../lib/rich-text';
import { cn } from '../lib/utils';

/** Render HTML terbatas yang sudah disanitasi server; string lama tetap di-escape sebagai teks polos. */
export function RichText({ value, className }: { value: string | null | undefined; className?: string }) {
  const html = richTextHtml(value);
  if (!html) return null;
  return <div className={cn('rich-text wrap-break-word', className)} dangerouslySetInnerHTML={{ __html: html }} />;
}
