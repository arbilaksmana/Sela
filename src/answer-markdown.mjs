import MarkdownIt from '../node_modules/markdown-it/dist/browser/markdown-it.esm.min.mjs';

const markdown = new MarkdownIt({ html: false, breaks: true, linkify: false, maxNesting: 12 });
// Model output can format text, but cannot navigate or load external media.
markdown.renderer.rules.link_open = markdown.renderer.rules.link_close = () => '';
markdown.renderer.rules.image = (tokens, i) => markdown.utils.escapeHtml(tokens[i].content);
for (const type of ['th_open', 'td_open']) {
  markdown.renderer.rules[type] = (tokens, i) => `<${tokens[i].tag}>`;
}

export function answerMarkup(text) {
  return markdown.render(text ?? '');
}

export function renderAnswer(element, text) {
  element.innerHTML = answerMarkup(text);
}
