/**
 * Panggil `flush` saat halaman mungkin tidak kembali. Di HP, tab yang ditutup dari daftar aplikasi sering
 * hanya mengirim `visibilitychange`, jadi `pagehide` saja tidak cukup.
 */
export function onPageExit(flush: () => void, view: Window = window, page: Document = document): () => void {
  const whenHidden = () => { if (page.visibilityState === 'hidden') flush(); };
  view.addEventListener('pagehide', flush);
  page.addEventListener('visibilitychange', whenHidden);
  return () => {
    view.removeEventListener('pagehide', flush);
    page.removeEventListener('visibilitychange', whenHidden);
  };
}
