export function guideItems({ llm, speech, speechProvider, profile, profileEnabled, meetings }) {
  const speechLabel = speechProvider ? String(speechProvider) : '';
  return [
    {
      id: 'model',
      title: 'Model jawaban',
      done: Boolean(llm),
      detail: llm ? 'Provider dan model siap dipakai untuk menjawab.' : 'Pilih provider dan model di Pengaturan > Model.',
      action: 'Atur model',
      target: { section: 'llm' },
    },
    {
      id: 'speech',
      title: 'Transkripsi',
      done: Boolean(speech),
      detail: speech
        ? `Penyedia transkripsi siap${speechLabel ? ` (${speechLabel})` : ''}.`
        : 'Atur Groq, Deepgram, atau Whisper lokal di Pengaturan > Audio.',
      action: 'Atur audio',
      target: { section: 'speech' },
    },
    {
      id: 'profile',
      title: 'Profile Intelligence',
      done: Boolean(profile?.sources?.length),
      detail: profile?.sources?.length
        ? `${profile.sources.length} sumber tersimpan${profileEnabled ? ' dan konteks profil aktif.' : '; aktifkan konteks profil saat menjawab bila perlu.'}`
        : 'Tambahkan CV, deskripsi pekerjaan, atau proyek GitHub bila ingin jawaban dipersonalisasi.',
      action: 'Buka profil',
      target: { profile: true },
    },
    {
      id: 'meeting',
      title: 'Rapat pertama',
      done: Number(meetings) > 0,
      detail: Number(meetings) > 0
        ? `${meetings} rapat selesai tersimpan di riwayat.`
        : 'Mulai rapat atau mulai catatan untuk mencoba transkripsi dan jawaban.',
      action: 'Mulai rapat',
      target: { start: true },
    },
  ];
}
