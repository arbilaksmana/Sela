async function parse({ format, bytes }) {
  if (format === 'docx') {
    const { default: mammoth } = await import('mammoth');
    const result = await mammoth.extractRawText({ buffer: Buffer.from(bytes) }, { externalFileAccess: false });
    return result.value;
  }
  const { PDFParse } = await import('pdf-parse');
  const pdf = new PDFParse({ data: new Uint8Array(bytes), isEvalSupported: false, enableXfa: false, disableFontFace: true });
  try {
    const result = await pdf.getText({ first: 75, parseHyperlinks: false });
    if (result.total > 75) return null;
    return result.pages.map(page => page.text).join('\n\n');
  } finally {
    await pdf.destroy();
  }
}

process.once('message', async data => {
  let result;
  try {
    const text = await parse(data);
    if (text === null) result = { error: 'PDF melebihi 75 halaman. Pisahkan bagian yang ingin dirujuk.' };
    else if (!text.trim()) result = { error: 'Dokumen tidak memiliki teks yang dapat dibaca. Untuk PDF hasil pindai, lakukan OCR terlebih dahulu.' };
    else if (text.length > 50_000) result = { error: 'Teks dokumen melebihi 50.000 karakter. Pisahkan bagian yang ingin dirujuk.' };
    else result = { text };
  } catch {
    result = { error: 'Dokumen tidak dapat dibaca. Pastikan file tidak rusak atau terkunci.' };
  }
  if (process.connected) process.send(result, () => process.disconnect());
});
