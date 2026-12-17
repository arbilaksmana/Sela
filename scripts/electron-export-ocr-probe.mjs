import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { app, BrowserWindow } from 'electron';
import { meetingPdf, renderMeetingExport } from '../src/meeting-export.mjs';
import { screenOcr } from '../src/screen-ocr.mjs';

app.on('window-all-closed', () => {});
app.whenReady().then(async () => {
  const html = renderMeetingExport({
    title: 'PDF fixture', started_at: 'start', ended_at: 'end', notes: 'Keputusan hari Jumat.',
    transcript: '', answers: [],
  }, 'pdf');
  const pdf = await meetingPdf(BrowserWindow, html);
  assert.equal(pdf.subarray(0, 5).toString(), '%PDF-');
  assert.ok(pdf.length > 2_000);
  console.log('Windows: the isolated export renderer generated a PDF.');
  const fixture = process.argv.find(value => value.startsWith('--ocr-input=')).slice('--ocr-input='.length);
  const ocr = screenOcr();
  const image = await readFile(fixture);
  assert.throws(() => ocr.recognize(image, 'https://example.test/invalid'), /bahasa/);
  const pending = ocr.recognize(image, 'ind');
  assert.throws(() => ocr.recognize(image, 'ind'), /Tunggu/);
  ocr.cancel();
  await assert.rejects(pending, /dibatalkan/);
  assert.match(await ocr.recognize(image, 'ind'), /RAPAT HARI JUMAT/i);
  assert.match(await ocr.recognize(image, 'eng'), /RAPAT HARI JUMAT/i);
  console.log('Windows: offline JPEG OCR recognized the fixture with both bundled language packs.');
  app.exit(0);
}).catch(error => {
  console.error(error);
  app.exit(1);
});
