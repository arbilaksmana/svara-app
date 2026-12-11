'use client';

import { useRef, useState } from 'react';
import { Image as ImageIcon } from 'runeicons-react/icons/Image';
import { Pencil } from 'runeicons-react/icons/Pencil';
import { Trash2 } from 'runeicons-react/icons/Trash2';
import { withIconClass } from '../components/rune-icon';
import { SURVEY_BANNER_CLASS, SurveyImageFigure } from '../components/SurveyImage';
import { Button } from '../components/ui/button';
import { managerSurveyImageUrl } from '../lib/api';
import { CreatorButton } from './creator-ui';
import { deleteImage, uploadImage } from '../lib/store';
import type { SurveyImage } from '../lib/types';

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
  onBeforeUpload,
  onServerChange,
}: {
  surveyId: string;
  image: SurveyImage | undefined;
  ownerType: 'question' | 'survey';
  ownerKey: string;
  label: string;
  disabled?: boolean;
  /** Gambar ini sudah menjadi bagian versi terbit; server tetap menjadi sumber kebenaran penolakan 409. */
  locked?: boolean;
  onBeforeUpload?: () => Promise<boolean>;
  onServerChange?: () => void;
}) {
  const inputRef = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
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
      await uploadImage(surveyId, {
        owner_type: ownerType,
        owner_key: ownerKey,
        file_base64: await fileToBase64(file),
      });
      onServerChange?.();
      setMessage(image ? 'Gambar diganti.' : 'Gambar ditambahkan.');
    } catch (error) {
      setMessage(error instanceof Error ? error.message : 'Gambar gagal diunggah.');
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
      await deleteImage(surveyId, image.id);
      onServerChange?.();
      setMessage('Gambar dihapus.');
    } catch (error) {
      setMessage(error instanceof Error ? error.message : 'Gambar gagal dihapus.');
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
        <div className={`relative max-w-full min-w-28 rounded-md bg-n50 ${ownerType === 'survey' ? 'w-full' : 'w-fit'}`}>
          <SurveyImageFigure image={image} src={managerSurveyImageUrl(surveyId, image.id)} fallbackAlt={label} className={ownerType === 'survey' ? SURVEY_BANNER_CLASS : 'max-h-72 w-auto'} />
          <div className="absolute end-2 top-2 flex gap-1">
            <Button type="button" variant="outline" size="icon" className="size-11 bg-n0" aria-label={`Ganti ${subject}`} title={`Ganti ${subject}`} disabled={busy || locked || unavailable} onClick={() => inputRef.current?.click()}>
              <ReplaceImageIcon aria-hidden="true" className="size-4" />
            </Button>
            <Button type="button" variant="outline" size="icon" className="size-11 bg-n0 text-danger" aria-label={`Hapus ${subject}`} title={`Hapus ${subject}`} disabled={busy || locked || unavailable} onClick={() => void remove()}>
              <RemoveImageIcon aria-hidden="true" className="size-4" />
            </Button>
          </div>
        </div>
      ) : (
        <CreatorButton type="button" variant="secondary" className="min-h-10 px-3" loading={busy} disabled={unavailable} onClick={() => inputRef.current?.click()}>
          <AddImageIcon aria-hidden="true" className="size-4" /> Tambah {subject}
        </CreatorButton>
      )}
      {unavailable ? <p className="mt-1 text-caption text-ink-muted">Simpan draf untuk mendapatkan kode pertanyaan sebelum menambah gambar.</p> : null}
      {locked ? <p className="mt-1 text-caption text-ink-muted">Gambar versi terbit tidak dapat diganti atau dihapus.</p> : null}
      {busy || message ? <p role="status" className="mt-1 text-caption text-ink-muted">{busy ? 'Menyimpan perubahan gambar…' : message}</p> : null}
    </div>
  );
}
