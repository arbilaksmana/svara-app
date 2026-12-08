import type { SurveyImage } from '../lib/types';
import { cn } from '../lib/utils';

/** Gambar instrumen dengan dimensi intrinsik eksplisit untuk mencegah layout shift. */
export function SurveyImageFigure({ image, src, className }: { image: Pick<SurveyImage, 'width' | 'height' | 'alt_text'>; src: string; className?: string }) {
  return (
    <img
      src={src}
      width={image.width}
      height={image.height}
      alt={image.alt_text ?? ''}
      loading="lazy"
      decoding="async"
      className={cn('mx-auto block h-auto max-w-full rounded-md outline -outline-offset-1 outline-black/10', className)}
    />
  );
}
