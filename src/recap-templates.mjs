export const defaultRecapTemplate = 'general';
const groups = [
  ['Populer', [
    ['one-on-one', 'Satu lawan satu', 'Percakapan empat mata dengan rekan tim.', 'Topik utama; Perkembangan dan keberhasilan; Hambatan; Umpan balik kedua pihak; Target berikutnya'],
    ['discovery', 'Penjajakan pelanggan', 'Panggilan pertama dengan calon pelanggan. Catat kebutuhan dari sisi calon pelanggan.', 'Latar belakang; Kebutuhan dan kendala; Pertanyaan atau keraguan; Anggaran dan jadwal; Langkah berikutnya'],
    ['hiring', 'Wawancara kandidat', 'Wawancara kandidat. Bedakan jawaban kandidat dari penilaian pewawancara.', 'Latar belakang; Keterampilan dan pengalaman; Motivasi dan kecocokan; Ketersediaan dan ekspektasi gaji; Penilaian pewawancara; Langkah berikutnya'],
    ['standup', 'Stand-up', 'Koordinasi singkat. Jika nama diketahui, kelompokkan kemajuan, rencana, dan hambatan per orang.', 'Pengumuman; Pembaruan per orang; Topik untuk dibahas terpisah; Tindak lanjut'],
    ['weekly', 'Rapat tim mingguan', 'Evaluasi kemajuan tim dari minggu lalu dan rencana minggu depan.', 'Pengumuman; Kemajuan; Capaian utama; Kendala dan penyesuaian; Tindak lanjut dan penanggung jawab'],
  ]],
  ['Komersial', [
    ['account', 'Pengelolaan akun', 'Percakapan dengan pelanggan utama tentang nilai dan rencana.', 'Pemakaian dan kepuasan; Kebutuhan baru; Rencana mendatang; Langkah yang disepakati'],
    ['customer', 'Pelanggan aktif', 'Evaluasi manfaat produk bagi pelanggan yang sudah menggunakannya.', 'Kepuasan; Penggunaan dan hasil; Kendala dan kebutuhan dukungan; Peluang dan tindak lanjut'],
    ['pipeline', 'Tinjauan penjualan', 'Tinjauan internal peluang penjualan yang masih berjalan.', 'Kondisi pipeline; Peluang utama dan kemajuan; Hambatan dan risiko; Langkah berikutnya'],
  ]],
  ['Produk', [
    ['onboarding', 'Orientasi pelanggan', 'Sesi awal untuk membantu pelanggan mulai memakai produk.', 'Informasi penting tentang pelanggan; Pertanyaan dan kekhawatiran; Jadwal dan langkah berikutnya'],
    ['demo', 'Demo produk', 'Demo yang merekam tanggapan dan pertanyaan calon pengguna.', 'Tanggapan mereka; Pertanyaan dan kekhawatiran; Umpan balik dan saran; Langkah berikutnya'],
    ['requirements', 'Penggalian kebutuhan', 'Pembahasan dengan pemangku kepentingan tentang masalah yang perlu diselesaikan.', 'Konteks; Alternatif yang dibahas; Keputusan'],
    ['troubleshooting', 'Pemecahan masalah', 'Sesi dukungan untuk menelusuri masalah dan mencoba solusi.', 'Masalah pelanggan; Solusi yang dicoba dan hasilnya; Langkah berikutnya'],
    ['user-interview', 'Wawancara pengguna', 'Riset tentang pengalaman dan kebutuhan pengguna.', 'Latar belakang; Pemakaian produk saat ini; Hal yang disukai dan kendala; Dampak produk; Tindak lanjut'],
  ]],
  ['Kepemimpinan', [
    ['advisory', 'Konsultasi penasihat', 'Percakapan untuk mendapat masukan tentang arah usaha.', 'Situasi saat ini; Masukan penasihat; Langkah berikutnya'],
    ['board', 'Rapat dewan', 'Rapat dewan perusahaan. Bedakan masukan, arahan, dan keputusan resmi.', 'Arahan strategis; Masukan operasional; Kondisi keuangan; Risiko dan peluang; Keputusan dewan'],
    ['investor-current', 'Pembaruan investor', 'Pembaruan dengan investor yang sudah terlibat.', 'Perkembangan; Rekomendasi investor; Informasi pasar; Bantuan yang ditawarkan; Langkah berikutnya'],
    ['investor-prospective', 'Calon investor', 'Percakapan pertama untuk menjajaki investasi.', 'Perkenalan; Profil dana investasi; Pertanyaan dan jawaban presentasi; Langkah berikutnya'],
    ['networking', 'Perluasan jejaring', 'Pertemuan awal untuk mengenal kontak baru.', 'Latar belakang kontak; Topik pembicaraan; Peluang kolaborasi'],
  ]],
  ['Rekrutmen', [
    ['advanced-hiring', 'Wawancara lanjutan', 'Wawancara mendalam tentang pengalaman kandidat. Jangan menyimpulkan karakter tanpa bukti.', 'Proyek dan pencapaian; Nilai kerja; Penilaian pewawancara; Langkah berikutnya'],
  ]],
  ['Tim', [
    ['all-hands', 'Rapat seluruh perusahaan', 'Pemutakhiran organisasi dan dampaknya bagi peran peserta.', 'Kondisi bisnis; Arah strategis; Pembaruan tim; Dampak pada peran saya'],
    ['brainstorm', 'Curah gagasan', 'Kembangkan opsi tanpa menyamakan ide dengan keputusan.', 'Masalah; Tema diskusi; Gagasan konkret; Arah untuk ditelusuri'],
    ['kickoff', 'Pembukaan proyek', 'Pertemuan awal untuk menyepakati ruang lingkup dan tanggung jawab.', 'Konteks; Hasil yang harus diserahkan; Jadwal; Penanggung jawab; Langkah berikutnya'],
    ['project-sync', 'Sinkronisasi proyek', 'Pertemuan berkala untuk menyelaraskan kemajuan proyek.', 'Status proyek; Hambatan saat ini; Tugas dan target terdekat; Koordinasi dan tindak lanjut'],
    ['sprint', 'Perencanaan sprint', 'Tim meninjau sprint lalu dan merencanakan sprint berikutnya.', 'Tinjauan sprint sebelumnya; Prioritas backlog; Sasaran sprint; Pembagian tugas dan kapasitas'],
  ]],
  ['Modal Ventura', [
    ['vc-investor', 'VC: Pembaruan sesama investor', 'Catat perkembangan investor dan perusahaan yang dibicarakan.', 'Kabar pribadi; Perusahaan yang mereka sebut; Perusahaan yang saya sebut; Topik lain; Perkenalan yang dijanjikan'],
    ['vc-portfolio', 'VC: Pembaruan perusahaan portofolio', 'Tinjauan rutin pertumbuhan dan kebutuhan perusahaan portofolio.', 'Pertumbuhan; Tantangan; Pengeluaran kas bersih; Tindak lanjut'],
    ['vc-lp', 'VC: Calon mitra dana', 'Percakapan dengan calon limited partner.', 'Strategi dan besaran investasi; Kriteria; Jadwal; Dana lain yang diikuti; Latar belakang relevan'],
    ['vc-board', 'VC: Rapat dewan portofolio', 'Rapat dewan perusahaan portofolio dari sudut pandang investor.', 'Kemajuan; Rencana; Tantangan; Dukungan yang diminta; Langkah berikutnya'],
    ['vc-pitch', 'VC: Presentasi startup', 'Sesi penilaian presentasi pendiri startup.', 'Tim; Masalah; Produk; Strategi pasar; Traksi; Pendanaan; Langkah yang disepakati'],
  ]],
];

export const recapTemplateGroups = groups.map(([group, templates]) => ({
  group, templates: templates.map(([id, title, context, sections]) => ({ id, title, context, sections: sections.split('; ') })),
}));
const byId = new Map(recapTemplateGroups.flatMap(({ templates }) => templates.map(template => [template.id, template])));

export function getRecapTemplate(id) { return byId.get(id); }

export function cleanCustomTemplate(input) {
  const text = (value, label, max) => {
    if (typeof value !== 'string' || value.length > max || !value.trim()) {
      throw new Error(`${label} tidak valid. Maksimum ${max} karakter.`);
    }
    return value.trim();
  };
  if (!input || typeof input !== 'object') throw new Error('Templat tidak valid.');
  const title = text(input.title, 'Nama templat', 60);
  const context = text(input.context, 'Deskripsi rapat', 300);
  if (!Array.isArray(input.sections) || input.sections.length < 1 || input.sections.length > 10) {
    throw new Error('Bagian templat harus berisi 1 sampai 10 bagian.');
  }
  const sections = input.sections.map(section => text(section, 'Nama bagian', 80));
  if (new Set(sections.map(section => section.toLowerCase())).size !== sections.length) {
    throw new Error('Nama bagian templat tidak boleh sama.');
  }
  return { title, context, sections };
}
