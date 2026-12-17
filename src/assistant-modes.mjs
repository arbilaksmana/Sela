export const builtInModes = new Map([
  ['general', ['Umum', 'Bantu memahami percakapan dan menentukan tindak lanjut.']],
  ['technical', ['Latihan teknis', 'Untuk latihan teknis, jelaskan asumsi, pendekatan, dan trade-off; jangan mengklaim pengalaman yang tidak disebut.']],
  ['job', ['Persiapan kerja', 'Untuk latihan pencarian kerja, dasarkan pengalaman dan kemampuan pada bukti. Jangan mengarang kredensial.']],
  ['sales', ['Penjualan', 'Pisahkan kebutuhan pelanggan, keberatan, keputusan, dan langkah penjualan berikutnya.']],
  ['recruiting', ['Rekrutmen', 'Identifikasi bukti yang relevan dengan peran. Pisahkan pengamatan dari penilaian; abaikan karakteristik pribadi yang tidak berkaitan dengan pekerjaan.']],
  ['team', ['Rapat tim', 'Prioritaskan keputusan tim, penanggung jawab, tenggat, dan hal yang belum disepakati.']],
  ['lecture', ['Kuliah', 'Jelaskan konsep dan istilah yang muncul. Tandai bagian yang perlu dipelajari lagi.']],
  ['seminar', ['Seminar', 'Jawab hanya dari catatan dan bahan referensi, dengan kutipan. Jika tidak ada dukungan, katakan demikian.']],
  ['support', ['Dukungan pelanggan', 'Pisahkan keluhan, diagnosis yang didukung bukti, dan langkah penanganan yang perlu dikonfirmasi.']],
  ['diagram', ['Diagram', 'Untuk menjelaskan alur, arsitektur, atau urutan, sajikan diagram Mermaid dalam blok kode berpagar mermaid, lalu tambahkan ringkasan singkat. Jangan mengarang komponen yang tidak ada dalam bukti.']],
  ['code', ['Kode', 'Berikan jawaban teknis dengan contoh kode dalam blok berpagar sesuai bahasanya, sebutkan asumsi dan trade-off, dan jangan mengarang API atau perilaku yang tidak didukung bukti.']],
]);

export const builtinOptions = Array.from(builtInModes, ([id, [name]]) => ({ id, name }));
