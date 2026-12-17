import assert from 'node:assert/strict';
import test from 'node:test';
import { extractReference } from '../src/documents.mjs';

function pdf() {
  const stream = 'BT /F1 12 Tf 20 140 Td (Kesiapan rilis Selasa.) Tj ET';
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 200 200] /Resources << /Font << /F1 5 0 R >> >> /Contents 4 0 R >>',
    `<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`,
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
  ];
  let content = '%PDF-1.4\n';
  const table = ['0000000000 65535 f '];
  for (const [index, obj] of objects.entries()) {
    table.push(`${String(content.length).padStart(10, '0')} 00000 n `);
    content += `${index + 1} 0 obj\n${obj}\nendobj\n`;
  }
  const offset = content.length;
  content += `xref\n0 ${table.length}\n${table.join('\n')}\ntrailer\n<< /Size ${table.length} /Root 1 0 R >>\nstartxref\n${offset}\n%%EOF\n`;
  return new TextEncoder().encode(content).buffer;
}

const docx = 'UEsDBBQAAAAIABl3kF1LkPNfgwAAAK4AAAARAAAAd29yZC9kb2N1bWVudC54bWxFzjEOgzAMBdCrRBwAow4dIorUtbdISQoRcRzZRoHbV6FDl/eXr68/Vutp3jFkNQemLLY+ulW1WACZ14BOeiohH5g+xOhUeuIFKrEvTHMQiXnBBLdhuAO6mLtprPZN/mxZGtzQ6bn7qGajrOw2IyEFcdG8dnTaj9AaTb4sl78V+D+cvlBLAQIUABQAAAAIABl3kF1LkPNfgwAAAK4AAAARAAAAAAAAAAAAAACAAQAAAAB3b3JkL2RvY3VtZW50LnhtbFBLBQYAAAAAAQABAD8AAACyAAAAAAA=';

test('imports usable PDF and DOCX text in an isolated document worker', async () => {
  const [pdfText, wordText] = await Promise.all([
    extractReference('rilis.pdf', pdf()),
    extractReference('audit.docx', Uint8Array.from(Buffer.from(docx, 'base64')).buffer),
  ]);
  assert.match(pdfText, /Kesiapan rilis Selasa\./);
  assert.match(wordText, /Audit kontrak selesai Jumat\./);
});

test('rejects renamed, broken PDF input and invalid UTF-8', async () => {
  await assert.rejects(extractReference('rusak.pdf', new TextEncoder().encode('not a PDF').buffer), /Dokumen tidak dapat dibaca/);
  assert.throws(() => extractReference('rusak.txt', Uint8Array.of(255).buffer), /UTF-8/);
});
