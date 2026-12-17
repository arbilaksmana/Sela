let diagramCounter = 0;

function escapeXml(value) {
  return String(value).replace(/[&<>"']/g, character => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
  })[character]);
}

function cleanLabel(value) {
  return String(value ?? '').replace(/^"|"$/g, '').replace(/<br\s*\/?>/gi, ' ').replace(/\s+/g, ' ').trim().slice(0, 48);
}

function readNode(line, state) {
  const pattern = /([A-Za-z0-9_]+)(?:\["([^"]*)"\]|\[([^\]]*)\]|\{([^}]*)\}|\(([^)]*)\))?/y;
  pattern.lastIndex = state.position;
  const match = pattern.exec(line);
  if (!match) return null;
  state.position = pattern.lastIndex;
  const id = match[1];
  let shape = 'rect';
  let label = id;
  if (match[2] !== undefined || match[3] !== undefined) { shape = 'rect'; label = match[2] ?? match[3]; }
  else if (match[4] !== undefined) { shape = 'diamond'; label = match[4]; }
  else if (match[5] !== undefined) { shape = 'round'; label = match[5]; }
  label = cleanLabel(label) || id;
  if (!state.nodes.has(id)) state.nodes.set(id, { id, label, shape, order: state.nodes.size });
  else if (label !== id || shape !== 'rect') {
    const existing = state.nodes.get(id);
    existing.label = label;
    existing.shape = shape;
  }
  return id;
}

function readConnector(line, state) {
  const rest = line.slice(state.position);
  const patterns = [
    /^\s*--\s*(?![->])([^|\n]+?)\s*-->\s*/,
    /^\s*(?:-->|---|==>|-\.->)\s*\|([^|]*)\|\s*/,
    /^\s*(?:-->|---|==>|-\.->|--)\s*/,
  ];
  for (const pattern of patterns) {
    const match = pattern.exec(rest);
    if (!match) continue;
    state.position += match[0].length;
    return { label: cleanLabel(match[1] ?? '') };
  }
  return null;
}

function parseDiagram(source) {
  const lines = String(source ?? '').split(/\r?\n/);
  let direction = '';
  const state = { nodes: new Map(), edges: [], position: 0 };
  for (const raw of lines) {
    let line = raw.replace(/%%.*$/, '').trim();
    if (!line) continue;
    if (!direction) {
      const header = /^(?:flowchart|graph)\s+(TD|TB|LR|RL|BT)\b/i.exec(line);
      if (!header) return null;
      direction = header[1].toUpperCase();
      line = line.slice(header[0].length).replace(/^;/, '').trim();
      if (!line) continue;
    }
    if (/^(?:subgraph|end|classDef|class|style|linkStyle|click)\b/i.test(line)) continue;
    if (line.startsWith('%%')) continue;
    state.position = 0;
    let previous = null;
    for (const statement of line.split(';')) {
      const text = statement.trim();
      if (!text) continue;
      state.position = 0;
      let node = readNode(text, state);
      if (!node) return null;
      if (previous) state.edges.push({ from: previous, to: node, label: '' });
      while (state.position < text.length && /\s/.test(text[state.position])) state.position++;
      while (state.position < text.length) {
        const connector = readConnector(text, state);
        if (!connector) return null;
        while (state.position < text.length && /\s/.test(text[state.position])) state.position++;
        const next = readNode(text, state);
        if (!next) return null;
        state.edges.push({ from: node, to: next, label: connector.label });
        node = next;
        while (state.position < text.length && /\s/.test(text[state.position])) state.position++;
      }
      previous = node;
      if (state.nodes.size > 40 || state.edges.length > 80) return null;
    }
  }
  if (!direction || !state.nodes.size) return null;
  return { direction, nodes: [...state.nodes.values()], edges: state.edges };
}

function computeLayers(nodes, edges) {
  const incoming = new Map(nodes.map(node => [node.id, 0]));
  const outgoing = new Map(nodes.map(node => [node.id, []]));
  for (const edge of edges) {
    if (!incoming.has(edge.to) || !outgoing.has(edge.from)) continue;
    incoming.set(edge.to, incoming.get(edge.to) + 1);
    outgoing.get(edge.from).push(edge.to);
  }
  const layer = new Map(nodes.map(node => [node.id, 0]));
  const queue = nodes.filter(node => incoming.get(node.id) === 0).map(node => node.id);
  const visited = new Set();
  while (queue.length) {
    const id = queue.shift();
    visited.add(id);
    for (const next of outgoing.get(id) ?? []) {
      layer.set(next, Math.max(layer.get(next), layer.get(id) + 1));
      incoming.set(next, incoming.get(next) - 1);
      if (incoming.get(next) === 0) queue.push(next);
    }
  }
  for (const node of nodes) if (!visited.has(node.id)) layer.set(node.id, 0);
  return layer;
}

function nodeGeometry(node) {
  const lines = Math.max(1, Math.ceil(node.label.length / 22));
  const width = node.shape === 'diamond' ? Math.min(230, Math.max(120, node.label.length * 7 + 44)) : Math.min(220, Math.max(96, node.label.length * 7 + 28));
  const height = node.shape === 'diamond' ? 64 + (lines - 1) * 12 : 42 + (lines - 1) * 14;
  return { width, height };
}

export function renderMermaid(source) {
  const diagram = parseDiagram(source);
  if (!diagram) return '';
  const { nodes, edges, direction } = diagram;
  const horizontal = direction === 'LR' || direction === 'RL';
  const layer = computeLayers(nodes, edges);
  const layers = [];
  for (const node of nodes) {
    const index = layer.get(node.id) ?? 0;
    (layers[index] ??= []).push(node);
  }
  const compactLayers = layers.filter(Boolean);
  const geometry = new Map(nodes.map(node => [node.id, nodeGeometry(node)]));
  const gapMain = 62;
  const gapCross = 30;
  const padding = 20;
  const positions = new Map();
  let canvasWidth = 0;
  let canvasHeight = 0;
  if (!horizontal) {
    let y = padding;
    let widest = 0;
    for (const row of compactLayers) {
      const total = row.reduce((sum, node, index) => sum + geometry.get(node.id).width + (index ? gapCross : 0), 0);
      widest = Math.max(widest, total);
      const rowHeight = Math.max(...row.map(node => geometry.get(node.id).height));
      let x = 0;
      for (const node of row) {
        const size = geometry.get(node.id);
        positions.set(node.id, { ...size, layerX: x, layerY: y });
        x += size.width + gapCross;
      }
      y += rowHeight + gapMain;
    }
    canvasWidth = widest + padding * 2;
    canvasHeight = y - gapMain + padding;
    for (const row of compactLayers) {
      const total = row.reduce((sum, node, index) => sum + geometry.get(node.id).width + (index ? gapCross : 0), 0);
      let x = padding + (widest - total) / 2;
      for (const node of row) {
        const position = positions.get(node.id);
        positions.set(node.id, { ...position, x, y: position.layerY, cx: x + position.width / 2, cy: position.layerY + position.height / 2 });
        x += position.width + gapCross;
      }
    }
  } else {
    let x = padding;
    let tallest = 0;
    for (const column of compactLayers) {
      const columnWidth = Math.max(...column.map(node => geometry.get(node.id).width));
      const total = column.reduce((sum, node, index) => sum + geometry.get(node.id).height + (index ? gapCross : 0), 0);
      tallest = Math.max(tallest, total);
      let y = 0;
      for (const node of column) {
        const size = geometry.get(node.id);
        positions.set(node.id, { ...size, layerX: x, layerY: y });
        y += size.height + gapCross;
      }
      x += columnWidth + gapMain;
    }
    canvasWidth = x - gapMain + padding;
    canvasHeight = tallest + padding * 2;
    for (const column of compactLayers) {
      const total = column.reduce((sum, node, index) => sum + geometry.get(node.id).height + (index ? gapCross : 0), 0);
      const columnWidth = Math.max(...column.map(node => geometry.get(node.id).width));
      let y = padding + (tallest - total) / 2;
      for (const node of column) {
        const position = positions.get(node.id);
        const xPos = position.layerX + (columnWidth - position.width) / 2;
        positions.set(node.id, { ...position, x: xPos, y, cx: xPos + position.width / 2, cy: y + position.height / 2 });
        y += position.height + gapCross;
      }
    }
  }
  const markerId = `mermaid-arrow-${++diagramCounter}`;
  const parts = [];
  const width = Math.ceil(Math.max(canvasWidth, 120));
  const height = Math.ceil(Math.max(canvasHeight, 80));
  parts.push(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${height}" width="${width}" height="${height}" role="img" aria-label="Diagram alur" class="mermaid-svg">`);
  parts.push(`<defs><marker id="${markerId}" markerWidth="9" markerHeight="9" refX="8" refY="4.5" orient="auto" markerUnits="strokeWidth"><path d="M0,0 L9,4.5 L0,9 Z" fill="currentColor" fill-opacity="0.6"/></marker></defs>`);
  for (const edge of edges) {
    const from = positions.get(edge.from);
    const to = positions.get(edge.to);
    if (!from || !to) continue;
    let x1; let y1; let x2; let y2; let path;
    if (!horizontal) {
      x1 = from.cx; y1 = from.y + from.height; x2 = to.cx; y2 = to.y;
      const mid = y1 + (y2 - y1) / 2;
      path = `M ${x1} ${y1} C ${x1} ${mid}, ${x2} ${mid}, ${x2} ${y2}`;
    } else {
      x1 = from.x + from.width; y1 = from.cy; x2 = to.x; y2 = to.cy;
      const mid = x1 + (x2 - x1) / 2;
      path = `M ${x1} ${y1} C ${mid} ${y1}, ${mid} ${y2}, ${x2} ${y2}`;
    }
    parts.push(`<path class="mermaid-edge" d="${path}" fill="none" stroke="currentColor" stroke-opacity="0.55" stroke-width="1.6" marker-end="url(#${markerId})"/>`);
    if (edge.label) {
      const lx = (x1 + x2) / 2;
      const ly = (y1 + y2) / 2 - 6;
      parts.push(`<text class="mermaid-edge-label" x="${lx}" y="${ly}" text-anchor="middle" font-size="11" fill="currentColor" fill-opacity="0.75">${escapeXml(edge.label)}</text>`);
    }
  }
  for (const node of nodes) {
    const position = positions.get(node.id);
    if (!position) continue;
    if (node.shape === 'diamond') {
      const points = [
        [position.cx, position.y], [position.x + position.width, position.cy],
        [position.cx, position.y + position.height], [position.x, position.cy],
      ].map(point => point.join(',')).join(' ');
      parts.push(`<polygon class="mermaid-node" points="${points}" fill="var(--pill, #eef1f4)" stroke="var(--line, #9aa4b2)" stroke-width="1.2"/>`);
    } else {
      const radius = node.shape === 'round' ? Math.min(position.height / 2, 21) : 8;
      parts.push(`<rect class="mermaid-node" x="${position.x}" y="${position.y}" width="${position.width}" height="${position.height}" rx="${radius}" fill="var(--pill, #eef1f4)" stroke="var(--line, #9aa4b2)" stroke-width="1.2"/>`);
    }
    const label = node.label.length > 44 ? `${node.label.slice(0, 43)}…` : node.label;
    parts.push(`<text x="${position.cx}" y="${position.cy + 1}" text-anchor="middle" dominant-baseline="central" font-size="12" font-family="system-ui, sans-serif" fill="currentColor">${escapeXml(label)}</text>`);
  }
  parts.push('</svg>');
  return parts.join('');
}
