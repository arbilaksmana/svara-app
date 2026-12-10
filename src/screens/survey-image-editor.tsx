'use client';

import { useRef, useState } from 'react';
import { Image as ImageIcon } from 'runeicons-react/icons/Image';
import { Trash2 } from 'runeicons-react/icons/Trash2';
import { withIconClass } from '../components/rune-icon';
import { Input } from '../components/ui/input';
import { CreatorButton } from './creator-ui';
import { deleteImage, updateImageAlt, uploadImage } from '../lib/store';
import type { SurveyImage } from '../lib/types';

const AddImageIcon = withIconClass(ImageIcon);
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
  disabled = false,
  locked = false,
  onBeforeUpload,
  onServerChange,
}: {
  surveyId: string;
  image: SurveyImage | undefined;
  ownerType: 'question' | 'survey';
  ownerKey: string;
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
    <div className="mt-3 rounded-lg border border-n200 bg-n50 p-3" onClick={(event) => event.stopPropagation()}>
      <input
        ref={inputRef}
        type="file"
        accept="image/jpeg,image/png,image/webp,image/gif"
        className="sr-only"
        aria-label={image ? 'Ganti gambar' : 'Tambah gambar'}
        onChange={(event) => void choose(event.target.files?.[0])}
      />
      {image ? (
        <div className="flex flex-col gap-3">
          <label className="flex flex-col gap-1 text-caption text-n600">
            <span className="font-bold">Teks alternatif <span className="font-normal text-ink-muted">(opsional)</span></span>
            <Input
              key={`${image.id}:${image.alt_text ?? ''}`}
              defaultValue={image.alt_text ?? ''}
              maxLength={500}
              placeholder="Kosongkan bila gambar hanya dekoratif"
              disabled={locked || busy}
              onBlur={(event) => {
                const next = event.target.value.trim();
                if (!locked && next !== (image.alt_text ?? '')) void updateImageAlt(surveyId, image.id, next || null).then(() => onServerChange?.()).catch((error) => setMessage(error instanceof Error ? error.message : 'Teks alternatif gagal disimpan.'));
              }}
            />
          </label>
        </div>
      ) : null}
      <div className="mt-2 flex flex-wrap items-center gap-2">
        <CreatorButton type="button" variant="secondary" className="min-h-10 px-3" loading={busy} disabled={unavailable || locked} onClick={() => inputRef.current?.click()}>
          <AddImageIcon className="size-4" /> {image ? 'Ganti gambar' : 'Tambah gambar'}
        </CreatorButton>
        {image ? <CreatorButton type="button" variant="ghost" className="min-h-10 px-3 text-danger" disabled={busy || locked} onClick={() => void remove()}><RemoveImageIcon className="size-4" /> Hapus gambar</CreatorButton> : null}
      </div>
      {unavailable ? <p className="mt-1 text-caption text-ink-muted">Simpan draf sampai kode pertanyaan terbit sebelum menambah gambar.</p> : null}
      {locked ? <p className="mt-1 text-caption text-ink-muted">Gambar ini sudah menjadi bagian versi yang pernah terbit, jadi tidak dapat dihapus atau diganti.</p> : null}
      {message ? <p role="status" className="mt-1 text-caption text-ink-muted">{message}</p> : null}
    </div>
  );
}
