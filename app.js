(function () {
  const input = document.getElementById('explain-input');
  const errorMessage = document.getElementById('error-message');
  const inputStatus = document.getElementById('input-status');
  const nodeTable = document.getElementById('node-table');
  const chart = document.getElementById('score-chart');
  const chartMode = document.getElementById('chart-mode');
  const chartCaption = document.getElementById('chart-caption');
  const chartEmpty = document.getElementById('chart-empty');
  const rootScore = document.getElementById('root-score');
  const nodeCount = document.getElementById('node-count');
  const maxDepth = document.getElementById('max-depth');
  const shareUrl = document.getElementById('share-url');
  const copyLink = document.getElementById('copy-link');
  const loadSample = document.getElementById('load-sample');

  const sampleExplain = {
    value: 1.7842555,
    description: 'sum of:',
    details: [
      {
        value: 1.2039728,
        description: 'weight(title:search in 12) [PerFieldSimilarity], result of:',
        details: [
          { value: 2.1, description: 'idf, computed as log(1 + (N - n + 0.5) / (n + 0.5))' },
          { value: 0.57332, description: 'tf, computed as freq / (freq + k1 * (1 - b + b * dl / avgdl))' },
        ],
      },
      {
        value: 0.5802827,
        description: 'weight(body:explain in 12) [PerFieldSimilarity], result of:',
        details: [
          { value: 0.94, description: 'boost' },
          { value: 0.617322, description: 'fieldNorm(doc=12)' },
        ],
      },
    ],
  };

  let currentRows = [];
  let debounceId = 0;

  function isObject(value) {
    return value !== null && typeof value === 'object' && !Array.isArray(value);
  }

  function childrenFor(node) {
    const children = [];

    if (Array.isArray(node.details)) {
      node.details.forEach((child, index) => children.push({ key: String(index), raw: child }));
    }

    if (isObject(node.explanation)) {
      Object.keys(node.explanation)
        .sort()
        .forEach((key) => children.push({ key, raw: node.explanation[key] }));
    }

    return children;
  }

  function normalizeNode(raw, pathParts, depth, rank) {
    const source = isObject(raw) ? raw : {};
    const childSources = childrenFor(source);
    const score = typeof source.score === 'number'
      ? source.score
      : typeof source.value === 'number'
        ? source.value
        : 0;

    const node = {
      path: pathParts.join('.'),
      depth,
      rank,
      score,
      description: source.description === undefined ? null : String(source.description),
      childCount: childSources.length,
      children: [],
    };

    const rows = [node];
    childSources.forEach(({ key, raw: childRaw }, index) => {
      const childResult = normalizeNode(childRaw, pathParts.concat(key), depth + 1, index);
      node.children.push(childResult.node);
      rows.push(...childResult.rows);
    });

    return { node, rows };
  }

  function validatePayload(raw) {
    if (!isObject(raw)) {
      throw new Error('Malformed explain payload: expected a JSON object at the root.');
    }

    const hasExplainShape =
      'value' in raw ||
      'score' in raw ||
      'description' in raw ||
      Array.isArray(raw.details) ||
      isObject(raw.explanation);

    if (!hasExplainShape) {
      throw new Error('Malformed explain payload: expected fields like value, score, description, details, or explanation.');
    }
  }

  function normalizeExplain(raw) {
    validatePayload(raw);
    const result = normalizeNode(raw, [], 0, 0);
    return {
      score: result.node.score,
      tree: result.node,
      rows: result.rows,
    };
  }

  function numberLabel(value) {
    if (!Number.isFinite(value)) return '-';
    return Math.abs(value) >= 1000 ? value.toLocaleString() : String(Math.round(value * 1000000) / 1000000);
  }

  function setMessage(text, type) {
    errorMessage.textContent = text;
    errorMessage.className = 'message';
    if (type) errorMessage.classList.add(`is-${type}`);
  }

  function renderSummary(result) {
    const depth = result.rows.reduce((largest, row) => Math.max(largest, row.depth), 0);
    rootScore.textContent = numberLabel(result.score);
    nodeCount.textContent = String(result.rows.length);
    maxDepth.textContent = String(depth);
  }

  function clearSummary() {
    rootScore.textContent = '-';
    nodeCount.textContent = '0';
    maxDepth.textContent = '0';
  }

  function renderTable(rows) {
    nodeTable.innerHTML = '';

    if (!rows.length) {
      nodeTable.innerHTML = '<tr><td colspan="5" class="empty-cell">Valid explain data will render here.</td></tr>';
      return;
    }

    const fragment = document.createDocumentFragment();
    rows.forEach((row) => {
      const tr = document.createElement('tr');
      tr.innerHTML = `
        <td class="path"></td>
        <td></td>
        <td></td>
        <td class="description"></td>
        <td></td>
      `;
      tr.children[0].textContent = row.path || 'root';
      tr.children[1].textContent = String(row.depth);
      tr.children[2].textContent = numberLabel(row.score);
      tr.children[3].textContent = row.description || '(no description)';
      tr.children[4].textContent = String(row.childCount);
      fragment.appendChild(tr);
    });
    nodeTable.appendChild(fragment);
  }

  function metricFor(row) {
    if (chartMode.value === 'depth') return row.depth;
    if (chartMode.value === 'children') return row.childCount;
    return row.score;
  }

  function updateChartCaption() {
    const labels = {
      score: 'Node scores by traversal order',
      depth: 'Node depth by traversal order',
      children: 'Child counts by traversal order',
    };
    chartCaption.textContent = labels[chartMode.value] || labels.score;
  }

  function resizeCanvas() {
    const ratio = window.devicePixelRatio || 1;
    const rect = chart.getBoundingClientRect();
    chart.width = Math.max(1, Math.floor(rect.width * ratio));
    chart.height = Math.max(1, Math.floor(rect.height * ratio));
    const ctx = chart.getContext('2d');
    ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
    return { width: rect.width, height: rect.height, ctx };
  }

  function renderChart(rows) {
    updateChartCaption();
    const { width, height, ctx } = resizeCanvas();
    ctx.clearRect(0, 0, width, height);

    if (!rows.length) {
      chartEmpty.classList.remove('is-hidden');
      return;
    }

    chartEmpty.classList.add('is-hidden');

    const padding = { top: 22, right: 18, bottom: 48, left: 54 };
    const plotWidth = Math.max(1, width - padding.left - padding.right);
    const plotHeight = Math.max(1, height - padding.top - padding.bottom);
    const values = rows.map(metricFor);
    const minValue = Math.min(0, ...values);
    const maxValue = Math.max(1, ...values);
    const range = maxValue - minValue || 1;
    const barGap = rows.length > 30 ? 2 : 5;
    const barWidth = Math.max(3, (plotWidth - barGap * (rows.length - 1)) / rows.length);

    ctx.strokeStyle = '#d9e1ea';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(padding.left, padding.top);
    ctx.lineTo(padding.left, padding.top + plotHeight);
    ctx.lineTo(padding.left + plotWidth, padding.top + plotHeight);
    ctx.stroke();

    ctx.fillStyle = '#5d6978';
    ctx.font = '12px system-ui, sans-serif';
    ctx.fillText(numberLabel(maxValue), 8, padding.top + 8);
    ctx.fillText(numberLabel(minValue), 8, padding.top + plotHeight);

    rows.forEach((row, index) => {
      const value = values[index];
      const normalized = (value - minValue) / range;
      const barHeight = Math.max(2, normalized * plotHeight);
      const x = padding.left + index * (barWidth + barGap);
      const y = padding.top + plotHeight - barHeight;
      const hue = 174 - Math.min(row.depth, 8) * 10;
      ctx.fillStyle = `hsl(${hue} 72% 34%)`;
      ctx.fillRect(x, y, barWidth, barHeight);

      if (rows.length <= 18) {
        ctx.save();
        ctx.translate(x + barWidth / 2, padding.top + plotHeight + 18);
        ctx.rotate(-0.6);
        ctx.fillStyle = '#344255';
        ctx.textAlign = 'right';
        ctx.fillText(row.path || 'root', 0, 0);
        ctx.restore();
      }
    });
  }

  function clearVisuals() {
    currentRows = [];
    clearSummary();
    renderTable([]);
    renderChart([]);
  }

  function toBase64Url(text) {
    const bytes = new TextEncoder().encode(text);
    let binary = '';
    bytes.forEach((byte) => {
      binary += String.fromCharCode(byte);
    });

    return btoa(binary)
      .replace(/\+/g, '-')
      .replace(/\//g, '_')
      .replace(/=+$/g, '');
  }

  function fromBase64Url(encoded) {
    const base64 = encoded.replace(/-/g, '+').replace(/_/g, '/');
    const padded = base64 + '='.repeat((4 - (base64.length % 4)) % 4);
    const binary = atob(padded);
    const bytes = Uint8Array.from(binary, (char) => char.charCodeAt(0));
    return new TextDecoder().decode(bytes);
  }

  function encodeState() {
    const state = {
      text: input.value,
      mode: chartMode.value,
    };
    return toBase64Url(JSON.stringify(state));
  }

  function decodeState(hash) {
    if (!hash.startsWith('#state=')) return null;
    return JSON.parse(fromBase64Url(hash.slice(7)));
  }

  function updateShareUrl() {
    const url = new URL(window.location.href);
    if (input.value.trim()) {
      url.hash = `state=${encodeState()}`;
    } else {
      url.hash = '';
    }
    shareUrl.value = url.href;
    history.replaceState(null, '', url.href);
  }

  function parseAndRender() {
    const text = input.value.trim();
    updateShareUrl();

    if (!text) {
      inputStatus.textContent = 'Waiting for input';
      setMessage('', '');
      clearVisuals();
      return;
    }

    try {
      const raw = JSON.parse(text);
      const result = normalizeExplain(raw);
      currentRows = result.rows;
      inputStatus.textContent = 'Parsed explain response';
      setMessage(`Rendered ${result.rows.length} scoring node${result.rows.length === 1 ? '' : 's'}.`, 'ok');
      renderSummary(result);
      renderTable(result.rows);
      renderChart(result.rows);
    } catch (error) {
      inputStatus.textContent = 'Input needs attention';
      const prefix = error instanceof SyntaxError ? 'Invalid JSON' : 'Malformed payload';
      setMessage(`${prefix}: ${error.message}`, 'error');
      clearVisuals();
    }
  }

  function scheduleParse() {
    window.clearTimeout(debounceId);
    debounceId = window.setTimeout(parseAndRender, 150);
  }

  function restoreState() {
    try {
      const state = decodeState(window.location.hash);
      if (!state) {
        updateShareUrl();
        return;
      }

      input.value = typeof state.text === 'string' ? state.text : '';
      if (['score', 'depth', 'children'].includes(state.mode)) {
        chartMode.value = state.mode;
      }
      parseAndRender();
    } catch (error) {
      inputStatus.textContent = 'Share link could not be restored';
      setMessage('Malformed share link: the encoded state could not be read.', 'error');
      updateShareUrl();
    }
  }

  input.addEventListener('input', scheduleParse);
  chartMode.addEventListener('change', () => {
    renderChart(currentRows);
    updateShareUrl();
  });
  window.addEventListener('resize', () => renderChart(currentRows));
  window.addEventListener('hashchange', restoreState);

  copyLink.addEventListener('click', async () => {
    updateShareUrl();
    shareUrl.select();
    try {
      await navigator.clipboard.writeText(shareUrl.value);
      copyLink.textContent = 'Copied';
      window.setTimeout(() => {
        copyLink.textContent = 'Copy Share Link';
      }, 1200);
    } catch (error) {
      document.execCommand('copy');
    }
  });

  loadSample.addEventListener('click', () => {
    input.value = JSON.stringify(sampleExplain, null, 2);
    parseAndRender();
    input.focus();
  });

  restoreState();
})();
