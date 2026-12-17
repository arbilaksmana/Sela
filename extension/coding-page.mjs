export const codingOrigins = [
  'https://leetcode.com/*', 'https://www.leetcode.com/*',
  'https://hackerrank.com/*', 'https://www.hackerrank.com/*',
];

export function codingPage(value) {
  let url;
  try { url = new URL(value); } catch { return null; }
  if (url.protocol !== 'https:' || url.port || url.username || url.password) return null;
  const host = url.hostname.replace(/^www\./, '');
  const slug = host === 'leetcode.com' ? /^\/problems\/([a-z0-9-]+)\/?$/i.exec(url.pathname)
    ?? /^\/problems\/([a-z0-9-]+)\/description\/?$/i.exec(url.pathname)
    : host === 'hackerrank.com' ? /^(?:\/contests\/[a-z0-9_-]+)?\/challenges\/([a-z0-9_-]+)(?:\/problem)?\/?$/i.exec(url.pathname) : null;
  return slug ? {
    host, slug: slug[1], origin: url.origin, path: url.pathname.replace(/\/$/, ''),
    permission: `${url.origin}/*`,
  } : null;
}

export const runFields = ['status', 'error', 'input', 'output', 'expected'];

const selectors = {
  'leetcode.com': {
    description: '[data-track-load="description_content"], [data-testid="question-content"], [data-testid="problem-description"]',
    results: '[data-testid="testcase-result"], [data-testid="test-result"], [data-testid="result-panel"], [data-track-load="result_content"]',
  },
  'hackerrank.com': {
    description: '.challenge_problem_statement, .problem-statement, [data-testid="problem-statement"]',
    results: '.testcase-results, .testcase-result, .testcase-tab, [data-testid="test-results"], [data-automation="testcase-result"], .compiler-message',
  },
};

export const codingSelectors = host => selectors[host];

// Injected into the top frame's isolated world. The browser never reads editors or page state.
export function readCodingPage(page, config) {
  if (location.origin !== page.origin || location.pathname.replace(/\/$/, '') !== page.path) return null;
  const excluded = 'input, button, textarea, form, [contenteditable], .monaco-editor, .ace_editor, .CodeMirror, [hidden], [aria-hidden="true"]';
  function visible(element) {
    return element && !element.closest(excluded) && element.getClientRects().length &&
      getComputedStyle(element).visibility === 'visible';
  }
  function text(element, limit) {
    if (!visible(element)) return '';
    if (!element.querySelector(excluded)) return element.innerText.trim().slice(0, limit);
    const lines = [];
    let size = 0;
    const blocks = 'h1,h2,h3,h4,p,li,pre,td,dt,dd';
    for (const part of element.querySelectorAll(`${blocks},div,span`)) {
      if (!visible(part) || part.querySelector(excluded)) continue;
      if (part.matches('div,span') && part.childElementCount) continue;
      const ancestor = part.parentElement.closest(blocks);
      if (ancestor && element.contains(ancestor) && !ancestor.querySelector(excluded)) continue;
      const line = part.innerText.trim().slice(0, limit - size);
      if (!line) continue;
      lines.push(line);
      size += line.length + 1;
      if (size >= limit) break;
    }
    return lines.join('\n').slice(0, limit);
  }
  function first(root, query, limit) {
    for (const element of root.querySelectorAll(query)) {
      const value = text(element, limit);
      if (value) return value;
    }
    return '';
  }

  const description = first(document, config.description, 11_000);
  const run = {};
  const fields = {
    status: '[data-testid="result-status"], [data-e2e-locator="console-result"], .testcase-status, .result-status',
    error: '[data-testid="compile-error"], [data-testid="runtime-error"], .compiler-message, .error-message',
    input: '[data-testid="test-input"], [data-testid="case-input"], .testcase-input',
    output: '[data-testid="actual-output"], [data-testid="test-output"], .testcase-output, .your-output',
    expected: '[data-testid="expected-output"], .expected-output',
  };
  const headings = [
    ['status', /^(?:Status|Result)(?:\s*[:：]|$)/i],
    ['error', /^(?:Compile(?:r|ation)? Error|Runtime Error|Compiler Message|Error)(?:\s*[:：]|$)/i],
    ['input', /^(?:Input(?: \(stdin\))?)(?:\s*[:：]|$)/i],
    ['output', /^(?:Your Output(?: \(stdout\))?|Actual Output|Output(?: \(stdout\))?)(?:\s*[:：]|$)/i],
    ['expected', /^Expected(?: Output)?(?:\s*[:：]|$)/i],
  ];
  const regions = new Set(document.querySelectorAll(config.results));
  if (page.host === 'leetcode.com') {
    for (const label of document.querySelectorAll('#qd-content [data-layout-path]')) {
      if ([...label.querySelectorAll('[role="tab"], button')].some(tab => tab.textContent.trim() === 'Test Result' &&
          (tab.getAttribute('aria-selected') === 'true' || tab.getAttribute('data-state') === 'active'))) regions.add(label);
    }
  }
  for (const region of regions) {
    if (!visible(region)) continue;
    for (const [key, query] of Object.entries(fields)) {
      const value = (region.matches(query) ? text(region, 1_000) : first(region, query, 1_000));
      if (value && !run[key]) run[key] = value;
    }
    let key;
    const extracted = {};
    for (const line of text(region, 7_000).split(/\r?\n/).map(value => value.trim()).filter(Boolean)) {
      const match = headings.find(([, pattern]) => pattern.test(line));
      if (match) {
        key = match[0];
        if (key === 'error' && /^(?:Compile Error|Compilation Error|Runtime Error)$/i.test(line)) run.status ||= line;
        const value = line.replace(match[1], '').trim();
        if (value && !extracted[key]) extracted[key] = value.slice(0, 1_000);
      } else if (/^(?:Accepted|Wrong Answer|Time Limit Exceeded|Memory Limit Exceeded|Compilation error|Runtime error|Failed|Success)$/i.test(line)) {
        run.status ||= line;
        key = /error$/i.test(line) ? 'error' : undefined;
      } else if (key && (extracted[key]?.length ?? 0) < 1_000) {
        extracted[key] = [extracted[key], line].filter(Boolean).join('\n').slice(0, 1_000);
      }
    }
    for (const [name, value] of Object.entries(extracted)) run[name] ||= value;
    if (run.error || run.output || run.expected) break;
  }
  if (!description && !Object.keys(run).length) return null;
  return { title: document.title.slice(0, 300), url: page.origin + page.path,
    text: description, run };
}
