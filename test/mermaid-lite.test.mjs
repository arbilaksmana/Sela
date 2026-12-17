import assert from 'node:assert/strict';
import test from 'node:test';
import { renderMermaid } from '../src/mermaid-lite.mjs';
import { answerMarkup } from '../src/answer-markdown.mjs';

test('Mermaid flowchart renders nodes, edges, labels, and escapes HTML safely', () => {
  const svg = renderMermaid(`flowchart TD
    A[Mulai <script>] --> B{Keputusan?}
    B -->|Ya| C[Selesai]
    B -- Tidak --> D(ulang)`);
  assert.match(svg, /^<svg xmlns="http:\/\/www\.w3\.org\/2000\/svg"/);
  assert.match(svg, /aria-label="Diagram alur"/);
  assert.match(svg, /Mulai &lt;script&gt;/);
  assert.doesNotMatch(svg, /<script>/);
  assert.match(svg, /Keputusan\?/);
  assert.match(svg, /marker-end="url\(#mermaid-arrow-\d+\)"/);
  assert.match(svg, />Ya</);
  assert.match(svg, />Tidak</);
  assert.match(svg, /<polygon/);
});

test('Mermaid flowcharts support LR direction, semicolon statements, and unsupported syntax falls back', () => {
  const svg = renderMermaid('graph LR; A[Input] --> B[Output]');
  assert.match(svg, /<svg/);
  assert.match(svg, /Input/);
  assert.match(svg, /Output/);
  assert.equal(renderMermaid('sequenceDiagram\n A->>B: hello'), '');
  assert.equal(renderMermaid('flowchart TD\n A --> '), '');
  assert.equal(renderMermaid(''), '');
});

test('markdown answer renders mermaid fences as inline SVG and keeps ordinary code fences', () => {
  const html = answerMarkup('```mermaid\nflowchart TD\nA[Halo] --> B[Dunia]\n```');
  assert.match(html, /<figure class="mermaid-diagram"><svg/);
  assert.match(html, /Halo/);
  const unsupported = answerMarkup('```mermaid\nsequenceDiagram\nA->>B: hi\n```');
  assert.match(unsupported, /<pre><code/);
  const code = answerMarkup('```js\nconst x = 1;\n```');
  assert.match(code, /<pre><code class="language-js">/);
});
