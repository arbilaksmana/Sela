export function screenRegion(region, size) {
  const { x, y, width, height } = region ?? {};
  if (![x, y, width, height].every(Number.isSafeInteger) || x < 0 || y < 0 || width < 1 || height < 1 ||
      x + width > size.width || y + height > size.height) {
    throw new Error('Area potongan harus berada di dalam gambar dan berukuran di atas 0.');
  }
  return { x, y, width, height };
}

export function screenContext(listSources) {
  const types = ['screen', 'window'];
  let preview;
  let revision = 0;
  function clear() { revision++; preview = undefined; }
  function readCrop(id, region) {
    if (preview?.id !== id) throw new Error('Ambil pratinjau layar untuk rapat aktif.');
    const image = preview.image.crop(screenRegion(region, preview.image.getSize()));
    if (image.isEmpty()) throw new Error('Area potongan kosong.');
    const bytes = image.toJPEG(88);
    if (!bytes.length || bytes.length > 2_000_000) throw new Error('Potongan gambar terlalu besar. Pilih area yang lebih kecil.');
    return bytes;
  }
  return {
    clear, readCrop,
    async sources() {
      clear();
      const sources = await listSources({ types, thumbnailSize: { width: 0, height: 0 } });
      return sources.slice(0, 50).map(({ id, name }) => ({ id, name }));
    },
    async preview(id, sourceId) {
      if (typeof sourceId !== 'string' || !/^(screen|window):[-\d]+:\d+$/.test(sourceId)) {
        throw new Error('Pilih layar atau jendela yang tersedia.');
      }
      clear();
      const request = revision;
      const sources = await listSources({ types: [sourceId.startsWith('screen:') ? 'screen' : 'window'],
        thumbnailSize: { width: 1_600, height: 1_200 } });
      if (request !== revision) throw new Error('Pengambilan pratinjau dibatalkan.');
      const source = sources.find(source => source.id === sourceId);
      if (!source || source.thumbnail.isEmpty()) throw new Error('Tidak dapat membaca gambar. Periksa izin sistem atau pilih jendela lain.');
      const image = source.thumbnail;
      preview = { id, image };
      return { ...image.getSize(), data: image.toDataURL() };
    },
    crop(id, region) {
      const bytes = readCrop(id, region);
      clear();
      return `data:image/jpeg;base64,${bytes.toString('base64')}`;
    },
  };
}
