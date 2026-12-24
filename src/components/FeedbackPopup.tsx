'use client';

import { useState } from 'react';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from './ui/dialog';
import { Button } from './ui';
import { writeFeedbackHandoff, type FeedbackIdentity } from '../lib/draft';
import { ROUTES } from '../lib/routes';

export function FeedbackPopup({
  token,
  identity,
  onClose,
}: {
  token: string;
  identity: FeedbackIdentity;
  onClose: () => void;
}) {
  const [blocked, setBlocked] = useState(false);
  const openSurvey = () => {
    const tab = window.open('about:blank', '_blank');
    if (!tab) {
      setBlocked(true);
      return;
    }
    tab.opener = null;
    writeFeedbackHandoff(tab, token, identity);
    tab.location.assign(new URL(ROUTES.respondentIntro(token), window.location.origin).href);
    onClose();
  };

  return (
    <Dialog open onOpenChange={(next) => { if (!next) onClose(); }}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Suka dengan Svara?</DialogTitle>
          <DialogDescription>
            Bantu kami meningkatkan kualitas Svara lewat survei singkat, sekitar dua menit.
            Setelah Anda menyetujui penggunaan data untuk survei ini, nama dan email dari survei sebelumnya akan diisikan jika tersedia.
          </DialogDescription>
        </DialogHeader>
        {blocked && (
          <p role="alert" className="text-body-sm text-danger">
            Tab baru diblokir. Izinkan pop-up untuk situs ini, lalu pilih Lanjut lagi.
          </p>
        )}
        <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
          <Button variant="ghost" weight="medium" className="px-4 text-body-sm" onClick={onClose}>
            Nanti saja
          </Button>
          <Button weight="medium" className="px-4 text-body-sm" onClick={openSurvey}>
            Lanjut
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}
