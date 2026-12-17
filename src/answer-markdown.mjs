import MarkdownIt from '../node_modules/markdown-it/dist/browser/markdown-it.esm.min.mjs';
import { renderMermaid } from './mermaid-lite.mjs';

const markdown = new MarkdownIt({ html: false, breaks: true, linkify: false, maxNesting: 12 });
// Model output can format text, but cannot navigate or load external media.
markdown.renderer.rules.link_open = markdown.renderer.rules.link_close = () => '';
markdown.renderer.rules.image = (tokens, i) => markdown.utils.escapeHtml(tokens[i].content);
const defaultFence = markdown.renderer.rules.fence;
markdown.renderer.rules.fence = (tokens, index, options, env, renderer) => {
  const token = tokens[index];
  const language = token.info.trim().split(/\s+/)[0].toLowerCase();
  if (language === 'mermaid') {
    const svg = renderMermaid(token.content);
    if (svg) return `<figure class="mermaid-diagram">${svg}</figure>\n`;
  }
  return defaultFence(tokens, index, options, env, renderer);
};
for (const type of ['th_open', 'td_open']) {
  markdown.renderer.rules[type] = (tokens, i) => `<${tokens[i].tag}>`;
}

export function answerMarkup(text) {
  return markdown.render(text ?? '');
}

export function renderAnswer(element, text) {
  element.innerHTML = answerMarkup(text);
}
