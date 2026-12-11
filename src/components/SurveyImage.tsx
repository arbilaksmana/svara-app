import type { SurveyImage } from '../lib/types';
import { cn } from '../lib/utils';

/** Gambar instrumen dengan dimensi intrinsik eksplisit untuk mencegah layout shift. */
export const SURVEY_BANNER_CLASS = 'h-24 w-full object-cover object-center sm:h-32';

export function SurveyImageFigure({ image, src, className, fallbackAlt = '', priority = false }: { image: Pick<SurveyImage, 'width' | 'height' | 'alt_text'>; src: string; className?: string; fallbackAlt?: string; priority?: boolean }) {
  return (
    <img
      src={src}
      width={image.width}
      height={image.height}
      alt={image.alt_text?.trim() || fallbackAlt}
      loading={priority ? 'eager' : 'lazy'}
      fetchPriority={priority ? 'high' : undefined}
      decoding="async"
      className={cn('mx-auto block h-auto max-w-full rounded-md outline -outline-offset-1 outline-black/10', className)}
    />
  );
}
