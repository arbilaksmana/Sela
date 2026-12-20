# Sela

Asisten rapat pribadi untuk Windows: transkripsi langsung dari mikrofon dan audio sistem, catatan dan ringkasan pascarapat, serta jawaban AI di panel yang bisa disembunyikan dari berbagi layar. Semua data rapat tersimpan lokal (SQLite di `%APPDATA%\sela-meetings`). AI memakai kunci Anda sendiri (BYOK): endpoint kompatibel OpenAI untuk jawaban dan embedding, Groq/Deepgram/endpoint kustom untuk transkripsi, atau Whisper lokal.

> Proyek ini dibuat berdasarkan Natively, yang dikembangkan oleh Natively AI Private Limited.
> Sela memakai nama, aset, dan implementasinya sendiri; paritas fungsional didokumentasikan di [PARITY.md](PARITY.md).

## Menjalankan

Prasyarat: Node.js 24 atau lebih baru.

```powershell
npm ci
npm start
```

Isi kunci AI sekali di aplikasi: **Pengaturan > Model jawaban** (URL dasar, ID model, API key, lalu **Muat daftar model** dan **Tes koneksi**) dan **Pengaturan > Audio** (Groq/Deepgram/kustom). Kunci dienkripsi oleh penyimpanan aman OS.

## Memeriksa dan membangun

| Perintah | Fungsi |
| --- | --- |
| `npm test` | Unit test |
| `npm run test:windows` | Uji asap Electron penuh |
| `npm run dist` | Installer NSIS x64 (`dist/`) |
| `npm run dist:dir` | Paket portable `dist/win-unpacked` |
| `npm run test:packaged` | Uji aplikasi hasil build |

## Lisensi dan atribusi

Natively dilisensikan di bawah Natively Personal Use Source License v1.0 (source-available, penggunaan pribadi/edukasi/riset/non-komersial). Sela dikembangkan untuk penggunaan pribadi dan tidak untuk distribusi komersial. Rincian dan batasan ada di [PARITY.md](PARITY.md).