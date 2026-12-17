const system = matchMedia('(prefers-color-scheme: dark)');

export function initTheme(control) {
  function apply() {
    const saved = localStorage.getItem('theme');
    const theme = ['light', 'dark'].includes(saved) ? saved : 'system';
    document.documentElement.dataset.theme = theme === 'system' ? (system.matches ? 'dark' : 'light') : theme;
    if (control) control.value = theme;
  }
  apply();
  system.addEventListener('change', apply);
  window.addEventListener('storage', event => { if (event.key === 'theme') apply(); });
  control?.addEventListener('change', () => { localStorage.setItem('theme', control.value); apply(); });
}
