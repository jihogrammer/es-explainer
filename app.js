(function () {
  const input = document.getElementById('explain-input');
  const errorMessage = document.getElementById('error-message');
  const inputStatus = document.getElementById('input-status');
  const hitTable = document.getElementById('hit-table');
  const overviewCaption = document.getElementById('overview-caption');
  const nodeTable = document.getElementById('node-table');
  const nodeCaption = document.getElementById('node-caption');
  const chart = document.getElementById('score-chart');
  const chartMode = document.getElementById('chart-mode');
  const chartCaption = document.getElementById('chart-caption');
  const chartEmpty = document.getElementById('chart-empty');
  const rootScore = document.getElementById('root-score');
  const nodeCount = document.getElementById('node-count');
  const maxDepth = document.getElementById('max-depth');
  const shareUrl = document.getElementById('share-url');
  const copyLink = document.getElementById('copy-link');
  const sampleSelect = document.getElementById('sample-select');

  let currentRows = [];
  let currentPayload = null;
  let selectedHitIndex = -1;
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

  function hasExplainShape(raw) {
    return isObject(raw) && (
      'value' in raw ||
      'score' in raw ||
      'description' in raw ||
      Array.isArray(raw.details) ||
      isObject(raw.explanation)
    );
  }

  function normalizeExplain(raw) {
    if (!hasExplainShape(raw)) {
      throw new Error('Expected an explain object with fields like value, score, description, details, or explanation.');
    }

    const result = normalizeNode(raw, [], 0, 0);
    return {
      score: result.node.score,
      description: result.node.description,
      tree: result.node,
      rows: result.rows,
      maxDepth: result.rows.reduce((largest, row) => Math.max(largest, row.depth), 0),
    };
  }

  function metricSummary(explanation) {
    if (!explanation) return null;
    const normalized = normalizeExplain(explanation);
    return {
      explanation,
      normalized,
      rootScore: normalized.score,
      nodeCount: normalized.rows.length,
      maxDepth: normalized.maxDepth,
      rootDescription: normalized.description || '',
    };
  }

  function normalizeHit(hit, index) {
    const source = isObject(hit) ? hit : {};
    let metrics = null;
    let error = '';

    if (source._explanation !== undefined) {
      try {
        metrics = metricSummary(source._explanation);
      } catch (err) {
        error = err.message;
      }
    }

    return {
      index,
      indexName: source._index === undefined ? '-' : String(source._index),
      id: source._id === undefined ? String(index + 1) : String(source._id),
      score: typeof source._score === 'number' ? source._score : null,
      hasExplanation: !!metrics,
      error,
      ...metrics,
    };
  }

  function normalizePayload(raw) {
    if (!isObject(raw)) {
      throw new Error('Expected a JSON object at the root.');
    }

    if (isObject(raw.hits) && Array.isArray(raw.hits.hits)) {
      const hits = raw.hits.hits.map(normalizeHit);
      const firstExplainedIndex = hits.findIndex((hit) => hit.hasExplanation);
      return {
        kind: 'search-response',
        hits,
        selectedIndex: firstExplainedIndex,
      };
    }

    if (hasExplainShape(raw)) {
      const normalized = normalizeExplain(raw);
      return {
        kind: 'bare-explain',
        hits: [
          {
            index: 0,
            indexName: '(bare explain)',
            id: 'root',
            score: null,
            hasExplanation: true,
            error: '',
            explanation: raw,
            normalized,
            rootScore: normalized.score,
            nodeCount: normalized.rows.length,
            maxDepth: normalized.maxDepth,
            rootDescription: normalized.description || '',
          },
        ],
        selectedIndex: 0,
      };
    }

    throw new Error('Expected a search response with hits.hits or a bare explain object.');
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
    rootScore.textContent = numberLabel(result.score);
    nodeCount.textContent = String(result.rows.length);
    maxDepth.textContent = String(result.maxDepth);
  }

  function clearSummary() {
    rootScore.textContent = '-';
    nodeCount.textContent = '0';
    maxDepth.textContent = '0';
  }

  function renderHitOverview(payload) {
    hitTable.innerHTML = '';

    if (!payload || !payload.hits.length) {
      overviewCaption.textContent = 'No hits were found in the response';
      hitTable.innerHTML = '<tr><td colspan="7" class="empty-cell">No hits were found in the response.</td></tr>';
      return;
    }

    overviewCaption.textContent = `${payload.hits.length} hit${payload.hits.length === 1 ? '' : 's'} parsed from the response`;
    const fragment = document.createDocumentFragment();

    payload.hits.forEach((hit) => {
      const tr = document.createElement('tr');
      tr.className = hit.index === selectedHitIndex ? 'is-selected' : '';
      tr.tabIndex = 0;
      tr.dataset.hitIndex = String(hit.index);
      tr.setAttribute('aria-selected', hit.index === selectedHitIndex ? 'true' : 'false');
      if (!hit.hasExplanation) tr.classList.add('is-muted');

      tr.innerHTML = `
        <td></td>
        <td></td>
        <td></td>
        <td></td>
        <td></td>
        <td></td>
        <td class="description"></td>
      `;
      tr.children[0].textContent = hit.indexName;
      tr.children[1].textContent = hit.id;
      tr.children[2].textContent = numberLabel(hit.score);
      tr.children[3].textContent = hit.hasExplanation ? numberLabel(hit.rootScore) : '-';
      tr.children[4].textContent = hit.hasExplanation ? String(hit.nodeCount) : '-';
      tr.children[5].textContent = hit.hasExplanation ? String(hit.maxDepth) : '-';
      tr.children[6].textContent = hit.hasExplanation
        ? hit.rootDescription || '(no description)'
        : hit.error || 'No _explanation on this hit';
      fragment.appendChild(tr);
    });

    hitTable.appendChild(fragment);
  }

  function renderTable(rows) {
    nodeTable.innerHTML = '';

    if (!rows.length) {
      nodeTable.innerHTML = '<tr><td colspan="5" class="empty-cell">Select a hit with _explanation to render node details.</td></tr>';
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

  function renderSelectedHit() {
    const hit = currentPayload && selectedHitIndex >= 0
      ? currentPayload.hits[selectedHitIndex]
      : null;

    if (!hit || !hit.hasExplanation) {
      currentRows = [];
      clearSummary();
      nodeCaption.textContent = hit ? 'Selected hit does not include _explanation' : 'Select an explained hit to inspect its tree';
      renderTable([]);
      renderChart([]);
      renderHitOverview(currentPayload);
      return;
    }

    currentRows = hit.normalized.rows;
    nodeCaption.textContent = `Preorder traversal for ${hit.indexName} / ${hit.id}`;
    renderSummary(hit.normalized);
    renderTable(currentRows);
    renderChart(currentRows);
    renderHitOverview(currentPayload);
  }

  function selectHit(index) {
    if (!currentPayload || !currentPayload.hits[index]) return;
    selectedHitIndex = index;
    renderSelectedHit();
  }

  function clearVisuals() {
    currentRows = [];
    currentPayload = null;
    selectedHitIndex = -1;
    overviewCaption.textContent = 'Parsed hits from the response';
    nodeCaption.textContent = 'Select an explained hit to inspect its tree';
    clearSummary();
    renderHitOverview(null);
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
      const payload = normalizePayload(raw);
      currentPayload = payload;
      selectedHitIndex = payload.selectedIndex;
      inputStatus.textContent = payload.kind === 'search-response' ? 'Parsed search response' : 'Parsed bare explain object';
      const explainedCount = payload.hits.filter((hit) => hit.hasExplanation).length;
      setMessage(`Rendered ${payload.hits.length} hit${payload.hits.length === 1 ? '' : 's'} with ${explainedCount} explanation${explainedCount === 1 ? '' : 's'}.`, 'ok');
      renderSelectedHit();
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

  function populateSamples() {
    const examples = Array.isArray(window.ES_EXPLAINER_EXAMPLES)
      ? window.ES_EXPLAINER_EXAMPLES
      : [];

    examples.forEach((example) => {
      const option = document.createElement('option');
      option.value = example.id;
      option.textContent = example.label;
      sampleSelect.appendChild(option);
    });

    if (!examples.length) {
      sampleSelect.disabled = true;
    }
  }

  input.addEventListener('input', scheduleParse);
  chartMode.addEventListener('change', () => {
    renderChart(currentRows);
    updateShareUrl();
  });
  window.addEventListener('resize', () => renderChart(currentRows));
  window.addEventListener('hashchange', restoreState);

  hitTable.addEventListener('click', (event) => {
    const row = event.target.closest('tr[data-hit-index]');
    if (row) selectHit(Number(row.dataset.hitIndex));
  });

  hitTable.addEventListener('keydown', (event) => {
    if (event.key !== 'Enter' && event.key !== ' ') return;
    const row = event.target.closest('tr[data-hit-index]');
    if (!row) return;
    event.preventDefault();
    selectHit(Number(row.dataset.hitIndex));
  });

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

  sampleSelect.addEventListener('change', () => {
    const examples = Array.isArray(window.ES_EXPLAINER_EXAMPLES)
      ? window.ES_EXPLAINER_EXAMPLES
      : [];
    const selected = examples.find((example) => example.id === sampleSelect.value);
    if (!selected) return;

    input.value = JSON.stringify(selected.payload, null, 2);
    input.dispatchEvent(new Event('input', { bubbles: true }));
    input.focus();
  });

  populateSamples();
  restoreState();
})();
