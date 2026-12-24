'use client';

import { useRef, useState } from 'react';
import { Image as ImageIcon } from 'runeicons-react/icons/Image';
import { Pencil } from 'runeicons-react/icons/Pencil';
import { Trash2 } from 'runeicons-react/icons/Trash2';
import { withIconClass } from '../components/rune-icon';
import { SURVEY_BANNER_CLASS, SurveyImageFigure } from '../components/SurveyImage';
import { Button } from '../components/ui/button';
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from '../components/ui/tooltip';
import { managerSurveyImageUrl } from '../lib/api';
import { CREATOR_PRESS, CreatorButton } from './creator-ui';
import type { ApplyServerChange } from '../lib/draft-session';
import { deleteImage, uploadImage } from '../lib/store';
import { useToast } from '../components/Toast';
import type { SurveyImage } from '../lib/types';
import { cn } from '../lib/utils';

const AddImageIcon = withIconClass(ImageIcon);
const ReplaceImageIcon = withIconClass(Pencil);
const RemoveImageIcon = withIconClass(Trash2);
const MAX_IMAGE_BYTES = 5 * 1024 * 1024;
const IMAGE_TYPES = new Set(['image/jpeg', 'image/png', 'image/webp', 'image/gif']);

async function fileToBase64(file: File): Promise<string> {
  const bytes = new Uint8Array(await file.arrayBuffer());
  let binary = '';
  for (let offset = 0; offset < bytes.length; offset += 0x8000) {
    binary += String.fromCharCode(...bytes.subarray(offset, offset + 0x8000));
  }
  return btoa(binary);
}

export function SurveyImageEditor({
  surveyId,
  image,
  ownerType,
  ownerKey,
  label,
  disabled = false,
  locked = false,
  removeLocked = locked,
  onBeforeUpload,
  applyServerChange = (task) => task(),
  compactTrigger = false,
}: {
  surveyId: string;
  image: SurveyImage | undefined;
  ownerType: 'question' | 'survey';
  ownerKey: string;
  label: string;
  disabled?: boolean;
  /** Gambar ini sudah menjadi bagian versi terbit dan tidak bisa diganti. */
  locked?: boolean;
  /** Default mengikuti lock penggantian; banner boleh dihapus terpisah dari versi terbit. */
  removeLocked?: boolean;
  onBeforeUpload?: () => Promise<boolean>;
  /** Jalankan perubahan gambar bergantian dengan autosave editor. */
  applyServerChange?: ApplyServerChange;
  /** Bila true dan belum ada gambar, pemicu unggah berupa tombol ikon saja (ditempatkan pemanggil di pojok kartu). */
  compactTrigger?: boolean;
}) {
  const inputRef = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const notify = useToast();
  const unavailable = disabled || !ownerKey;
  const subject = ownerType === 'survey' ? 'banner' : 'gambar';

  async function choose(file: File | undefined) {
    if (!file) return;
    if (!IMAGE_TYPES.has(file.type)) {
      setMessage('Pilih gambar JPG, PNG, WebP, atau GIF.');
      return;
    }
    if (file.size > MAX_IMAGE_BYTES) {
      setMessage('Gambar maksimal 5 MB.');
      return;
    }
    setBusy(true);
    setMessage(null);
    try {
      if (onBeforeUpload && !(await onBeforeUpload())) throw new Error('Simpan draf terlebih dahulu sebelum mengunggah gambar.');
      const fileBase64 = await fileToBase64(file);
      await applyServerChange(() => uploadImage(surveyId, { owner_type: ownerType, owner_key: ownerKey, file_base64: fileBase64 }));
      if (compactTrigger) notify(image ? 'Gambar diganti.' : 'Gambar ditambahkan.');
      else setMessage(image ? 'Gambar diganti.' : 'Gambar ditambahkan.');
    } catch (error) {
      if (compactTrigger) notify(error instanceof Error ? error.message : 'Gambar gagal diunggah.', 'danger');
      else setMessage(error instanceof Error ? error.message : 'Gambar gagal diunggah.');
    } finally {
      setBusy(false);
      if (inputRef.current) inputRef.current.value = '';
    }
  }

  async function remove() {
    if (!image) return;
    setBusy(true);
    setMessage(null);
    try {
      await applyServerChange(() => deleteImage(surveyId, image.id));
      if (compactTrigger) notify('Gambar dihapus.');
      else setMessage('Gambar dihapus.');
    } catch (error) {
      if (compactTrigger) notify(error instanceof Error ? error.message : 'Gambar gagal dihapus.', 'danger');
      else setMessage(error instanceof Error ? error.message : 'Gambar gagal dihapus.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <div onClick={(event) => event.stopPropagation()}>
      <input
        ref={inputRef}
        type="file"
        accept="image/jpeg,image/png,image/webp,image/gif"
        hidden
        onChange={(event) => {
          const file = event.target.files?.[0];
          event.target.value = '';
          void choose(file);
        }}
      />
      {image ? (
        <div className="w-full max-w-full rounded-md bg-n50">
          <div className={`relative mx-auto min-w-28 ${ownerType === 'survey' ? 'w-full' : 'w-fit max-w-full'}`}>
            <SurveyImageFigure image={image} src={managerSurveyImageUrl(surveyId, image.id)} fallbackAlt={label} className={ownerType === 'survey' ? SURVEY_BANNER_CLASS : 'mx-auto max-h-72 w-auto'} />
            <div className="absolute end-2 top-2 flex gap-1">
              <Button type="button" variant="outline" size="icon" className={cn('bg-n0', CREATOR_PRESS)} aria-label={`Ganti ${subject}`} title={`Ganti ${subject}`} disabled={busy || locked || unavailable} onClick={() => inputRef.current?.click()}>
                <ReplaceImageIcon aria-hidden="true" className="size-4" />
              </Button>
              <Button type="button" variant="outline" size="icon" className={cn('bg-n0 text-danger', CREATOR_PRESS)} aria-label={`Hapus ${subject}`} title={`Hapus ${subject}`} disabled={busy || removeLocked || unavailable} onClick={() => void remove()}>
                <RemoveImageIcon aria-hidden="true" className="size-4" />
              </Button>
            </div>
          </div>
        </div>
      ) : compactTrigger ? (
        <TooltipProvider>
          <Tooltip>
            <TooltipTrigger asChild>
              <Button type="button" variant="outline" size="icon" className={cn('bg-n0', CREATOR_PRESS)} aria-label={unavailable ? `Tambah ${subject} (simpan draf terlebih dahulu)` : `Tambah ${subject}`} disabled={busy || unavailable} onClick={() => inputRef.current?.click()}>
                <AddImageIcon aria-hidden="true" className="size-4" />
              </Button>
            </TooltipTrigger>
            <TooltipContent>{unavailable ? 'Simpan draf terlebih dahulu sebelum menambah gambar' : `Tambah ${subject}`}</TooltipContent>
          </Tooltip>
        </TooltipProvider>
      ) : (
        <CreatorButton type="button" variant="secondary" className="min-h-10 px-3" loading={busy} disabled={unavailable} onClick={() => inputRef.current?.click()}>
          <AddImageIcon aria-hidden="true" className="size-4" /> Tambah {subject}
        </CreatorButton>
      )}
      {!compactTrigger && unavailable ? <p className="mt-1 text-caption text-ink-muted">Simpan draf untuk mendapatkan kode pertanyaan sebelum menambah gambar.</p> : null}
      {!compactTrigger && locked ? (
        <p className="mt-1 text-caption text-ink-muted">
          {removeLocked ? 'Gambar versi terbit tidak dapat diganti atau dihapus.' : 'Banner versi terbit tidak dapat diganti. Hapus hanya berlaku pada draf.'}
        </p>
      ) : null}
      {busy && compactTrigger ? <p role="status" className="sr-only">Menyimpan perubahan gambar…</p> : null}
      {!compactTrigger && (busy || message) ? <p role="status" className="mt-1 text-caption text-ink-muted">{busy ? 'Menyimpan perubahan gambar…' : message}</p> : null}
    </div>
  );
}
