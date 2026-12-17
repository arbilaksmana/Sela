import { join } from 'node:path';
import english from '@tesseract.js-data/eng';
import indonesian from '@tesseract.js-data/ind';
import tesseract from 'tesseract.js';

process.once('message', async ({ bytes, language }) => {
  let worker;
  const fail = () => { process.send?.({ error: true }); };
  try {
    const data = language === 'ind' ? indonesian : english;
    worker = await tesseract.createWorker(data.code, tesseract.OEM.LSTM_ONLY, {
      langPath: join(data.langPath, '..', '4.0.0_best_int'), cacheMethod: 'none', errorHandler: fail,
    });
    const { data: result } = await worker.recognize(bytes);
    process.send?.({ text: result.text.trim().slice(0, 16_000) });
  } catch { fail(); }
  finally { await worker?.terminate(); }
});
