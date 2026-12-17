import { builtinOptions } from './assistant-modes.mjs';
const lengths = [['short', 'Singkat'], ['smart', 'Otomatis'], ['long', 'Terperinci']];

export function initAnswerOptions(mode, length, api) {
  function init(select, options, fallback) {
    const key = `answer-${select.id}`;
    const set = next => {
      options = next;
      select.replaceChildren(...options.map(([value, label]) => new Option(label, value)));
      sync();
    };
    function sync() {
      const saved = localStorage.getItem(key);
      select.value = options.some(([value]) => value === saved) ? saved : fallback;
    }
    set(options);
    select.addEventListener('change', () => localStorage.setItem(key, select.value));
    window.addEventListener('storage', event => { if (event.key === key) sync(); });
    return set;
  }
  const setModes = init(mode, builtinOptions.map(({ id, name }) => [id, name]), 'general');
  init(length, lengths, 'smart');
  const refresh = () => { void api.modeOptions().then(options => setModes(options.map(({ id, name }) => [id, name]))).catch(() => {}); };
  api.onModeOptions(refresh);
  refresh();
}
