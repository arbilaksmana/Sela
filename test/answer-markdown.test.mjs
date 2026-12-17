import assert from 'node:assert/strict';
import test from 'node:test';
import { answerMarkup } from '../src/answer-markdown.mjs';

test('assistant Markdown formats lists, emphasis, tables, and code without enabling HTML, links or media', () => {
  const html = answerMarkup([
    '## Rencana', '', '1. **Uji** API', '2. Gunakan `node`', '',
    '| Bagian | Status |', '| :-- | --: |', '| Rilis | Siap |', '',
    '```html', '<p>Kode saja</p>', '```', '',
    '<img src="https://example.test/remote.png">', '',
    '![Foto](https://example.test/remote.png) [Dokumen](https://example.test/remote) <https://example.test/remote>',
  ].join('\n'));
  assert.match(html, /<h2>Rencana<\/h2>/);
  assert.match(html, /<ol>[\s\S]*<strong>Uji<\/strong>[\s\S]*<code>node<\/code>[\s\S]*<\/ol>/);
  assert.match(html, /<table>[\s\S]*<td>Siap<\/td>/);
  assert.match(html, /<pre><code class="language-html">&lt;p&gt;Kode saja&lt;\/p&gt;/);
  assert.match(html, /&lt;img/);
  assert.match(html, /Foto Dokumen https:\/\/example\.test\/remote/);
  assert.doesNotMatch(html, /<(?:a|img|script|iframe)\b|\sstyle="/);
});
