(function () {
  const input = document.getElementById('explain-input');
  const errorMessage = document.getElementById('error-message');
  const inputStatus = document.getElementById('input-status');
  const hitTable = document.getElementById('hit-table');
  const overviewCaption = document.getElementById('overview-caption');
  const overviewMore = document.getElementById('overview-more');
  const overviewMoreText = document.getElementById('overview-more-text');
  const overviewShowMore = document.getElementById('overview-show-more');
  const overviewShowAll = document.getElementById('overview-show-all');
  const overviewNote = document.getElementById('overview-note');
  const nodeTable = document.getElementById('node-table');
  const nodeCaption = document.getElementById('node-caption');
  const nodeEquation = document.getElementById('node-equation');
  const chart = document.getElementById('score-chart');
  const chartMode = document.getElementById('chart-mode');
  const chartCaption = document.getElementById('chart-caption');
  const chartEmpty = document.getElementById('chart-empty');
  const icicleBreadcrumb = document.getElementById('icicle-breadcrumb');
  const icicleScroll = document.getElementById('icicle-scroll');
  const icicleChart = document.getElementById('icicle-chart');
  const icicleLegend = document.getElementById('icicle-legend');
  const rootScore = document.getElementById('root-score');
  const nodeCount = document.getElementById('node-count');
  const maxDepth = document.getElementById('max-depth');
  const shareUrl = document.getElementById('share-url');
  const shareStatus = document.getElementById('share-status');
  const copyLink = document.getElementById('copy-link');
  const copyJson = document.getElementById('copy-json');
  const downloadJson = document.getElementById('download-json');
  const includeSource = document.getElementById('include-source');
  const sampleSelect = document.getElementById('sample-select');
  const sampleDescription = document.getElementById('sample-description');
  const insight = document.getElementById('insight');
  const insightBody = document.getElementById('insight-body');
  const compareA = document.getElementById('compare-a');
  const compareB = document.getElementById('compare-b');
  const compareTable = document.getElementById('compare-table');
  const compareCaption = document.getElementById('compare-caption');
  const simulatorPanel = document.getElementById('simulator-panel');
  const simulatorFields = document.getElementById('simulator-fields');
  const simulatorReset = document.getElementById('simulator-reset');
  const simulatorApprox = document.getElementById('simulator-approx');
  const heatmapPanel = document.getElementById('heatmap-panel');
  const heatmapCaption = document.getElementById('heatmap-caption');
  const heatmapHead = document.getElementById('heatmap-head');
  const heatmapBody = document.getElementById('heatmap-body');
  const heatmapLegendText = document.getElementById('heatmap-legend-text');
  const sourceCaption = document.getElementById('source-caption');
  const sourceHead = document.getElementById('source-head');
  const sourceBody = document.getElementById('source-body');
  const sourceNote = document.getElementById('source-note');
  const sourceFilterInput = document.getElementById('source-filter');
  const sourceColumnsToggle = document.getElementById('source-columns-toggle');
  const sourceColumnsPanel = document.getElementById('source-columns');
  const sourceDistributionPanel = document.getElementById('source-distribution');
  const sourceViewReset = document.getElementById('source-view-reset');
  const sourceViewStatus = document.getElementById('source-view-status');
  const sourceMore = document.getElementById('source-more');
  const sourceMoreText = document.getElementById('source-more-text');
  const sourceShowMore = document.getElementById('source-show-more');
  const sourceShowAll = document.getElementById('source-show-all');
  const sourceDetailCaption = document.getElementById('source-detail-caption');
  const sourceDetailBody = document.getElementById('source-detail-body');
  const metaStrip = document.getElementById('meta-strip');
  const aggregationPanel = document.getElementById('aggregation-panel');
  const aggregationCaption = document.getElementById('aggregation-caption');
  const aggregationTablesEl = document.getElementById('aggregation-tables');
  const sourcePanel = document.getElementById('source-panel');

  // Browsers accept far longer URLs, but messengers, mail clients and QR codes
  // do not. Past this length the link is refused and JSON handoff is offered.
  const MAX_SHARE_URL = 8000;
  // Past this the link still works, but some messengers and mail clients
  // truncate it; the status line warns instead of refusing.
  const LONG_SHARE_URL = 6000;

  const normalizer = window.EsExplain || {};
  const normalizeExplainPayload = normalizer.normalizeExplainPayload;
  const buildShareText = normalizer.buildShareText;
  const parseExplainInput = normalizer.parseExplainInput;
  const summarizeExplain = normalizer.summarizeExplain;
  const compareHits = normalizer.compareHits;
  const collectBoostFields = normalizer.collectBoostFields;
  const simulateBoost = normalizer.simulateBoost;
  const buildClauseHeatmap = normalizer.buildClauseHeatmap;
  const buildIcicleLayout = normalizer.buildIcicleLayout;
  const buildSourceTable = normalizer.buildSourceTable;
  const sortSourceRows = normalizer.sortSourceRows;
  const filterSourceRows = normalizer.filterSourceRows;
  const limitRows = normalizer.limitRows || normalizer.limitSourceRows;
  const limitSourceRows = limitRows;
  const ROW_PAGE_SIZE = normalizer.ROW_PAGE_SIZE || normalizer.SOURCE_ROW_PAGE_SIZE || 100;
  const SOURCE_ROW_PAGE_SIZE = ROW_PAGE_SIZE;
  const flattenSource = normalizer.flattenSource;
  const buildColumnDistribution = normalizer.buildColumnDistribution;

  let currentRows = [];
  let currentPayload = null;
  let selectedHitIndex = -1;
  let compareAIndex = -1;
  let compareBIndex = -1;
  let boostFields = [];
  let boostValues = {};
  let simulation = null;
  let icicleRootPath = '';
  let icicleSelectedPath = null;
  let icicleTableScrollPending = false;
  let sourceExpandedCells = new Set();
  // Source Table view state (hidden columns, sort, filter) is deliberately
  // not written into share links: it is ephemeral reading state, and every
  // field path added to the fragment spends the 8,000-character link budget
  // that the response itself needs. A shared link opens on the default view.
  let sourceHiddenColumns = new Set();
  let sourceSort = null; // { path, direction: 'asc' | 'desc' }
  let sourceFilter = '';
  // Render cap only: filter/sort run over every hit, but at most this many
  // rows reach the DOM until the reader asks for more. Reset whenever the
  // row set or its order changes (new input, filter, sort, view reset);
  // selection, column toggles, and cell expansion keep the current window.
  let sourceRowLimit = SOURCE_ROW_PAGE_SIZE;
  // Hit Overview has its own render window, independent of the Source
  // Table's: the two tables order rows differently (source filter/sort vs
  // simulator rank), so expanding one must not silently expand the other.
  // Reset rules differ for the same reason — the overview has no filter or
  // sort, so its window resets only on new input (and clear); selection
  // changes and simulator re-ranking keep the current window, matching how
  // the Source Table treats selection and slider moves.
  let overviewRowLimit = ROW_PAGE_SIZE;
  // Column distribution inspector: which _source column is open, plus the
  // filtered/ordered rows and order basis from the latest Source Table
  // render. Statistics run over every filtered row in table order — the
  // 100-row render cap windows the DOM, never the distribution — and the
  // panel recomputes on filter/sort/simulator changes so "top 10" always
  // means the top 10 rows as currently ordered. Like the rest of the
  // Source Table view state, it stays out of share links.
  let inspectedSourceColumn = null;
  let sourceOrderedRows = [];
  let sourceOrderBasis = 'response order';
  let sourceTableCache = null;
  let expandedAggTables = new Set();
  let debounceId = 0;
  let suppressShareWrite = false;

  function samples() {
    return Array.isArray(window.ES_EXPLAINER_EXAMPLES) ? window.ES_EXPLAINER_EXAMPLES : [];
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

  // The most common first paste is a response that was run without explain:
  // it parses, the hits render, and nothing else can happen. That state gets
  // a warning with the fix in it — and a button that copies the fragment to
  // add to the request body — instead of a green success line over an
  // empty page.
  function setNoExplainGuidance(hitCount) {
    errorMessage.className = 'message is-warn';
    errorMessage.textContent = '';

    const text = document.createElement('span');
    text.textContent = `No explanations in this response (${hitCount} hit${hitCount === 1 ? '' : 's'} shown below as returned). `
      + 'It was probably run without explain: add "explain": true to the request body, run it again, and paste the new response.';
    errorMessage.appendChild(text);

    const copy = document.createElement('button');
    copy.type = 'button';
    copy.className = 'secondary message__copy';
    copy.textContent = 'Copy "explain": true';
    copy.addEventListener('click', async () => {
      try {
        await navigator.clipboard.writeText('"explain": true');
      } catch (err) {
        const helper = document.createElement('textarea');
        helper.value = '"explain": true';
        document.body.appendChild(helper);
        helper.select();
        document.execCommand('copy');
        helper.remove();
      }
      copy.textContent = 'Copied';
      window.setTimeout(() => { copy.textContent = 'Copy "explain": true'; }, 1600);
    });
    errorMessage.appendChild(copy);
  }

  /**
   * A parse error is written the way a compiler writes it: the position, the
   * line that failed, and a caret under the column, so a bad paste can be fixed
   * without counting characters.
   */
  function parseErrorText(error) {
    const lines = [error.message];
    if (typeof error.source === 'string' && error.source) {
      const gutter = String(error.line || 1);
      lines.push(`  ${gutter} | ${error.source}`);
      lines.push(`  ${' '.repeat(gutter.length)} | ${' '.repeat(Math.max(0, (error.caret || 1) - 1))}^`);
    }
    if (error.hint) lines.push(error.hint);
    return lines.join('\n');
  }

  function parseNoteText(notes) {
    if (!notes) return '';
    const parts = [];
    if (notes.comments) parts.push(`${notes.comments} comment${notes.comments === 1 ? '' : 's'}`);
    if (notes.requestLines) parts.push(`${notes.requestLines} request line${notes.requestLines === 1 ? '' : 's'}`);
    if (notes.trailingCommas) {
      parts.push(`${notes.trailingCommas} trailing comma${notes.trailingCommas === 1 ? '' : 's'}`);
    }
    return parts.length ? `cleaned ${parts.join(', ')}` : '';
  }

  function readInput(text) {
    const parsed = parseExplainInput(text);
    return { raw: parsed.raw, notes: parsed.notes };
  }


  // ---------------------------------------------------------------------------
  // Boost simulator.
  //
  // Sliders hold absolute boost values; the lib works in multipliers
  // (new / current), so a field whose hits disagree about the current boost
  // still scales every clause by the same ratio.
  // ---------------------------------------------------------------------------

  function boostLabel(value) {
    if (!Number.isFinite(value)) return '-';
    return String(Math.round(value * 100) / 100);
  }

  function boostMultipliers() {
    const multipliers = {};
    boostFields.forEach((entry) => {
      const selected = boostValues[entry.field];
      multipliers[entry.field] = entry.currentBoost !== 0 && Number.isFinite(selected)
        ? selected / entry.currentBoost
        : 1;
    });
    return multipliers;
  }

  function simulationActive() {
    return boostFields.some(
      (entry) => Math.abs((boostValues[entry.field] ?? entry.currentBoost) - entry.currentBoost) > 1e-9
    );
  }

  function simulationFor(hitIndex) {
    if (!simulation) return null;
    return simulation.find((row) => row.index === hitIndex) || null;
  }

  function refreshSimulation() {
    simulation = currentPayload && typeof simulateBoost === 'function'
      ? simulateBoost(currentPayload, boostMultipliers())
      : null;
    simulatorReset.disabled = !simulationActive();
    simulatorApprox.hidden = !(simulation && simulation.some((row) => row.approximate));
  }

  function buildSimulatorControls() {
    simulatorFields.innerHTML = '';
    simulatorPanel.hidden = !boostFields.length;
    if (!boostFields.length) return;

    boostFields.forEach((entry) => {
      const row = document.createElement('div');
      row.className = 'simulator-field';

      const label = document.createElement('div');
      label.className = 'simulator-field__label';
      const name = document.createElement('span');
      name.className = 'simulator-field__name';
      name.textContent = entry.field;
      const meta = document.createElement('span');
      meta.className = 'simulator-field__meta';
      meta.textContent = entry.varied
        ? `boosts vary (${entry.boostValues.map(boostLabel).join(', ')}); slider baseline \u00d7${boostLabel(entry.currentBoost)} \u00b7 in ${entry.hitCount} hit${entry.hitCount === 1 ? '' : 's'}`
        : `now \u00d7${boostLabel(entry.currentBoost)} \u00b7 in ${entry.hitCount} hit${entry.hitCount === 1 ? '' : 's'}`;
      label.appendChild(name);
      label.appendChild(meta);

      const max = Math.max(10, Math.ceil(entry.currentBoost));
      const range = document.createElement('input');
      range.type = 'range';
      range.min = '0';
      range.max = String(max);
      range.step = '0.1';
      range.value = String(boostValues[entry.field]);
      range.dataset.field = entry.field;
      range.setAttribute('aria-label', `${entry.field} boost`);

      const number = document.createElement('input');
      number.type = 'number';
      number.min = '0';
      number.max = String(max);
      number.step = '0.1';
      number.value = boostLabel(boostValues[entry.field]);
      number.dataset.field = entry.field;
      number.setAttribute('aria-label', `${entry.field} boost value`);

      const syncFrom = (source, other) => {
        const value = Number(source.value);
        if (!Number.isFinite(value)) return;
        const clamped = Math.min(max, Math.max(0, value));
        boostValues[entry.field] = clamped;
        other.value = source === range ? boostLabel(clamped) : String(clamped);
        refreshSimulation();
        renderSelectedHit();
      };
      range.addEventListener('input', () => syncFrom(range, number));
      number.addEventListener('input', () => syncFrom(number, range));

      row.appendChild(label);
      row.appendChild(range);
      row.appendChild(number);
      simulatorFields.appendChild(row);
    });
  }

  function setupSimulator(payload) {
    boostFields = payload && typeof collectBoostFields === 'function'
      ? collectBoostFields(payload)
      : [];
    boostValues = {};
    boostFields.forEach((entry) => {
      boostValues[entry.field] = entry.currentBoost;
    });
    buildSimulatorControls();
    refreshSimulation();
  }

  /**
   * Rows for the node table and chart with simulated scores applied. The
   * original score rides along so the table can show both, and shares are
   * recomputed against the simulated parent score.
   */
  function displayRows(hit) {
    const result = simulationFor(hit.index);
    if (!result || !simulationActive()) return hit.normalized.rows;
    return hit.normalized.rows.map((row) => {
      const simulated = result.nodeScores[row.path];
      const parentPath = row.path.includes('.')
        ? row.path.slice(0, row.path.lastIndexOf('.'))
        : row.path === '' ? null : '';
      const parentSimulated = parentPath === null ? null : result.nodeScores[parentPath];
      const score = Number.isFinite(simulated) ? simulated : row.score;
      const share = parentSimulated
        ? score / parentSimulated
        : row.path === '' ? 1 : null;
      return {
        ...row,
        score,
        originalScore: row.score,
        parentScore: parentSimulated === null || parentSimulated === undefined
          ? row.parentScore
          : parentSimulated,
        share,
        sharePercent: share === null ? null : Math.round(share * 1000) / 10,
      };
    });
  }

  function renderSummary(normalized, hit) {
    const result = hit ? simulationFor(hit.index) : null;
    rootScore.textContent = result && simulationActive()
      ? `${compareNumber(result.simulatedScore)} (was ${compareNumber(result.originalScore)})`
      : numberLabel(normalized.score);
    nodeCount.textContent = String(normalized.rows.length);
    maxDepth.textContent = String(normalized.maxDepth);
  }

  function clearSummary() {
    rootScore.textContent = '-';
    nodeCount.textContent = '0';
    maxDepth.textContent = '0';
  }

  /**
   * The badge is the one-line answer to "what made this hit score?": the clause
   * that carried it, how many filters contributed nothing, and the multipliers.
   */
  function renderInsight(hit) {
    insightBody.textContent = '';

    if (!hit || !hit.hasExplanation || typeof summarizeExplain !== 'function') {
      insight.hidden = true;
      insight.removeAttribute('title');
      return;
    }

    const summary = summarizeExplain(hit.normalized);
    if (!summary || !summary.parts.length) {
      insight.hidden = true;
      return;
    }

    // "no filters" and "no multipliers" are nothing to report: the badge keeps
    // only what actually shaped the score, so it stays one line.
    const quiet = new Set(['no 0-score filters', 'no multipliers']);
    const shown = summary.parts.filter((part, index) => index === 0 || !quiet.has(part));

    // A single-document _explain response answers "did it match?" before
    // "why this score?", so the matched state leads the badge. When it did
    // not match, the root description ("No matching clause", ...) is the
    // explanation the reader came for and is spelled out next to it.
    if (typeof hit.matched === 'boolean') {
      const badge = document.createElement('span');
      badge.className = `matched-badge ${hit.matched ? 'is-matched' : 'is-unmatched'}`;
      badge.textContent = hit.matched ? 'Matched' : 'Not matched';
      insightBody.appendChild(badge);
      const separator = document.createElement('span');
      separator.className = 'insight__sep';
      separator.textContent = ' \u00b7 ';
      insightBody.appendChild(separator);
      if (!hit.matched && hit.rootDescription) {
        shown.unshift(hit.rootDescription);
      }
    }

    shown.forEach((part, index) => {
      if (index > 0) {
        const separator = document.createElement('span');
        separator.className = 'insight__sep';
        separator.textContent = ' \u00b7 ';
        insightBody.appendChild(separator);
      }
      const span = document.createElement('span');
      span.className = index === 0 ? 'insight__main' : 'insight__meta';
      span.textContent = part;
      insightBody.appendChild(span);
    });

    insight.hidden = false;
    insight.title = typeof hit.matched === 'boolean'
      ? `${hit.matched ? 'Matched' : 'Not matched'} \u00b7 ${summary.text}`
      : summary.text;
  }

  function renderHitOverview(payload) {
    hitTable.innerHTML = '';

    if (!payload || !payload.hits.length) {
      overviewCaption.textContent = 'No hits were found in the response';
      overviewMore.hidden = true;
      overviewNote.hidden = true;
      overviewNote.textContent = '';
      hitTable.innerHTML = '<tr><td colspan="9" class="empty-cell">No hits were found in the response.</td></tr>';
      return;
    }

    const active = simulationActive();
    const failedCount = Array.isArray(payload.failedResponses) ? payload.failedResponses.length : 0;
    const origin = payload.kind === 'msearch-response'
      ? ` from ${payload.responseCount} _msearch response${payload.responseCount === 1 ? '' : 's'}`
        + (failedCount ? ` (${failedCount} failed and skipped)` : '')
      : '';
    overviewCaption.textContent = active
      ? `${payload.hits.length} hit${payload.hits.length === 1 ? '' : 's'}${origin} in simulated order; ranks move against the original scores`
      : `${payload.hits.length} hit${payload.hits.length === 1 ? '' : 's'} parsed${origin || ' from the response'}`;

    const ordered = active && simulation
      ? payload.hits.slice().sort((a, b) => {
        const left = simulationFor(a.index);
        const right = simulationFor(b.index);
        return (left ? left.simulatedRank : 0) - (right ? right.simulatedRank : 0);
      })
      : payload.hits;

    // Render cap only, same as the Source Table: simulated ranking runs
    // over every hit, but at most overviewRowLimit rows reach the DOM.
    const windowed = typeof limitRows === 'function'
      ? limitRows(ordered, overviewRowLimit)
      : { rows: ordered, shown: ordered.length, total: ordered.length, hidden: 0, hasMore: false };
    if (windowed.hasMore) {
      overviewCaption.textContent += ` \u00b7 showing ${windowed.shown} of ${windowed.total} rows`;
    }
    overviewMore.hidden = !windowed.hasMore;
    if (windowed.hasMore) {
      overviewMoreText.textContent = `${windowed.hidden} more row${windowed.hidden === 1 ? '' : 's'} not rendered yet.`;
      overviewShowMore.textContent = `Show ${Math.min(ROW_PAGE_SIZE, windowed.hidden)} more rows`;
      overviewShowAll.textContent = `Show all ${windowed.total} rows`;
    }
    // Selection is shared with the Source Table/detail/explain panels and
    // is never moved by the render cap: if the selected hit sits past the
    // window, say so instead of silently showing no selected row.
    const selectedPosition = ordered.findIndex((hit) => hit.index === selectedHitIndex);
    if (selectedPosition >= windowed.shown && windowed.hasMore) {
      overviewNote.textContent = `The selected hit is row ${selectedPosition + 1} of ${windowed.total}, past the ${windowed.shown} rows shown; `
        + 'the Source Table, Selected Document, and explain panels still show it. Use Show more rows to reveal its row here.';
      overviewNote.hidden = false;
    } else {
      overviewNote.textContent = '';
      overviewNote.hidden = true;
    }

    const fragment = document.createDocumentFragment();

    windowed.rows.forEach((hit) => {
      const result = simulationFor(hit.index);
      const tr = document.createElement('tr');
      tr.className = hit.index === selectedHitIndex ? 'is-selected' : '';
      tr.tabIndex = 0;
      tr.dataset.hitIndex = String(hit.index);
      tr.setAttribute('aria-selected', hit.index === selectedHitIndex ? 'true' : 'false');
      if (!hit.hasExplanation) tr.classList.add('is-muted');

      // Classes and data-labels are the hooks the phone card layout needs:
      // rank, _id, and the simulated score stay on the card face, the rest
      // drops to labelled lines underneath. Desktop ignores both.
      tr.innerHTML = `
        <td class="rank-cell" data-label="Rank"></td>
        <td class="hit-index-name" data-label="_index"></td>
        <td class="hit-id" data-label="_id"></td>
        <td class="hit-score" data-label="_score"></td>
        <td class="hit-root-score" data-label="Root score"></td>
        <td class="simulated-cell" data-label="Simulated"></td>
        <td class="hit-nodes" data-label="Nodes"></td>
        <td class="hit-depth" data-label="Max depth"></td>
        <td class="description hit-description" data-label="Root description"></td>
      `;

      const rankCell = tr.children[0];
      if (result) {
        rankCell.textContent = `#${result.simulatedRank}`;
        rankCell.title = `Originally #${result.originalRank} by score`;
        if (active && result.rankDelta !== 0) {
          const move = document.createElement('span');
          move.className = result.rankDelta > 0 ? 'rank-move is-up' : 'rank-move is-down';
          move.textContent = ` ${result.rankDelta > 0 ? '\u25b2' : '\u25bc'}${Math.abs(result.rankDelta)}`;
          rankCell.appendChild(move);
        }
      } else {
        rankCell.textContent = '-';
      }

      tr.children[1].textContent = hit.indexName;
      tr.children[2].textContent = hit.id;
      if (typeof hit.responseIndex === 'number') {
        // Hits from different _msearch responses answered different
        // queries; the badge keeps that origin next to the _id, the same
        // place the matched badge rides for _explain responses.
        const badge = document.createElement('span');
        badge.className = 'response-badge';
        badge.textContent = `response ${hit.responseIndex + 1}`;
        tr.children[2].appendChild(badge);
      }
      if (typeof hit.matched === 'boolean') {
        const badge = document.createElement('span');
        badge.className = `matched-badge ${hit.matched ? 'is-matched' : 'is-unmatched'}`;
        badge.textContent = hit.matched ? 'matched' : 'not matched';
        tr.children[2].appendChild(badge);
      }
      tr.children[3].textContent = numberLabel(hit.score);
      tr.children[4].textContent = hit.hasExplanation ? numberLabel(hit.rootScore) : '-';

      const simulatedCell = tr.children[5];
      if (result && result.simulatedScore !== null) {
        simulatedCell.textContent = compareNumber(result.simulatedScore) + (result.approximate ? ' \u2020' : '');
        if (active && Math.abs(result.scoreDelta) > 0.0005) {
          const delta = document.createElement('span');
          delta.className = result.scoreDelta > 0 ? 'simulated-delta is-up' : 'simulated-delta is-down';
          delta.textContent = ` (${deltaText(result.scoreDelta)})`;
          simulatedCell.appendChild(delta);
        }
        if (result.approximate) {
          simulatedCell.title = 'Approximate: this hit contains function_score, script_score, dis_max, or no explanation.';
        }
      } else {
        simulatedCell.textContent = '-';
      }

      tr.children[6].textContent = hit.hasExplanation ? String(hit.nodeCount) : '-';
      tr.children[7].textContent = hit.hasExplanation ? String(hit.maxDepth) : '-';
      tr.children[8].textContent = hit.hasExplanation
        ? hit.rootDescription || '(no description)'
        : hit.error || 'No _explanation on this hit';
      tr.setAttribute(
        'aria-label',
        `${result ? `Rank ${result.simulatedRank}` : 'Unranked'} ${hit.indexName} / ${hit.id}, `
        + (typeof hit.responseIndex === 'number' ? `response ${hit.responseIndex + 1}, ` : '')
        + (typeof hit.matched === 'boolean' ? `${hit.matched ? 'matched' : 'not matched'}, ` : '')
        + `score ${numberLabel(hit.score)}`
        + (result && result.simulatedScore !== null
          ? `, simulated ${compareNumber(result.simulatedScore)}${result.approximate ? ', approximate' : ''}`
          : '')
        + (hit.hasExplanation ? '' : ', no explanation')
      );
      fragment.appendChild(tr);
    });

    hitTable.appendChild(fragment);
  }


  // ---------------------------------------------------------------------------
  // Source Table.
  //
  // Rows are hits, columns are the union of _source field paths across the
  // response (buildSourceTable in the lib). Rank, _id, and _score stay pinned
  // on the left while the document fields scroll sideways, on phones too:
  // a document table is read by comparing fields across rows, and turning it
  // into cards would break the column alignment that makes that possible.
  // The pinned block is kept narrow enough at 375px (44 + 112 + 72 = 228px
  // of the ~345px panel) that the first document column still peeks in as a
  // scroll cue. Row selection is the same selectedHitIndex every other view
  // uses, so selecting here selects in Hit Overview, the heatmap, and the
  // node table, and vice versa.
  // ---------------------------------------------------------------------------

  function sourceCellSummary(cell) {
    if (cell.type === 'array') {
      const kinds = (cell.elementTypes || []).join('/');
      return `${cell.value.length} item${cell.value.length === 1 ? '' : 's'}${kinds ? ` (${kinds})` : ''}`;
    }
    if (cell.type === 'object') {
      const keys = Object.keys(cell.value).length;
      return keys ? `object · ${keys} key${keys === 1 ? '' : 's'}` : 'empty object';
    }
    return cell.type;
  }

  function renderSourceCell(td, cell, column, hit) {
    td.className = 'source-cell';
    if (!cell) {
      // Absent is not null: the field is not in this document at all. The
      // hatched dash says so without pretending a value exists.
      td.classList.add('is-missing');
      td.textContent = '\u2014';
      td.title = `${column.path || '(root)'} is absent from ${hit.id}.`;
      td.setAttribute('aria-label', `${column.path || 'root'} absent`);
      return;
    }

    if (cell.type === 'number') {
      td.classList.add('is-number');
      td.textContent = numberLabel(cell.value);
      td.title = String(cell.value);
      return;
    }
    if (cell.type === 'boolean' || cell.type === 'null') {
      const badge = document.createElement('span');
      badge.className = `source-badge is-${cell.type}`;
      badge.textContent = cell.type === 'null' ? 'null' : String(cell.value);
      td.appendChild(badge);
      return;
    }
    if (cell.type === 'string') {
      const text = document.createElement('span');
      text.className = 'source-cell__text';
      text.textContent = cell.value;
      td.appendChild(text);
      td.title = cell.value;
      return;
    }
    if (cell.type === 'array' && !cell.collapsed) {
      if (!cell.value.length) {
        const badge = document.createElement('span');
        badge.className = 'source-badge is-empty';
        badge.textContent = '[]';
        td.appendChild(badge);
        return;
      }
      const text = document.createElement('span');
      text.className = 'source-cell__text';
      text.textContent = cell.value.map((entry) => String(entry)).join(', ');
      td.appendChild(text);
      td.title = JSON.stringify(cell.value);
      return;
    }

    // Collapsed object/array: a summary button that expands the JSON in the
    // cell. The button is a real button so keyboard users can open it; the
    // row click handler ignores clicks that land on it.
    const key = `${hit.index}:${column.path}`;
    const expanded = sourceExpandedCells.has(key);
    const toggle = document.createElement('button');
    toggle.type = 'button';
    toggle.className = 'secondary source-expand';
    toggle.dataset.sourceCell = key;
    toggle.setAttribute('aria-expanded', expanded ? 'true' : 'false');
    toggle.textContent = `${expanded ? '\u25be' : '\u25b8'} ${sourceCellSummary(cell)}`;
    td.appendChild(toggle);
    if (expanded) {
      const pre = document.createElement('pre');
      pre.className = 'source-json';
      pre.textContent = JSON.stringify(cell.value, null, 2);
      td.appendChild(pre);
    }
  }


  // Columns past the first 50 start hidden (the stage-1 cap), but they are
  // in the column picker, so a rare field can be switched on instead of
  // being unreachable. The table is built without the cap for that reason.
  const SOURCE_DEFAULT_VISIBLE_COLUMNS = 50;

  function defaultSourceHiddenColumns() {
    if (!currentPayload || typeof buildSourceTable !== 'function') return new Set();
    const table = buildSourceTable(currentPayload, { maxColumns: null });
    return new Set(
      table.columns.slice(SOURCE_DEFAULT_VISIBLE_COLUMNS).map((column) => column.path)
    );
  }

  function renderSourceColumnPicker() {
    sourceColumnsPanel.innerHTML = '';
    if (!currentPayload || typeof buildSourceTable !== 'function') return;
    const table = buildSourceTable(currentPayload, { maxColumns: null });
    if (!table.columns.length) {
      const empty = document.createElement('p');
      empty.className = 'source-columns__empty';
      empty.textContent = 'No _source columns in this response.';
      sourceColumnsPanel.appendChild(empty);
      return;
    }
    const fragment = document.createDocumentFragment();
    table.columns.forEach((column, position) => {
      const label = document.createElement('label');
      label.className = 'source-columns__item';
      const checkbox = document.createElement('input');
      checkbox.type = 'checkbox';
      checkbox.dataset.sourceColumn = column.path;
      checkbox.checked = !sourceHiddenColumns.has(column.path);
      const name = document.createElement('span');
      name.className = 'source-columns__name';
      name.textContent = column.path || '(root)';
      const meta = document.createElement('span');
      meta.className = 'source-columns__meta';
      meta.textContent = `${column.types.join('/')} \u00b7 ${column.hitCount}/${table.hitsWithSource}`
        + (position >= SOURCE_DEFAULT_VISIBLE_COLUMNS ? ' \u00b7 past first 50' : '');
      label.appendChild(checkbox);
      label.appendChild(name);
      label.appendChild(meta);
      fragment.appendChild(label);
    });
    sourceColumnsPanel.appendChild(fragment);
  }

  function setupSourceView() {
    sourceExpandedCells = new Set();
    inspectedSourceColumn = null;
    sourceSort = null;
    sourceFilter = '';
    sourceFilterInput.value = '';
    sourceRowLimit = SOURCE_ROW_PAGE_SIZE;
    sourceHiddenColumns = defaultSourceHiddenColumns();
    renderSourceColumnPicker();
  }

  function sourceSortButton(path, label, meta) {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'source-sort';
    button.dataset.sourceSort = path;
    const sorted = sourceSort && sourceSort.path === path;
    const arrow = sorted ? (sourceSort.direction === 'asc' ? ' \u25b2' : ' \u25bc') : '';
    const name = document.createElement('span');
    name.className = 'source-column__name';
    name.textContent = label + arrow;
    button.appendChild(name);
    if (meta) {
      const metaSpan = document.createElement('span');
      metaSpan.className = 'source-column__meta';
      metaSpan.textContent = meta;
      button.appendChild(metaSpan);
    }
    button.title = sorted
      ? `Sorted ${sourceSort.direction === 'asc' ? 'ascending' : 'descending'}; activate to ${sourceSort.direction === 'asc' ? 'reverse' : 'clear the sort'}. Nulls and absent fields stay last.`
      : `Sort by ${label}. Nulls and absent fields stay last.`;
    return button;
  }

  function renderSourceTable() {
    sourceHead.innerHTML = '';
    sourceBody.innerHTML = '';
    sourceNote.textContent = '';

    if (!currentPayload || !currentPayload.hits.length
      || typeof buildSourceTable !== 'function') {
      sourceCaption.textContent = 'Document _source fields as columns, one hit per row';
      sourceViewStatus.textContent = '';
      sourceMore.hidden = true;
      sourceOrderedRows = [];
      sourceTableCache = null;
      renderSourceDistribution();
      sourceBody.innerHTML = '<tr><td colspan="3" class="empty-cell">Valid search response data will render here.</td></tr>';
      return;
    }

    const table = buildSourceTable(currentPayload, { maxColumns: null });
    const visibleColumns = table.columns
      .map((column, position) => ({ column, position }))
      .filter(({ column }) => !sourceHiddenColumns.has(column.path));
    const active = simulationActive();
    const columnWord = table.totalColumnCount === 1 ? 'column' : 'columns';
    sourceCaption.textContent = table.hitsWithSource
      ? `${table.totalHitCount} hit${table.totalHitCount === 1 ? '' : 's'} \u00d7 ${visibleColumns.length} of ${table.totalColumnCount} _source ${columnWord}`
        + (table.hitsWithSource < table.totalHitCount
          ? ` \u00b7 ${table.totalHitCount - table.hitsWithSource} hit${table.totalHitCount - table.hitsWithSource === 1 ? '' : 's'} without _source`
          : '')
        + (active && !sourceSort ? ' \u00b7 in simulated rank order' : '')
      : 'No _source in this response';

    const notes = [];
    if (!table.hitsWithSource) {
      notes.push('These hits carry no _source, so there are no document fields to tabulate. '
        + 'Re-run the search without _source filtering (or with "_source": true) and paste the new response; '
        + 'rank, _id, and _score still line up below.');
    } else if (!table.columns.length) {
      notes.push('Every _source here is empty, so there are no document fields to tabulate.');
    }
    const cappedHidden = table.columns
      .slice(SOURCE_DEFAULT_VISIBLE_COLUMNS)
      .filter((column) => sourceHiddenColumns.has(column.path));
    if (cappedHidden.length) {
      notes.push(`+${cappedHidden.length} more column${cappedHidden.length === 1 ? '' : 's'} hidden past the first ${SOURCE_DEFAULT_VISIBLE_COLUMNS} (switch them on in Columns): `
        + `${cappedHidden.map((column) => column.path || '(root)').join(', ')}.`);
    }
    sourceNote.textContent = notes.join(' ');
    sourceNote.hidden = !notes.length;

    const headRow = document.createElement('tr');
    [['Rank', 'source-fixed source-fixed--rank', '__rank'],
      ['_id', 'source-fixed source-fixed--id', '__id'],
      ['_score', 'source-fixed source-fixed--score', '__score']]
      .forEach(([label, className, path]) => {
        const th = document.createElement('th');
        th.scope = 'col';
        th.className = className;
        if (sourceSort && sourceSort.path === path) {
          th.setAttribute('aria-sort', sourceSort.direction === 'asc' ? 'ascending' : 'descending');
        }
        th.appendChild(sourceSortButton(path, label, ''));
        headRow.appendChild(th);
      });
    visibleColumns.forEach(({ column }) => {
      const th = document.createElement('th');
      th.scope = 'col';
      th.className = 'source-column';
      if (sourceSort && sourceSort.path === column.path) {
        th.setAttribute('aria-sort', sourceSort.direction === 'asc' ? 'ascending' : 'descending');
      }
      // Sorting owns the header click, so distribution inspection gets its
      // own small button beside it instead of overloading the same target.
      const head = document.createElement('div');
      head.className = 'source-column-head';
      head.appendChild(sourceSortButton(
        column.path,
        column.path || '(root)',
        `${column.types.join('/')} \u00b7 ${column.hitCount}/${table.hitsWithSource}`
      ));
      if (typeof buildColumnDistribution === 'function') {
        const inspect = document.createElement('button');
        inspect.type = 'button';
        inspect.className = 'source-inspect';
        inspect.dataset.sourceInspect = column.path;
        const open = inspectedSourceColumn === column.path;
        inspect.setAttribute('aria-pressed', open ? 'true' : 'false');
        inspect.setAttribute(
          'aria-label',
          `${open ? 'Close' : 'Inspect'} distribution of ${column.path || '(root)'}`
        );
        inspect.title = open
          ? `Close the ${column.path || '(root)'} distribution panel`
          : `Inspect the distribution of ${column.path || '(root)'}: values, missing/null, top 10 rows vs the rest`;
        inspect.textContent = '\u25a6';
        head.appendChild(inspect);
      }
      th.appendChild(head);
      th.title = `${column.path || '(root)'}: present in ${column.hitCount} of ${table.hitsWithSource} documents with _source; `
        + `types ${column.types.join(', ')}`;
      headRow.appendChild(th);
    });
    sourceHead.appendChild(headRow);

    const rowByIndex = new Map(table.rows.map((row) => [row.index, row]));
    const hitByIndex = new Map(currentPayload.hits.map((hit) => [hit.index, hit]));
    const filteredRows = typeof filterSourceRows === 'function'
      ? filterSourceRows(table.rows, table.columns, sourceFilter)
      : table.rows;
    let orderedRows;
    if (sourceSort && sourceSort.path.startsWith('__')) {
      const direction = sourceSort.direction === 'desc' ? -1 : 1;
      orderedRows = filteredRows.slice().sort((a, b) => {
        const hitA = hitByIndex.get(a.index);
        const hitB = hitByIndex.get(b.index);
        let order = 0;
        if (sourceSort.path === '__id') {
          order = hitA.id < hitB.id ? -1 : hitA.id > hitB.id ? 1 : 0;
        } else if (sourceSort.path === '__score') {
          order = (hitA.score || 0) - (hitB.score || 0);
        } else {
          const rankA = simulationFor(a.index);
          const rankB = simulationFor(b.index);
          order = (rankA ? rankA.simulatedRank : a.index)
            - (rankB ? rankB.simulatedRank : b.index);
        }
        return order ? order * direction : a.index - b.index;
      });
    } else if (sourceSort && typeof sortSourceRows === 'function') {
      orderedRows = sortSourceRows(filteredRows, table.columns, sourceSort);
    } else if (active && simulation) {
      orderedRows = filteredRows.slice().sort((a, b) => {
        const left = simulationFor(a.index);
        const right = simulationFor(b.index);
        return (left ? left.simulatedRank : 0) - (right ? right.simulatedRank : 0);
      });
    } else {
      orderedRows = filteredRows;
    }
    const ordered = orderedRows.map((row) => hitByIndex.get(row.index)).filter(Boolean);
    // The distribution inspector reads rows exactly as ordered here —
    // filter applied, sort/simulated rank/response order as displayed —
    // over all of them, not just the rendered window.
    sourceOrderedRows = orderedRows;
    sourceTableCache = table;
    sourceOrderBasis = sourceSort
      ? `sorted by ${sourceSort.path.startsWith('__') ? sourceSort.path.slice(2) : sourceSort.path || '(root)'} ${sourceSort.direction === 'asc' ? 'ascending' : 'descending'}`
      : active
        ? 'simulated rank order'
        : 'response order';
    const windowed = typeof limitSourceRows === 'function'
      ? limitSourceRows(ordered, sourceRowLimit)
      : { rows: ordered, shown: ordered.length, total: ordered.length, hidden: 0, hasMore: false };
    const displayed = windowed.rows;

    const statusParts = [
      `Showing ${windowed.shown} of ${windowed.total} row${windowed.total === 1 ? '' : 's'}`
        + (windowed.total !== table.totalHitCount ? ` (of ${table.totalHitCount} hits)` : ''),
      `${visibleColumns.length} of ${table.totalColumnCount} columns`,
    ];
    if (sourceSort) {
      statusParts.push(`sorted by ${sourceSort.path.startsWith('__') ? sourceSort.path.slice(2) : sourceSort.path || '(root)'} ${sourceSort.direction === 'asc' ? 'ascending' : 'descending'}`);
    }
    if (sourceFilter.trim()) statusParts.push(`filter "${sourceFilter.trim()}"`);
    sourceViewStatus.textContent = statusParts.join(' \u00b7 ');

    sourceMore.hidden = !windowed.hasMore;
    if (windowed.hasMore) {
      sourceMoreText.textContent = `${windowed.hidden} more row${windowed.hidden === 1 ? '' : 's'} not rendered yet.`;
      sourceShowMore.textContent = `Show ${Math.min(SOURCE_ROW_PAGE_SIZE, windowed.hidden)} more rows`;
      sourceShowAll.textContent = `Show all ${windowed.total} rows`;
    }
    // Selection is shared with the detail/explain panels and is never moved
    // by the render cap: if the selected hit sits past the window, say so
    // instead of silently showing no selected row.
    const selectedPosition = ordered.findIndex((hit) => hit.index === selectedHitIndex);
    if (selectedPosition >= windowed.shown && windowed.hasMore) {
      notes.push(`The selected hit is row ${selectedPosition + 1} of ${windowed.total}, past the ${windowed.shown} rows shown; `
        + 'the Selected Document and explain panels below still show it. Use Show more rows to reveal its row here.');
      sourceNote.textContent = notes.join(' ');
      sourceNote.hidden = false;
    }

    const fragment = document.createDocumentFragment();
    displayed.forEach((hit) => {
      const row = rowByIndex.get(hit.index);
      const result = simulationFor(hit.index);
      const tr = document.createElement('tr');
      tr.dataset.hitIndex = String(hit.index);
      tr.tabIndex = 0;
      tr.setAttribute('aria-selected', hit.index === selectedHitIndex ? 'true' : 'false');
      if (hit.index === selectedHitIndex) tr.classList.add('is-selected');
      if (!row || !row.hasSource) tr.classList.add('is-muted');
      tr.setAttribute(
        'aria-label',
        `${result ? `Rank ${result.simulatedRank}` : 'Unranked'} ${hit.indexName} / ${hit.id}, score ${numberLabel(hit.score)}`
        + (row && row.hasSource ? '' : ', no _source')
      );

      const rankCell = document.createElement('td');
      rankCell.className = 'source-fixed source-fixed--rank rank-cell';
      rankCell.textContent = result ? `#${result.simulatedRank}` : '-';
      if (result) rankCell.title = `Originally #${result.originalRank} by score`;
      if (active && result && result.rankDelta !== 0) {
        const move = document.createElement('span');
        move.className = result.rankDelta > 0 ? 'rank-move is-up' : 'rank-move is-down';
        move.textContent = ` ${result.rankDelta > 0 ? '\u25b2' : '\u25bc'}${Math.abs(result.rankDelta)}`;
        rankCell.appendChild(move);
      }
      tr.appendChild(rankCell);

      const idCell = document.createElement('td');
      idCell.className = 'source-fixed source-fixed--id source-id';
      const idText = document.createElement('span');
      idText.className = 'source-id__text';
      idText.textContent = hit.id;
      idText.title = `${hit.indexName} / ${hit.id}`;
      idCell.appendChild(idText);
      if (typeof hit.responseIndex === 'number') {
        const badge = document.createElement('span');
        badge.className = 'response-badge';
        badge.textContent = `response ${hit.responseIndex + 1}`;
        idCell.appendChild(badge);
      }
      if (typeof hit.matched === 'boolean') {
        const badge = document.createElement('span');
        badge.className = `matched-badge ${hit.matched ? 'is-matched' : 'is-unmatched'}`;
        badge.textContent = hit.matched ? 'matched' : 'not matched';
        idCell.appendChild(badge);
      }
      tr.appendChild(idCell);

      const scoreCell = document.createElement('td');
      scoreCell.className = 'source-fixed source-fixed--score source-score';
      if (active && result && result.simulatedScore !== null) {
        scoreCell.textContent = compareNumber(result.simulatedScore) + (result.approximate ? ' \u2020' : '');
        const was = document.createElement('span');
        was.className = 'source-score__was';
        was.textContent = `was ${compareNumber(result.originalScore)}`;
        scoreCell.appendChild(was);
      } else {
        scoreCell.textContent = numberLabel(hit.score);
      }
      tr.appendChild(scoreCell);

      visibleColumns.forEach(({ column, position }) => {
        const td = document.createElement('td');
        renderSourceCell(td, row ? row.cells[position] : null, column, hit);
        tr.appendChild(td);
      });

      fragment.appendChild(tr);
    });
    if (!ordered.length) {
      const tr = document.createElement('tr');
      const td = document.createElement('td');
      td.colSpan = 3 + visibleColumns.length;
      td.className = 'empty-cell source-empty';
      td.textContent = `No rows match the filter "${sourceFilter.trim()}". Clear it or reset the view.`;
      tr.appendChild(td);
      fragment.appendChild(tr);
    }
    sourceBody.appendChild(fragment);
    renderSourceDistribution();
  }


  // ---------------------------------------------------------------------------
  // Column distribution inspector.
  //
  // Opened from the small button beside a column's sort header (sorting
  // keeps the header click). The panel answers the relevance-bias question
  // the table alone cannot: how values distribute, and whether the top 10
  // rows as currently ordered look different from the rest. Statistics come
  // from buildColumnDistribution over every filtered row in table order;
  // the basis line states that order, the filter state, and the segment
  // sizes so the numbers never float free of how they were computed. Bars
  // stack the top segment (dark) against the rest (light), and every bar
  // also prints its counts, so nothing rests on colour alone.
  // ---------------------------------------------------------------------------

  function distributionPercent(share) {
    if (share === null || share === undefined || !Number.isFinite(share)) return '\u2014';
    const percent = Math.round(share * 1000) / 10;
    return `${Number.isInteger(percent) ? percent.toFixed(0) : percent}%`;
  }

  function distributionValue(value, kind) {
    if (value === null || value === undefined || !Number.isFinite(value)) return '\u2014';
    if (kind === 'date') {
      const date = new Date(value);
      const day = date.toISOString().slice(0, 10);
      return value % 86400000 === 0 ? day : `${day} ${date.toISOString().slice(11, 16)}Z`;
    }
    return numberLabel(value);
  }

  function distributionBar(count, topCount, maxCount) {
    const bar = document.createElement('span');
    bar.className = 'distribution-bar';
    bar.setAttribute('aria-hidden', 'true');
    if (maxCount > 0 && count > 0) {
      bar.style.width = `${Math.max(2, (count / maxCount) * 100)}%`;
      const top = document.createElement('span');
      top.className = 'distribution-bar__top';
      top.style.width = `${(topCount / count) * 100}%`;
      bar.appendChild(top);
    }
    return bar;
  }

  function renderSourceDistribution() {
    if (!inspectedSourceColumn && inspectedSourceColumn !== '') {
      sourceDistributionPanel.hidden = true;
      sourceDistributionPanel.innerHTML = '';
      return;
    }
    if (!sourceTableCache || typeof buildColumnDistribution !== 'function') {
      sourceDistributionPanel.hidden = true;
      sourceDistributionPanel.innerHTML = '';
      return;
    }
    const dist = buildColumnDistribution(
      sourceOrderedRows, sourceTableCache.columns, inspectedSourceColumn
    );
    if (!dist) {
      // The column vanished with a new response; close rather than guess.
      inspectedSourceColumn = null;
      sourceDistributionPanel.hidden = true;
      sourceDistributionPanel.innerHTML = '';
      return;
    }

    sourceDistributionPanel.hidden = false;
    sourceDistributionPanel.innerHTML = '';
    const pathLabel = dist.path || '(root)';
    const kindLabel = {
      number: 'numeric',
      date: 'date',
      category: 'categorical',
      boolean: 'boolean',
      array: 'array',
      object: 'object',
      mixed: 'mixed types',
      empty: 'no values',
    }[dist.kind] || dist.kind;

    const heading = document.createElement('div');
    heading.className = 'distribution-heading';
    const title = document.createElement('h3');
    title.textContent = `Distribution \u00b7 ${pathLabel}`;
    heading.appendChild(title);
    const kindBadge = document.createElement('span');
    kindBadge.className = 'distribution-kind';
    kindBadge.textContent = kindLabel;
    heading.appendChild(kindBadge);
    const close = document.createElement('button');
    close.type = 'button';
    close.className = 'secondary distribution-close';
    close.dataset.distributionClose = 'true';
    close.textContent = 'Close';
    close.setAttribute('aria-label', `Close distribution of ${pathLabel}`);
    heading.appendChild(close);
    sourceDistributionPanel.appendChild(heading);

    const basis = document.createElement('p');
    basis.className = 'distribution-basis';
    const filterNote = sourceFilter.trim()
      ? ` Filter "${sourceFilter.trim()}" is active, so this covers ${dist.totalRows} of ${sourceTableCache.totalHitCount} hits.`
      : '';
    const sortNote = sourceSort && sourceSort.path === dist.path
      ? ' The table is sorted by this column, so top-vs-rest reflects that sort, not the ranking.'
      : '';
    basis.textContent = dist.restSize > 0
      ? `Over all ${dist.totalRows} rows in current table order (${sourceOrderBasis}), `
        + `comparing the top ${dist.topSize} rows with the remaining ${dist.restSize}. `
        + 'The 100-row render cap does not limit these statistics; shares are of segment rows.'
        + filterNote + sortNote
      : `Over all ${dist.totalRows} row${dist.totalRows === 1 ? '' : 's'} in current table order (${sourceOrderBasis}); `
        + 'there are no rows past the top segment to compare against.'
        + filterNote + sortNote;
    sourceDistributionPanel.appendChild(basis);

    const summary = document.createElement('p');
    summary.className = 'distribution-summary';
    const summaryParts = [
      `present ${dist.presentCount} (${distributionPercent(dist.presentShare)})`,
      `absent ${dist.missingCount} (${distributionPercent(dist.missingShare)})`,
      `null ${dist.nullCount} (${distributionPercent(dist.nullShare)})`,
    ];
    if (dist.kind !== 'empty') {
      summaryParts.push(`${dist.distinctCount} distinct value${dist.distinctCount === 1 ? '' : 's'}`);
    }
    if (dist.numeric && dist.numeric.overall) {
      const overall = dist.numeric.overall;
      summaryParts.push(
        `${dist.numeric.subset ? 'numeric subset ' : ''}min ${distributionValue(overall.min, dist.kind)}`
        + ` \u00b7 median ${distributionValue(overall.median, dist.kind)}`
        + ` \u00b7 mean ${distributionValue(overall.mean, dist.kind)}`
        + ` \u00b7 max ${distributionValue(overall.max, dist.kind)}`
      );
    }
    if (dist.lengths && dist.lengths.overall) {
      const overall = dist.lengths.overall;
      summaryParts.push(
        `array length min ${overall.min} \u00b7 median ${numberLabel(overall.median)} \u00b7 max ${overall.max}`
      );
    }
    summary.textContent = summaryParts.join(' \u00b7 ');
    sourceDistributionPanel.appendChild(summary);

    if (dist.kind === 'empty') {
      const empty = document.createElement('p');
      empty.className = 'distribution-empty';
      empty.textContent = dist.totalRows
        ? 'No document in these rows carries a value for this field; every row is absent or null.'
        : 'No rows to inspect: the filter matches nothing.';
      sourceDistributionPanel.appendChild(empty);
      return;
    }
    if (dist.kind === 'object') {
      const note = document.createElement('p');
      note.className = 'distribution-empty';
      note.textContent = 'Values are nested objects past the flattening depth, so there is no scalar '
        + 'distribution to chart; expand cells in the table to read them.';
      sourceDistributionPanel.appendChild(note);
      return;
    }

    const legend = document.createElement('p');
    legend.className = 'distribution-legend';
    legend.textContent = dist.restSize > 0
      ? `Dark bar segment: top ${dist.topSize} rows. Light segment: remaining ${dist.restSize} rows.`
      : 'Bars show row counts.';
    sourceDistributionPanel.appendChild(legend);

    if (dist.categories.length) {
      const sectionTitle = document.createElement('h4');
      sectionTitle.className = 'distribution-section';
      sectionTitle.textContent = dist.kind === 'array'
        ? 'Elements (rows carrying each)'
        : dist.kind === 'mixed' ? 'Types' : 'Values';
      sourceDistributionPanel.appendChild(sectionTitle);

      // Absent/null join the category list when present: a field missing
      // from the top rows but present below (or the reverse) is itself a
      // ranking signal, and the shares already use segment denominators.
      const rows = dist.categories.slice();
      if (dist.missingCount > 0) {
        rows.push({
          label: '(absent)',
          count: dist.missingCount,
          topCount: dist.segments.top.missingCount,
          restCount: dist.segments.rest.missingCount,
          share: dist.missingShare,
          topShare: dist.topSize ? dist.segments.top.missingCount / dist.topSize : null,
          restShare: dist.restSize ? dist.segments.rest.missingCount / dist.restSize : null,
          isAbsent: true,
        });
      }
      if (dist.nullCount > 0) {
        rows.push({
          label: 'null',
          count: dist.nullCount,
          topCount: dist.segments.top.nullCount,
          restCount: dist.segments.rest.nullCount,
          share: dist.nullShare,
          topShare: dist.topSize ? dist.segments.top.nullCount / dist.topSize : null,
          restShare: dist.restSize ? dist.segments.rest.nullCount / dist.restSize : null,
          isAbsent: true,
        });
      }
      const maxCount = Math.max(...rows.map((row) => row.count));

      const table = document.createElement('table');
      table.className = 'distribution-table';
      const thead = document.createElement('thead');
      const headRow = document.createElement('tr');
      ['Value', '', 'Rows', `Top ${dist.topSize}`, 'Rest'].forEach((label) => {
        const th = document.createElement('th');
        th.scope = 'col';
        th.textContent = label;
        headRow.appendChild(th);
      });
      thead.appendChild(headRow);
      table.appendChild(thead);
      const tbody = document.createElement('tbody');
      rows.forEach((row) => {
        const tr = document.createElement('tr');
        if (row.isOther || row.isAbsent) tr.className = 'is-muted';
        const labelCell = document.createElement('th');
        labelCell.scope = 'row';
        labelCell.className = 'distribution-label';
        labelCell.textContent = row.label === '' ? '(empty string)' : row.label;
        labelCell.title = row.label;
        tr.appendChild(labelCell);
        const barCell = document.createElement('td');
        barCell.className = 'distribution-bar-cell';
        barCell.appendChild(distributionBar(row.count, row.topCount, maxCount));
        tr.appendChild(barCell);
        const countCell = document.createElement('td');
        countCell.className = 'distribution-count';
        countCell.textContent = `${row.count} (${distributionPercent(row.share)})`;
        tr.appendChild(countCell);
        const topCell = document.createElement('td');
        topCell.className = 'distribution-count';
        topCell.textContent = `${row.topCount} (${distributionPercent(row.topShare)})`;
        tr.appendChild(topCell);
        const restCell = document.createElement('td');
        restCell.className = 'distribution-count';
        restCell.textContent = dist.restSize > 0
          ? `${row.restCount} (${distributionPercent(row.restShare)})`
          : '\u2014';
        tr.appendChild(restCell);
        tbody.appendChild(tr);
      });
      table.appendChild(tbody);
      sourceDistributionPanel.appendChild(table);
    } else if (dist.kind === 'array') {
      const note = document.createElement('p');
      note.className = 'distribution-empty';
      note.textContent = 'Arrays of objects have no element distribution; length summary above, '
        + 'and cells in the table expand to the full JSON.';
      sourceDistributionPanel.appendChild(note);
    }

    if (dist.numeric && dist.numeric.histogram.length) {
      const sectionTitle = document.createElement('h4');
      sectionTitle.className = 'distribution-section';
      sectionTitle.textContent = dist.numeric.subset ? 'Histogram (numeric subset)' : 'Histogram';
      sourceDistributionPanel.appendChild(sectionTitle);
      const maxBin = Math.max(...dist.numeric.histogram.map((bin) => bin.count));
      const list = document.createElement('div');
      list.className = 'distribution-histogram';
      dist.numeric.histogram.forEach((bin, index) => {
        const row = document.createElement('div');
        row.className = 'distribution-bin';
        const range = document.createElement('span');
        range.className = 'distribution-bin__range';
        const closing = index === dist.numeric.histogram.length - 1 ? ']' : ')';
        range.textContent = bin.from === bin.to
          ? distributionValue(bin.from, dist.kind)
          : `[${distributionValue(bin.from, dist.kind)}, ${distributionValue(bin.to, dist.kind)}${closing}`;
        row.appendChild(range);
        const barCell = document.createElement('span');
        barCell.className = 'distribution-bar-cell';
        barCell.appendChild(distributionBar(bin.count, bin.topCount, maxBin));
        row.appendChild(barCell);
        const count = document.createElement('span');
        count.className = 'distribution-count';
        count.textContent = dist.restSize > 0
          ? `${bin.count} (${distributionPercent(bin.share)}) \u00b7 top ${bin.topCount} / rest ${bin.restCount}`
          : `${bin.count} (${distributionPercent(bin.share)})`;
        row.appendChild(count);
        list.appendChild(row);
      });
      sourceDistributionPanel.appendChild(list);

      if (dist.restSize > 0) {
        const compare = document.createElement('table');
        compare.className = 'distribution-table distribution-compare';
        const thead = document.createElement('thead');
        const headRow = document.createElement('tr');
        ['Segment', 'Rows', 'Present', 'Median', 'Mean', 'Range'].forEach((label) => {
          const th = document.createElement('th');
          th.scope = 'col';
          th.textContent = label;
          headRow.appendChild(th);
        });
        thead.appendChild(headRow);
        compare.appendChild(thead);
        const tbody = document.createElement('tbody');
        [['top', `Top ${dist.topSize}`], ['rest', `Rest (${dist.restSize})`]].forEach(([key, label]) => {
          const segment = dist.segments[key];
          const stats = dist.numeric[key];
          const tr = document.createElement('tr');
          const cells = [
            label,
            String(segment.size),
            dist.numeric.subset
              ? `${stats ? stats.count : 0} numeric`
              : `${segment.presentCount} (${distributionPercent(segment.size ? segment.presentCount / segment.size : null)})`,
            stats ? distributionValue(stats.median, dist.kind) : '\u2014',
            stats ? distributionValue(stats.mean, dist.kind) : '\u2014',
            stats
              ? `${distributionValue(stats.min, dist.kind)} \u2013 ${distributionValue(stats.max, dist.kind)}`
              : '\u2014',
          ];
          cells.forEach((text, cellIndex) => {
            const cell = document.createElement(cellIndex === 0 ? 'th' : 'td');
            if (cellIndex === 0) cell.scope = 'row';
            else cell.className = 'distribution-count';
            cell.textContent = text;
            tr.appendChild(cell);
          });
          tbody.appendChild(tr);
        });
        compare.appendChild(tbody);
        sourceDistributionPanel.appendChild(compare);
        // Numeric kinds have no category rows to carry absent/null, so the
        // per-segment split is stated here: a field absent from the top
        // rows but present below (or the reverse) is a ranking signal.
        if (dist.missingCount > 0 || dist.nullCount > 0) {
          const gaps = document.createElement('p');
          gaps.className = 'distribution-basis';
          gaps.textContent = `Absent: top ${dist.segments.top.missingCount}, rest ${dist.segments.rest.missingCount}. `
            + `Null: top ${dist.segments.top.nullCount}, rest ${dist.segments.rest.nullCount}.`;
          sourceDistributionPanel.appendChild(gaps);
        }
      }
    }
  }

  // ---------------------------------------------------------------------------
  // Selected document detail.
  //
  // The Source Table compares documents field by field; this panel reads one
  // document whole. It reuses flattenSource with a deeper cap than the table
  // (a single document can afford the rows) and the same cell renderer, so
  // badges, missing-vs-null, and in-cell JSON expansion behave identically,
  // and expanding a collapsed value here expands it in the table too (the
  // expanded-cell key is shared). Selection is the shared selectedHitIndex:
  // picking a row anywhere updates this panel, and the explain panels below
  // explain the same hit.
  // ---------------------------------------------------------------------------

  function renderSourceDetail() {
    sourceDetailBody.innerHTML = '';
    const hit = currentPayload && selectedHitIndex >= 0
      ? currentPayload.hits[selectedHitIndex]
      : null;

    if (!hit) {
      sourceDetailCaption.textContent = 'Select a hit in the Source Table to read its full _source';
      sourceDetailBody.innerHTML = '<tr><td colspan="2" class="empty-cell">Valid search response data will render here.</td></tr>';
      return;
    }

    const badges = [];
    if (typeof hit.responseIndex === 'number') badges.push(`response ${hit.responseIndex + 1}`);
    if (typeof hit.matched === 'boolean') badges.push(hit.matched ? 'matched' : 'not matched');
    const explainNote = hit.hasExplanation
      ? 'its explain tree is below'
      : 'no _explanation on this hit';

    if (hit.source === undefined || typeof flattenSource !== 'function') {
      sourceDetailCaption.textContent = `${hit.indexName} / ${hit.id}`
        + (badges.length ? ` \u00b7 ${badges.join(' \u00b7 ')}` : '')
        + ` \u00b7 score ${numberLabel(hit.score)} \u00b7 ${explainNote}`;
      const tr = document.createElement('tr');
      const td = document.createElement('td');
      td.colSpan = 2;
      td.className = 'empty-cell source-detail-empty';
      td.textContent = 'This hit carries no _source. Re-run the search without _source filtering '
        + '(or with "_source": true) to read the document here.';
      tr.appendChild(td);
      sourceDetailBody.appendChild(tr);
      return;
    }

    const cells = flattenSource(hit.source, { maxDepth: 10 });
    sourceDetailCaption.textContent = `${hit.indexName} / ${hit.id}`
      + (badges.length ? ` \u00b7 ${badges.join(' \u00b7 ')}` : '')
      + ` \u00b7 score ${numberLabel(hit.score)}`
      + ` \u00b7 ${cells.length} field${cells.length === 1 ? '' : 's'} \u00b7 ${explainNote}`;

    if (!cells.length) {
      const tr = document.createElement('tr');
      const td = document.createElement('td');
      td.colSpan = 2;
      td.className = 'empty-cell source-detail-empty';
      td.textContent = 'This document\u2019s _source is empty ({}).';
      tr.appendChild(td);
      sourceDetailBody.appendChild(tr);
      return;
    }

    const fragment = document.createDocumentFragment();
    cells.forEach((cell) => {
      const tr = document.createElement('tr');
      // Indent by path depth (escaped dots are field-name dots, not depth).
      const depth = cell.path ? cell.path.replace(/\\\./g, '').split('.').length - 1 : 0;
      tr.style.setProperty('--source-depth', String(Math.min(depth, 6)));

      const field = document.createElement('th');
      field.scope = 'row';
      field.className = 'source-detail-field';
      field.textContent = cell.path || '(root)';
      field.title = `${cell.path || '(root)'} (${cell.type})`;
      tr.appendChild(field);

      const value = document.createElement('td');
      renderSourceCell(value, cell, { path: cell.path }, hit);
      value.classList.add('source-detail-value');
      tr.appendChild(value);
      fragment.appendChild(tr);
    });
    sourceDetailBody.appendChild(fragment);
  }

  // ---------------------------------------------------------------------------
  // Clause heatmap.
  //
  // Rows are hits in simulated rank order, columns are clauses matched across
  // hits. Colour intensity comes from the lib (largest displayed cell,
  // square-root scaled); the score and the share of the hit total are printed
  // in every cell so the pattern never rests on colour alone.
  // ---------------------------------------------------------------------------

  function heatmapShareLabel(share) {
    if (share === null || share === undefined || !Number.isFinite(share)) return '';
    const percent = Math.round(share * 1000) / 10;
    return `${percent}% of hit`;
  }

  function renderHeatmap() {
    if (!currentPayload || !currentPayload.hits.length
      || typeof buildClauseHeatmap !== 'function') {
      heatmapPanel.hidden = true;
      heatmapHead.innerHTML = '';
      heatmapBody.innerHTML = '';
      return;
    }

    const heatmap = buildClauseHeatmap(currentPayload, simulation);
    const active = simulationActive();
    heatmapPanel.hidden = false;

    const notes = [];
    if (heatmap.hiddenHitCount) {
      notes.push(`top ${heatmap.rows.length} of ${heatmap.totalHitCount} hits`);
    }
    if (heatmap.hiddenClauseCount) {
      notes.push(`${heatmap.hiddenClauseCount} smaller clause${heatmap.hiddenClauseCount === 1 ? '' : 's'} folded into Other`);
    }
    if (heatmap.omittedZeroClauseCount) {
      notes.push(`${heatmap.omittedZeroClauseCount} zero-score clause${heatmap.omittedZeroClauseCount === 1 ? '' : 's'} omitted`);
    }
    heatmapCaption.textContent = heatmap.columns.length
      ? `${heatmap.rows.length} hit${heatmap.rows.length === 1 ? '' : 's'} \u00d7 ${heatmap.totalClauseCount} clause${heatmap.totalClauseCount === 1 ? '' : 's'}${active ? ', in simulated order' : ''}${notes.length ? ` \u00b7 ${notes.join(' \u00b7 ')}` : ''}`
      : 'No explained clauses to line up in this response';
    heatmapLegendText.textContent = heatmap.columns.length
      ? `Colour is scaled to the largest clause score shown (${compareNumber(heatmap.maxCellMagnitude)}); each cell also shows its score and share of the hit total. \u2014 means the clause is absent from that hit.${active ? ' Values follow the boost simulator.' : ''}`
      : 'Hits without an explanation keep their row, with no clause cells to colour.';

    heatmapHead.innerHTML = '';
    const headRow = document.createElement('tr');
    ['Hit', 'Total'].forEach((label) => {
      const th = document.createElement('th');
      th.scope = 'col';
      th.textContent = label;
      headRow.appendChild(th);
    });
    heatmap.columns.forEach((column) => {
      const th = document.createElement('th');
      th.scope = 'col';
      th.textContent = column.label;
      th.title = column.other
        ? 'Smaller clauses folded together so the table stays readable.'
        : `Present in ${column.hitCount} hit${column.hitCount === 1 ? '' : 's'}; total ${compareNumber(column.totalScore)} across the response.`;
      headRow.appendChild(th);
    });
    heatmapHead.appendChild(headRow);

    heatmapBody.innerHTML = '';
    if (!heatmap.columns.length) {
      const tr = document.createElement('tr');
      const td = document.createElement('td');
      td.colSpan = 2;
      td.className = 'empty-cell heatmap-empty';
      td.textContent = 'No clause columns to show for this response: its hits carry no explained clauses, or every clause scores zero.';
      tr.appendChild(td);
      heatmapBody.appendChild(tr);
      return;
    }

    const fragment = document.createDocumentFragment();
    heatmap.rows.forEach((row) => {
      const tr = document.createElement('tr');
      tr.dataset.hitIndex = String(row.index);
      tr.tabIndex = 0;
      tr.setAttribute('aria-selected', row.index === selectedHitIndex ? 'true' : 'false');
      if (row.index === selectedHitIndex) tr.classList.add('is-selected');
      if (!row.hasExplanation) tr.classList.add('is-muted');

      const hitCell = document.createElement('th');
      hitCell.scope = 'row';
      hitCell.className = 'heatmap-hit';
      const rank = document.createElement('span');
      rank.className = 'heatmap-hit__rank';
      rank.textContent = row.simulatedRank ? `#${row.simulatedRank}` : '-';
      if (active && row.rankDelta) {
        const move = document.createElement('span');
        move.className = row.rankDelta > 0 ? 'rank-move is-up' : 'rank-move is-down';
        move.textContent = ` ${row.rankDelta > 0 ? '\u25b2' : '\u25bc'}${Math.abs(row.rankDelta)}`;
        rank.appendChild(move);
      }
      const id = document.createElement('span');
      id.className = 'heatmap-hit__id';
      id.textContent = row.id + (row.approximate ? ' \u2020' : '');
      const index = document.createElement('span');
      index.className = 'heatmap-hit__index';
      index.textContent = row.indexName
        + (typeof row.responseIndex === 'number' ? ` \u00b7 response ${row.responseIndex + 1}` : '');
      hitCell.appendChild(rank);
      hitCell.appendChild(id);
      hitCell.appendChild(index);
      if (row.approximate) {
        hitCell.title = 'Approximate: this hit contains function_score, script_score, dis_max, or no explanation.';
      }
      tr.appendChild(hitCell);

      const total = document.createElement('td');
      total.className = 'heatmap-total';
      total.textContent = row.totalScore === null ? '-' : compareNumber(row.totalScore);
      if (active && row.originalScore !== null
        && Math.abs(row.totalScore - row.originalScore) > 0.0005) {
        const was = document.createElement('span');
        was.className = 'heatmap-total__was';
        was.textContent = `was ${compareNumber(row.originalScore)}`;
        total.appendChild(was);
      }
      tr.appendChild(total);

      row.cells.forEach((cell, columnIndex) => {
        const td = document.createElement('td');
        td.className = 'heatmap-cell';
        if (!cell.present) {
          td.classList.add('is-absent');
          td.textContent = '\u2014';
          td.title = `${heatmap.columns[columnIndex].label} is absent from ${row.id}.`;
        } else {
          // Lightness runs 92% (faint) to 38% (strongest). The range stops
          // there so dark text keeps at least 4.5:1 contrast on every cell,
          // including the darkest one; white text would fail in the middle
          // of the scale.
          const lightness = 92 - cell.intensity * 54;
          td.style.backgroundColor = `hsl(174 62% ${lightness}%)`;
          td.style.color = '#17202a';
          const score = document.createElement('span');
          score.className = 'heatmap-cell__score';
          score.textContent = compareNumber(cell.score);
          td.appendChild(score);
          const shareLabel = heatmapShareLabel(cell.share);
          if (shareLabel) {
            const share = document.createElement('span');
            share.className = 'heatmap-cell__share';
            share.textContent = shareLabel;
            td.appendChild(share);
          }
          td.title = `${heatmap.columns[columnIndex].label} on ${row.id}: ${compareNumber(cell.score)}${shareLabel ? `, ${shareLabel}` : ''}${cell.count > 1 ? `, from ${cell.count} clauses` : ''}.`;
        }
        tr.appendChild(td);
      });

      fragment.appendChild(tr);
    });
    heatmapBody.appendChild(fragment);
  }

  function renderTable(rows) {
    nodeTable.innerHTML = '';

    if (!rows.length) {
      nodeTable.innerHTML = '<tr><td colspan="7" class="empty-cell">Select a hit with _explanation to render node details.</td></tr>';
      return;
    }

    const fragment = document.createDocumentFragment();
    rows.forEach((row) => {
      const tr = document.createElement('tr');
      tr.dataset.path = row.path;
      tr.tabIndex = 0;
      // Depth drives the capped indent and the left stripe in CSS. Capping it
      // here keeps a depth-12 tree from pushing the card content off a phone;
      // the numeric depth badge still carries the exact value.
      tr.style.setProperty('--node-depth', String(Math.min(row.depth, 5)));
      tr.setAttribute(
        'aria-label',
        `${row.symbol || 'Node'} ${row.description || '(no description)'}, `
        + `score ${numberLabel(row.score)}, depth ${row.depth}, `
        + `${row.childCount} child${row.childCount === 1 ? '' : 'ren'}`
      );
      if (row.path === icicleSelectedPath) tr.classList.add('is-icicle-selected');
      tr.innerHTML = `
        <td class="path" data-label="Path"></td>
        <td class="node-depth" data-label="Depth"></td>
        <td class="node-score" data-label="Score"></td>
        <td class="share node-share" data-label="Share of parent"></td>
        <td class="equation node-equation" data-label="Equation"></td>
        <td class="description node-description" data-label="Description"></td>
        <td class="node-children" data-label="Children"></td>
      `;

      const symbol = document.createElement('span');
      symbol.className = 'symbol';
      symbol.textContent = row.symbol || '-';
      tr.children[0].appendChild(symbol);
      const pathText = document.createElement('span');
      pathText.className = 'path__text';
      pathText.textContent = row.path || 'root';
      tr.children[0].appendChild(pathText);

      tr.children[1].textContent = String(row.depth);
      const scoreValue = document.createElement('span');
      scoreValue.className = 'node-score__value';
      const simulated = row.originalScore !== undefined
        && Math.abs(row.score - row.originalScore) > 0.0005;
      scoreValue.textContent = simulated
        ? compareNumber(row.score)
        : numberLabel(row.score);
      tr.children[2].appendChild(scoreValue);
      if (simulated) {
        const was = document.createElement('span');
        was.className = 'node-score__was';
        was.textContent = `(was ${compareNumber(row.originalScore)})`;
        tr.children[2].appendChild(document.createTextNode(' '));
        tr.children[2].appendChild(was);
      }
      if (row.originalScore !== undefined) {
        tr.children[2].title = 'Simulated score, with the original score in parentheses.';
      }
      const share = shareCell(row);
      tr.children[3].appendChild(share);
      tr.children[3].title = share.title;
      tr.children[4].textContent = row.equation || '-';
      tr.children[4].title = row.equation || '';
      tr.children[5].textContent = row.description || '(no description)';
      tr.children[6].textContent = String(row.childCount);
      fragment.appendChild(tr);
    });
    nodeTable.appendChild(fragment);
  }

  function shareCell(row) {
    const wrap = document.createElement('span');
    wrap.className = 'share-cell';

    if (row.share === null || row.share === undefined) {
      wrap.textContent = '-';
      wrap.title = 'The parent score is 0, so a share of it is not defined.';
      return wrap;
    }

    // Under a `product of:` parent a child is a factor, so child/parent is not a
    // share of the total (it can exceed 100%). Show the factor instead of a lie.
    if (row.shareKind === 'factor') {
      wrap.classList.add('share-cell--factor');
      const factor = document.createElement('span');
      factor.className = 'share-cell__label';
      factor.textContent = `\u00d7${factorLabel(row.share)}`;
      wrap.appendChild(factor);
      wrap.title = `Child score ${numberLabel(row.score)} / parent score ${numberLabel(row.parentScore)}: a factor of the product, not an added part.`;
      return wrap;
    }

    const percent = Math.min(100, Math.max(0, row.sharePercent));
    const bar = document.createElement('span');
    bar.className = 'share-cell__bar';
    const fill = document.createElement('span');
    fill.className = 'share-cell__fill';
    fill.style.width = `${percent}%`;
    bar.appendChild(fill);

    const label = document.createElement('span');
    label.className = 'share-cell__label';
    label.textContent = `${row.sharePercent}%`;

    wrap.appendChild(bar);
    wrap.appendChild(label);
    const hint = shareHint(row);
    wrap.title = row.path === ''
      ? 'Root score: 100% of itself.'
      : `Child score ${numberLabel(row.score)} / parent score ${numberLabel(row.parentScore)}.${hint ? ` ${hint}` : ''}`;
    return wrap;
  }

  function factorLabel(value) {
    if (!Number.isFinite(value)) return '-';
    if (Math.abs(value) >= 100) return String(Math.round(value));
    return value.toFixed(2);
  }

  function shareHint(row) {
    if (row.parentOperator === 'sum') return 'A sum of: parent splits its score across these children.';
    if (row.parentOperator === 'product') return 'A product of: parent multiplies its children, so this is a factor share, not an added part.';
    if (row.parentOperator === 'max') return 'A max of: parent takes its largest child; other children contribute nothing to the total.';
    if (row.parentOperator === 'min') return 'A min of: parent takes its smallest child.';
    return '';
  }

  function metricFor(row) {
    if (chartMode.value === 'depth') return row.depth;
    if (chartMode.value === 'children') return row.childCount;
    if (chartMode.value === 'share') {
      return row.sharePercent === null ? 0 : Math.min(100, Math.max(0, row.sharePercent));
    }
    return row.score;
  }

  function updateChartCaption() {
    const labels = {
      icicle: 'Icicle: cell width = share of the parent score. Click a cell to drill in, Escape to go back up',
      tree: 'Explain tree: one row per node, indented by depth. Bar length = score, colour = share of parent',
      score: 'Node scores by traversal order',
      share: 'Share of the parent score by traversal order',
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

    if (chartMode.value === 'icicle') {
      renderIcicleChart(rows);
      return;
    }
    icicleBreadcrumb.hidden = true;
    icicleScroll.hidden = true;
    icicleLegend.hidden = true;
    chart.hidden = false;

    if (chartMode.value === 'tree') {
      renderTreeChart(rows);
      return;
    }

    chart.style.height = '';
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

  function shareColor(row) {
    if (row.sharePercent === null || row.sharePercent === undefined) return 'hsl(200 12% 72%)';
    if (row.shareKind === 'factor') return 'hsl(200 14% 62%)';
    const share = Math.min(1, Math.max(0, row.sharePercent / 100));
    return `hsl(174 62% ${72 - share * 38}%)`;
  }

  function clipText(ctx, text, maxWidth) {
    if (ctx.measureText(text).width <= maxWidth) return text;
    let clipped = text;
    while (clipped.length > 1 && ctx.measureText(`${clipped}\u2026`).width > maxWidth) {
      clipped = clipped.slice(0, -1);
    }
    return `${clipped}\u2026`;
  }

  /**
   * The tree view keeps the parent/child relation the flat bar chart loses:
   * one row per node in preorder, indented by depth, bar length scaled to the
   * largest score in the tree, colour scaled to the node's share of its parent.
   */
  function renderTreeChart(rows) {
    const rowHeight = 25;
    const desiredHeight = Math.max(340, rows.length * rowHeight + 34);
    chart.style.height = `${desiredHeight}px`;
    const { width, height, ctx } = resizeCanvas();
    ctx.clearRect(0, 0, width, height);

    if (!rows.length) {
      chartEmpty.classList.remove('is-hidden');
      return;
    }

    chartEmpty.classList.add('is-hidden');

    const labelWidth = Math.max(104, Math.min(190, width * 0.3));
    const scoreMax = Math.max(1, ...rows.map((row) => Math.abs(row.score)));
    const valueWidth = 62;
    const top = 8;

    rows.forEach((row, index) => {
      const y = top + index * rowHeight;
      const indent = Math.min(row.depth, 10) * 13;

      if (index % 2 === 1) {
        ctx.fillStyle = 'rgba(23, 32, 42, 0.025)';
        ctx.fillRect(0, y, width, rowHeight);
      }

      ctx.font = '11px "SFMono-Regular", Consolas, monospace';
      ctx.fillStyle = '#344255';
      const label = row.path ? `${row.symbol} ${row.path}` : `${row.symbol} root`;
      ctx.fillText(clipText(ctx, label, labelWidth - 6), indent + 4, y + 16);

      const barLeft = indent + labelWidth + 8;
      const available = Math.max(10, width - barLeft - valueWidth - 8);
      const barWidth = Math.max(2, (Math.abs(row.score) / scoreMax) * available);
      ctx.fillStyle = shareColor(row);
      ctx.fillRect(barLeft, y + 7, barWidth, 11);

      ctx.fillStyle = '#5d6978';
      ctx.textAlign = 'right';
      ctx.fillText(numberLabel(row.score), Math.min(width - 4, barLeft + available + valueWidth), y + 16);
      ctx.textAlign = 'left';
    });
  }

  // ---------------------------------------------------------------------------
  // Icicle score tree.
  //
  // DOM buttons rather than canvas/SVG: every cell is focusable, carries its
  // own tooltip and accessible name, and clips its label with CSS. The lib
  // owns the width rules (sum splits exactly, product factors get strips,
  // max/min losers stay visible but uncounted); this layer only paints.
  // Colour is categorical by field/branch on a light tint with dark text, so
  // it never carries the value alone and stays clear of the heatmap's
  // teal-intensity scale. Factor, loser, zero, and negative cells are hatched
  // as well as labelled, because their width is not a contribution share.
  // ---------------------------------------------------------------------------

  const ICICLE_HUES = [174, 212, 262, 32, 338, 96, 196, 286, 52, 150];

  function icicleHue(cell) {
    if (cell.field) {
      let hash = 0;
      for (let i = 0; i < cell.field.length; i += 1) {
        hash = (hash * 31 + cell.field.charCodeAt(i)) >>> 0;
      }
      return ICICLE_HUES[hash % ICICLE_HUES.length];
    }
    return ICICLE_HUES[Math.max(0, cell.branch) % ICICLE_HUES.length];
  }

  function iciclePercent(share) {
    if (share === null || share === undefined || !Number.isFinite(share)) return null;
    return `${Math.round(share * 1000) / 10}%`;
  }

  function icicleMeta(cell) {
    const score = compareNumber(cell.score);
    if (!cell.counted) return `${score} · not counted`;
    if (cell.isFactor || cell.allocation === 'factor-strip' || cell.allocation === 'factor-equal') {
      return `\u00d7${factorLabel(cell.score)}`;
    }
    if (cell.depth === 0) return score;
    const percent = iciclePercent(cell.shareOfParent);
    return percent === null ? score : `${score} · ${percent} of parent`;
  }

  function icicleDetail(cell) {
    const parts = [cell.label, `score ${compareNumber(cell.score)}`];
    if (Math.abs(cell.score - cell.originalScore) > 0.0005) {
      parts.push(`was ${compareNumber(cell.originalScore)} before simulation`);
    }
    if (!cell.counted) {
      parts.push('alternative under max/min: did not count toward the parent');
    } else if (cell.isFactor) {
      parts.push(`factor \u00d7${factorLabel(cell.score)}, not an added part`);
    } else if (cell.depth > 0 && cell.shareOfParent !== null) {
      parts.push(`${iciclePercent(cell.shareOfParent)} of parent`);
    }
    if (cell.childCount) parts.push('activate to drill in');
    if (cell.description) parts.push(cell.description);
    return parts.join(' · ');
  }

  function resetIcicle() {
    icicleRootPath = '';
    icicleSelectedPath = null;
    icicleTableScrollPending = false;
  }

  function renderIcicleChart(rows) {
    const hit = currentPayload && selectedHitIndex >= 0
      ? currentPayload.hits[selectedHitIndex]
      : null;
    chart.hidden = true;

    if (!hit || !hit.hasExplanation || !rows.length
      || typeof buildIcicleLayout !== 'function') {
      icicleBreadcrumb.hidden = true;
      icicleScroll.hidden = true;
      icicleLegend.hidden = true;
      icicleChart.innerHTML = '';
      chartEmpty.classList.remove('is-hidden');
      return;
    }
    chartEmpty.classList.add('is-hidden');

    const result = simulationFor(hit.index);
    const layout = buildIcicleLayout(hit.normalized, {
      rootPath: icicleRootPath,
      nodeScores: result && simulationActive() ? result.nodeScores : null,
    });
    icicleRootPath = layout.rootPath;

    icicleBreadcrumb.hidden = layout.breadcrumb.length < 2;
    icicleBreadcrumb.innerHTML = '';
    layout.breadcrumb.forEach((entry, index) => {
      if (index > 0) {
        const separator = document.createElement('span');
        separator.className = 'icicle-breadcrumb__sep';
        separator.textContent = '\u203a';
        separator.setAttribute('aria-hidden', 'true');
        icicleBreadcrumb.appendChild(separator);
      }
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'icicle-breadcrumb__item';
      button.dataset.path = entry.path;
      button.textContent = `${entry.label} · ${compareNumber(entry.score)}`;
      if (index === layout.breadcrumb.length - 1) {
        button.setAttribute('aria-current', 'true');
        button.disabled = true;
      }
      icicleBreadcrumb.appendChild(button);
    });

    const rowHeight = 46;
    icicleScroll.hidden = false;
    icicleChart.innerHTML = '';
    icicleChart.style.height = `${(layout.maxDepth + 1) * rowHeight}px`;

    const fragment = document.createDocumentFragment();
    layout.cells.forEach((cell) => {
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'icicle-cell';
      button.dataset.path = cell.path;
      button.dataset.childCount = String(cell.childCount);
      button.style.left = `${cell.x * 100}%`;
      button.style.width = `${cell.width * 100}%`;
      button.style.top = `${cell.depth * rowHeight}px`;
      button.style.height = `${rowHeight - 3}px`;
      const lightness = Math.max(76, 90 - cell.depth * 3);
      button.style.backgroundColor = cell.depth === 0
        ? 'hsl(210 24% 90%)'
        : `hsl(${icicleHue(cell)} 58% ${lightness}%)`;
      if (cell.isFactor || cell.allocation === 'factor-strip' || cell.allocation === 'factor-equal') {
        button.classList.add('is-factor');
      }
      if (!cell.counted) button.classList.add('is-loser');
      if (cell.score === 0) button.classList.add('is-zero');
      if (cell.score < 0) button.classList.add('is-negative');
      if (cell.path === icicleSelectedPath) button.classList.add('is-selected');
      button.title = icicleDetail(cell);
      button.setAttribute('aria-label', icicleDetail(cell));

      // Labels follow the cell's share of the chart width. The scroll
      // container keeps a minimum width, so these fractions stay readable
      // on a phone instead of shrinking with the panel.
      if (cell.width >= 0.055) {
        const label = document.createElement('span');
        label.className = 'icicle-cell__label';
        label.textContent = cell.label;
        button.appendChild(label);
      }
      if (cell.width >= 0.11) {
        const meta = document.createElement('span');
        meta.className = 'icicle-cell__meta';
        meta.textContent = icicleMeta(cell);
        button.appendChild(meta);
      }
      fragment.appendChild(button);
    });
    icicleChart.appendChild(fragment);

    const legendParts = [
      'Width splits the parent score; colour groups fields/branches and the numbers carry the value.',
      ...layout.notes,
    ];
    if (simulationActive()) legendParts.push('Values follow the boost simulator.');
    icicleLegend.hidden = false;
    icicleLegend.textContent = legendParts.join(' ');

    if (icicleTableScrollPending && icicleSelectedPath !== null) {
      icicleTableScrollPending = false;
      const row = nodeTable.querySelector(
        `tr[data-path="${icicleSelectedPath.replace(/["\\]/g, '\\$&')}"]`
      );
      if (row && typeof row.scrollIntoView === 'function') {
        row.scrollIntoView({ block: 'nearest' });
      }
    }
  }

  function icicleDrillTo(path, focusRoot) {
    icicleRootPath = path;
    icicleSelectedPath = path;
    icicleTableScrollPending = true;
    renderTable(currentRows);
    renderChart(currentRows);
    if (focusRoot) {
      const rootCell = icicleChart.querySelector(
        `button[data-path="${path.replace(/["\\]/g, '\\$&')}"]`
      );
      if (rootCell) rootCell.focus({ preventScroll: true });
    }
  }


  function renderSelectedHit() {
    const hit = currentPayload && selectedHitIndex >= 0
      ? currentPayload.hits[selectedHitIndex]
      : null;

    if (!hit || !hit.hasExplanation) {
      currentRows = [];
      clearSummary();
      renderInsight(null);
      nodeCaption.textContent = hit ? 'Selected hit does not include _explanation' : 'Select an explained hit to inspect its tree';
      nodeEquation.textContent = '';
      renderTable([]);
      renderChart([]);
      renderHitOverview(currentPayload);
      renderSourceTable();
      renderSourceDetail();
      renderHeatmap();
      return;
    }

    currentRows = displayRows(hit);
    nodeCaption.textContent = simulationActive()
      ? `Preorder traversal for ${hit.indexName} / ${hit.id} \u00b7 simulated scores, originals in parentheses`
      : `Preorder traversal for ${hit.indexName} / ${hit.id}`;
    nodeEquation.textContent = hit.normalized.rootEquation || '';
    renderSummary(hit.normalized, hit);
    renderInsight(hit);
    renderTable(currentRows);
    renderChart(currentRows);
    renderHitOverview(currentPayload);
    renderSourceTable();
    renderSourceDetail();
    renderHeatmap();
  }

  // ---------------------------------------------------------------------------
  // Two-hit comparison.
  // ---------------------------------------------------------------------------

  function explainedHits() {
    if (!currentPayload) return [];
    return currentPayload.hits.filter((hit) => hit.hasExplanation);
  }

  function compareNumber(value) {
    if (!Number.isFinite(value)) return '-';
    if (Math.abs(value) >= 1000) return Math.round(value).toLocaleString();
    return String(Math.round(value * 1000) / 1000);
  }

  function deltaText(delta) {
    if (delta === null || delta === undefined || !Number.isFinite(delta)) return '\u2014';
    if (Math.abs(delta) < 0.0005) return '0';
    const rounded = Math.round(delta * 1000) / 1000;
    return `${rounded > 0 ? '+' : '\u2212'}${Math.abs(rounded)}`;
  }

  function fillComparePicker(select, hits, chosen) {
    select.innerHTML = '';
    const placeholder = document.createElement('option');
    placeholder.value = '';
    placeholder.textContent = hits.length ? 'Choose a hit' : 'No explained hits';
    select.appendChild(placeholder);

    hits.forEach((hit) => {
      const option = document.createElement('option');
      option.value = String(hit.index);
      option.textContent = `${hit.indexName} / ${hit.id} \u00b7 ${compareNumber(hit.rootScore)}`;
      select.appendChild(option);
    });

    select.disabled = hits.length < 2;
    select.value = chosen >= 0 ? String(chosen) : '';
  }

  function compareEmptyRow(text) {
    compareTable.innerHTML = '';
    const tr = document.createElement('tr');
    const td = document.createElement('td');
    td.colSpan = 4;
    td.className = 'empty-cell';
    td.textContent = text;
    tr.appendChild(td);
    compareTable.appendChild(tr);
  }

  function renderCompare() {
    const hits = explainedHits();

    if (!currentPayload || !hits.length) {
      compareCaption.textContent = 'Pick two explained hits to line their clauses up';
      fillComparePicker(compareA, hits, -1);
      fillComparePicker(compareB, hits, -1);
      compareEmptyRow('Two explained hits will compare here.');
      return;
    }

    if (hits.length < 2) {
      compareCaption.textContent = 'A comparison needs two explained hits';
      fillComparePicker(compareA, hits, -1);
      fillComparePicker(compareB, hits, -1);
      compareEmptyRow('This response has one explained hit. Add "explain": true to another hit, or open a response with at least two.');
      return;
    }

    if (!currentPayload.hits[compareAIndex] || !currentPayload.hits[compareAIndex].hasExplanation) {
      compareAIndex = hits[0].index;
    }
    if (!currentPayload.hits[compareBIndex] || !currentPayload.hits[compareBIndex].hasExplanation) {
      compareBIndex = (hits.find((hit) => hit.index !== compareAIndex) || hits[1]).index;
    }

    fillComparePicker(compareA, hits, compareAIndex);
    fillComparePicker(compareB, hits, compareBIndex);

    const hitA = currentPayload.hits[compareAIndex];
    const hitB = currentPayload.hits[compareBIndex];
    const comparison = typeof compareHits === 'function' ? compareHits(hitA, hitB) : null;

    if (!comparison) {
      compareCaption.textContent = 'These hits cannot be compared';
      compareEmptyRow('Pick two hits with an explain tree.');
      return;
    }

    const sameHit = hitA.index === hitB.index;
    compareCaption.textContent = sameHit
      ? `Same hit on both sides: ${hitA.id}. Pick another hit for B to see what differs.`
      : `${hitA.indexName} / ${hitA.id} vs ${hitB.indexName} / ${hitB.id} \u00b7 ${comparison.rows.length} clause${comparison.rows.length === 1 ? '' : 's'}${comparison.onlyA ? `, ${comparison.onlyA} only in A` : ''}${comparison.onlyB ? `, ${comparison.onlyB} only in B` : ''}`;

    compareTable.innerHTML = '';
    const fragment = document.createDocumentFragment();

    comparison.rows.forEach((row) => {
      const tr = document.createElement('tr');
      tr.className = row.multiplier ? 'is-multiplier' : '';

      const label = document.createElement('td');
      label.textContent = row.label;
      if (row.multiplier) label.title = 'A multiplier, not an added score.';

      const a = document.createElement('td');
      a.textContent = row.a === null ? '\u2014' : compareNumber(row.a);

      const b = document.createElement('td');
      b.textContent = row.b === null ? '\u2014' : compareNumber(row.b);

      const delta = document.createElement('td');
      delta.className = 'compare-delta';
      delta.textContent = deltaText(row.delta);
      if (row.delta !== null && Number.isFinite(row.delta)) {
        if (row.delta > 0.0005) delta.classList.add('is-up');
        else if (row.delta < -0.0005) delta.classList.add('is-down');
      }

      tr.appendChild(label);
      tr.appendChild(a);
      tr.appendChild(b);
      tr.appendChild(delta);
      fragment.appendChild(tr);
    });

    const total = document.createElement('tr');
    total.className = 'compare-total';
    total.innerHTML = '<td>Total root score</td><td></td><td></td><td class="compare-delta"></td>';
    total.children[1].textContent = compareNumber(comparison.total.a);
    total.children[2].textContent = compareNumber(comparison.total.b);
    total.children[3].textContent = deltaText(comparison.total.delta);
    if (comparison.total.delta > 0.0005) total.children[3].classList.add('is-up');
    else if (comparison.total.delta < -0.0005) total.children[3].classList.add('is-down');
    fragment.appendChild(total);

    compareTable.appendChild(fragment);
  }

// Response metadata strip: took / total / shards / timed_out used to be
  // dropped, so a partial shard failure looked like "few results". Shard
  // failures and timeouts render as warnings; inputs without response
  // metadata (_explain, single hit, bare explain) hide the strip entirely.
  function metaItems(meta, responseIndex) {
    const items = [];
    if (responseIndex !== null && responseIndex !== undefined) {
      items.push({ label: `response ${responseIndex + 1}`, value: '', badge: true });
    }
    if (meta.took !== null) items.push({ label: 'took', value: `${meta.took.toLocaleString()} ms` });
    if (meta.totalHits) {
      const relation = meta.totalHits.relation === 'gte' ? '≥ ' : '';
      items.push({
        label: 'total hits',
        value: `${relation}${meta.totalHits.value.toLocaleString()}`
          + (meta.returnedHits !== null ? ` (${meta.returnedHits} returned)` : ''),
      });
    }
    if (meta.maxScore !== null) items.push({ label: 'max_score', value: numberLabel(meta.maxScore) });
    if (meta.shards) {
      const s = meta.shards;
      const parts = [`${s.successful}/${s.total} successful`];
      if (s.skipped) parts.push(`${s.skipped} skipped`);
      if (s.failed) parts.push(`${s.failed} failed`);
      items.push({
        label: 'shards', value: parts.join(', '), warn: s.failed > 0,
      });
    }
    if (meta.timedOut) items.push({ label: 'timed_out', value: 'true', warn: true });
    return items;
  }

  function renderMetaStrip() {
    const entries = [];
    if (currentPayload && currentPayload.meta) {
      entries.push({ meta: currentPayload.meta, responseIndex: null });
    }
    if (currentPayload && Array.isArray(currentPayload.responseMetas)) {
      currentPayload.responseMetas.forEach((entry) => entries.push(entry));
    }
    metaStrip.innerHTML = '';
    metaStrip.hidden = entries.length === 0;
    entries.forEach((entry) => {
      metaItems(entry.meta, entry.responseIndex).forEach((item) => {
        const span = document.createElement('span');
        span.className = 'meta-strip__item'
          + (item.warn ? ' is-warn' : '') + (item.badge ? ' is-badge' : '');
        if (item.badge) {
          span.textContent = item.label;
        } else {
          const label = document.createElement('span');
          label.className = 'meta-strip__label';
          label.textContent = item.label;
          span.appendChild(label);
          span.appendChild(document.createTextNode(` ${item.value}`));
        }
        metaStrip.appendChild(span);
      });
    });
  }

  function aggCellText(value) {
    if (value === null || value === undefined) return '—';
    if (typeof value === 'number') return numberLabel(value);
    if (typeof value === 'boolean') return value ? 'true' : 'false';
    return String(value);
  }

  // Aggregation tables sit after the Source Table when hits exist (documents
  // stay the core view) and move in front of it for size:0 responses, where
  // aggregations are the whole answer and an empty Source Table would lead.
  function renderAggregations() {
    const tables = currentPayload && Array.isArray(currentPayload.aggregationTables)
      ? currentPayload.aggregationTables : [];
    aggregationPanel.hidden = tables.length === 0;
    aggregationTablesEl.innerHTML = '';
    if (!tables.length) return;
    if (currentPayload.hits.length === 0) sourcePanel.before(aggregationPanel);
    else sourcePanel.after(aggregationPanel);
    const bucketRows = tables.reduce((sum, table) => sum + table.rows.length, 0);
    aggregationCaption.textContent = `${tables.length} aggregation table${tables.length === 1 ? '' : 's'}`
      + ` · ${bucketRows} row${bucketRows === 1 ? '' : 's'}`
      + (currentPayload.kind === 'msearch-response' ? ' · tagged by _msearch response' : '');

    tables.forEach((table, tableIndex) => {
      const block = document.createElement('div');
      block.className = 'aggregation-block';
      const heading = document.createElement('h3');
      heading.className = 'aggregation-heading';
      const title = document.createElement('span');
      title.textContent = table.kind === 'metrics' ? 'Metrics' : table.path;
      heading.appendChild(title);
      if (table.responseIndex !== null && table.responseIndex !== undefined) {
        const badge = document.createElement('span');
        badge.className = 'aggregation-badge';
        badge.textContent = `response ${table.responseIndex + 1}`;
        heading.appendChild(badge);
      }
      const count = document.createElement('span');
      count.className = 'aggregation-count';
      count.textContent = `${table.rows.length} row${table.rows.length === 1 ? '' : 's'}`;
      heading.appendChild(count);
      block.appendChild(heading);
      if (table.notes.length) {
        const note = document.createElement('p');
        note.className = 'aggregation-note';
        note.textContent = table.notes.join(' · ');
        block.appendChild(note);
      }

      const wrap = document.createElement('div');
      wrap.className = 'table-wrap aggregation-wrap';
      const el = document.createElement('table');
      el.className = 'aggregation-table';
      const thead = document.createElement('thead');
      const headRow = document.createElement('tr');
      table.columns.forEach((col) => {
        const th = document.createElement('th');
        th.scope = 'col';
        th.textContent = col;
        if (table.rows.some((row) => typeof row[col] === 'number')) th.className = 'is-numeric';
        headRow.appendChild(th);
      });
      thead.appendChild(headRow);
      el.appendChild(thead);

      const expanded = expandedAggTables.has(tableIndex);
      const windowed = limitRows(table.rows, expanded ? null : ROW_PAGE_SIZE);
      const tbody = document.createElement('tbody');
      windowed.rows.forEach((row) => {
        const tr = document.createElement('tr');
        table.columns.forEach((col) => {
          const td = document.createElement('td');
          const value = row[col];
          td.textContent = aggCellText(value);
          if (typeof value === 'number') td.classList.add('is-numeric');
          if (value === null || value === undefined) td.classList.add('is-absent');
          if (col === 'doc_count' && typeof value === 'number' && table.maxDocCount > 0) {
            td.classList.add('aggregation-doc-count');
            const bar = document.createElement('span');
            bar.className = 'aggregation-bar';
            bar.style.width = `${Math.max(2, Math.round((value / table.maxDocCount) * 100))}%`;
            td.appendChild(bar);
          }
          tr.appendChild(td);
        });
        tbody.appendChild(tr);
      });
      el.appendChild(tbody);
      wrap.appendChild(el);
      block.appendChild(wrap);

      if (windowed.hasMore) {
        const more = document.createElement('div');
        more.className = 'aggregation-more';
        const text = document.createElement('span');
        text.textContent = `Showing ${windowed.shown} of ${windowed.total} rows; ${windowed.hidden} more not rendered yet.`;
        const button = document.createElement('button');
        button.type = 'button';
        button.className = 'secondary';
        button.textContent = `Show all ${windowed.total} rows`;
        button.addEventListener('click', () => {
          expandedAggTables.add(tableIndex);
          renderAggregations();
        });
        more.appendChild(text);
        more.appendChild(button);
        block.appendChild(more);
      }
      aggregationTablesEl.appendChild(block);
    });
  }

  function selectHit(index) {
    if (!currentPayload || !currentPayload.hits[index]) return;
    if (index !== selectedHitIndex) resetIcicle();
    selectedHitIndex = index;
    renderSelectedHit();
  }

  function clearVisuals() {
    resetIcicle();
    currentRows = [];
    currentPayload = null;
    selectedHitIndex = -1;
    overviewCaption.textContent = 'Parsed hits from the response';
    nodeCaption.textContent = 'Select an explained hit to inspect its tree';
    nodeEquation.textContent = '';
    clearSummary();
    renderInsight(null);
    renderHitOverview(null);
    renderTable([]);
    renderChart([]);
    compareAIndex = -1;
    compareBIndex = -1;
    renderCompare();
    boostFields = [];
    boostValues = {};
    simulation = null;
    simulatorFields.innerHTML = '';
    simulatorPanel.hidden = true;
    simulatorReset.disabled = true;
    setupSourceView();
    overviewRowLimit = ROW_PAGE_SIZE;
    expandedAggTables = new Set();
    renderMetaStrip();
    renderAggregations();
    renderSourceTable();
    renderSourceDetail();
    renderHeatmap();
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

  function minifiedInput() {
    const raw = input.value.trim();
    if (!raw) return '';
    try {
      return JSON.stringify(readInput(raw).raw);
    } catch (error) {
      return raw;
    }
  }

  function shareText() {
    const raw = input.value.trim();
    if (!raw) return '';
    try {
      return buildShareText(readInput(raw).raw, { includeSource: includeSource.checked });
    } catch (error) {
      // Unparseable input gets no share link at all. Falling back to the raw
      // paste would put document _source into the URL even with the include
      // box unticked, because stripping needs the parsed shape.
      return '';
    }
  }

  function setShareStatus(text, warning) {
    shareStatus.textContent = text;
    shareStatus.classList.toggle('is-warning', !!warning);
  }

  function setCopyLinkState(enabled) {
    copyLink.disabled = !enabled;
    copyLink.textContent = enabled ? 'Copy Share Link' : 'Link too long';
  }

  function encodeState() {
    const state = {
      v: 2,
      text: shareText(),
      mode: chartMode.value,
      source: includeSource.checked,
    };
    return toBase64Url(JSON.stringify(state));
  }

  function decodeState(hash) {
    if (!hash.startsWith('#state=')) return null;
    return JSON.parse(fromBase64Url(hash.slice(7)));
  }

  function updateShareUrl() {
    const url = new URL(window.location.href);
    // State lives only in the # fragment, which is never sent to a server.
    // Drop any query string we arrived with so nothing rides along in the
    // part of the URL that would be sent.
    url.search = '';
    const text = shareText();

    if (!text) {
      url.hash = '';
      shareUrl.value = '';
      setShareStatus('');
      setCopyLinkState(true);
      history.replaceState(null, '', url.href);
      return;
    }

    const candidate = new URL(window.location.href);
    candidate.search = '';
    candidate.hash = `state=${encodeState()}`;
    const length = candidate.href.length;

    if (length > MAX_SHARE_URL) {
      url.hash = '';
      shareUrl.value = '';
      setCopyLinkState(false);
      setShareStatus(
        `This response makes a ${length.toLocaleString()}-character link; links are limited to ${MAX_SHARE_URL.toLocaleString()}. `
        + (includeSource.checked
          ? 'Untick "Include document _source" to shrink it, or use Copy JSON / Download JSON instead.'
          : 'Use Copy JSON or Download JSON to hand it over instead.'),
        true
      );
      history.replaceState(null, '', url.href);
      return;
    }

    setCopyLinkState(true);
    shareUrl.value = candidate.href;
    const longNote = length > LONG_SHARE_URL
      ? ` Long link: some messengers and mail clients truncate past ${LONG_SHARE_URL.toLocaleString()} characters.`
      : '';
    setShareStatus(
      includeSource.checked
        ? `Link: ${length.toLocaleString()} characters, document _source included \u2014 anyone with this link can read the documents.${longNote}`
        : `Link: ${length.toLocaleString()} characters, document _source left out.${longNote}`,
      includeSource.checked || length > LONG_SHARE_URL
    );
    history.replaceState(null, '', candidate.href);
  }

  function parseAndRender() {
    const text = input.value.trim();
    if (!suppressShareWrite) updateShareUrl();

    if (!text) {
      inputStatus.textContent = 'Waiting for input';
      setMessage('', '');
      clearVisuals();
      return;
    }

    try {
      const parsed = readInput(text);
      const payload = normalizeExplainPayload(parsed.raw);
      currentPayload = payload;
      resetIcicle();
      selectedHitIndex = payload.selectedIndex;
      inputStatus.textContent = payload.kind === 'search-response'
        ? 'Parsed search response'
        : payload.kind === 'msearch-response'
          ? 'Parsed _msearch response'
          : payload.kind === 'explain-response'
            ? 'Parsed _explain response'
            : payload.kind === 'single-hit'
              ? 'Parsed single hit'
              : 'Parsed bare explain object';
      const explainedCount = payload.hits.filter((hit) => hit.hasExplanation).length;
      const failedCount = Array.isArray(payload.failedResponses) ? payload.failedResponses.length : 0;
      const aggCount = Array.isArray(payload.aggregationTables)
        ? payload.aggregationTables.length : 0;
      if (payload.hits.length > 0 && explainedCount === 0 && aggCount === 0) {
        setNoExplainGuidance(payload.hits.length);
      } else {
        const noteText = parseNoteText(parsed.notes);
        const failedText = failedCount
          ? `${failedCount} of ${payload.responseCount} _msearch responses failed and ${failedCount === 1 ? 'was' : 'were'} skipped.`
          : '';
        const aggText = aggCount
          ? ` ${aggCount} aggregation table${aggCount === 1 ? '' : 's'} rendered.`
          : '';
        const summaryText = `Rendered ${payload.hits.length} hit${payload.hits.length === 1 ? '' : 's'} with ${explainedCount} explanation${explainedCount === 1 ? '' : 's'}.`
          + aggText + (failedText ? ` ${failedText}` : '');
        setMessage(
          noteText ? `${summaryText} (${noteText})` : summaryText,
          failedCount ? 'warn' : 'ok'
        );
      }
      setupSourceView();
      overviewRowLimit = ROW_PAGE_SIZE;
      expandedAggTables = new Set();
      renderMetaStrip();
      renderAggregations();
      setupSimulator(payload);
      renderSelectedHit();
      compareAIndex = -1;
      compareBIndex = -1;
      renderCompare();
    } catch (error) {
      inputStatus.textContent = 'Input needs attention';
      if (error && error.name === 'ParseInputError') {
        setMessage(parseErrorText(error), 'error');
      } else {
        const prefix = error instanceof SyntaxError ? 'Invalid JSON' : 'Malformed payload';
        setMessage(`${prefix}: ${error.message}`, 'error');
      }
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
        loadStarterSample();
        return;
      }

      input.value = typeof state.text === 'string' ? state.text : '';
      if (['icicle', 'tree', 'score', 'share', 'depth', 'children'].includes(state.mode)) {
        chartMode.value = state.mode;
      }
      includeSource.checked = state.source === true;
      const matching = findMatchingSample(input.value);
      sampleSelect.value = matching ? matching.id : '';
      updateSampleDescription(matching);
      parseAndRender();
    } catch (error) {
      inputStatus.textContent = 'Share link could not be restored';
      setMessage('Malformed share link: the encoded state could not be read.', 'error');
      updateShareUrl();
    }
  }

  function populateSamples() {
    const list = samples();

    if (!list.length) {
      sampleSelect.disabled = true;
      return;
    }

    const groups = new Map();
    list.forEach((sample) => {
      const name = sample.group || 'Samples';
      if (!groups.has(name)) groups.set(name, []);
      groups.get(name).push(sample);
    });

    groups.forEach((entries, name) => {
      const optgroup = document.createElement('optgroup');
      optgroup.label = name;
      entries.forEach((sample) => {
        const option = document.createElement('option');
        option.value = sample.id;
        option.textContent = sample.label;
        if (sample.description) option.title = sample.description;
        optgroup.appendChild(option);
      });
      sampleSelect.appendChild(optgroup);
    });
  }

  function updateSampleDescription(sample) {
    sampleDescription.textContent = sample && sample.description ? sample.description : '';
  }

  /**
   * Load a sample into the textarea and render it. The starter load keeps the
   * address bar clean: a first visit should see a working example, not mint a
   * share URL for it before the visitor has touched anything.
   */
  function applySample(sample, options) {
    const isStarter = !!(options && options.starter);
    input.value = JSON.stringify(sample.payload, null, 2);
    sampleSelect.value = sample.id;
    updateSampleDescription(sample);

    suppressShareWrite = isStarter;
    parseAndRender();
    suppressShareWrite = false;

    if (isStarter) {
      inputStatus.textContent = 'Starter sample loaded';
    }
    input.setSelectionRange(0, 0);
    input.scrollTop = 0;
    if (!isStarter) input.focus();
  }

  function findMatchingSample(text) {
    let parsed;
    try {
      parsed = readInput(text).raw;
    } catch (error) {
      return null;
    }
    const key = JSON.stringify(parsed);
    return samples().find((sample) => JSON.stringify(sample.payload) === key) || null;
  }

  function loadStarterSample() {
    if (input.value.trim()) {
      updateShareUrl();
      return;
    }

    const list = samples();
    if (!list.length) {
      updateShareUrl();
      return;
    }

    applySample(list[0], { starter: true });
  }

  input.addEventListener('input', scheduleParse);
  chartMode.addEventListener('change', () => {
    renderChart(currentRows);
    updateShareUrl();
  });
  window.addEventListener('resize', () => renderChart(currentRows));
  window.addEventListener('hashchange', restoreState);

  simulatorReset.addEventListener('click', () => {
    boostFields.forEach((entry) => {
      boostValues[entry.field] = entry.currentBoost;
    });
    buildSimulatorControls();
    refreshSimulation();
    renderSelectedHit();
  });

  compareA.addEventListener('change', () => {
    const value = Number(compareA.value);
    if (!Number.isFinite(value) || compareA.value === '') return;
    compareAIndex = value;
    renderCompare();
  });

  compareB.addEventListener('change', () => {
    const value = Number(compareB.value);
    if (!Number.isFinite(value) || compareB.value === '') return;
    compareBIndex = value;
    renderCompare();
  });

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

  overviewShowMore.addEventListener('click', () => {
    overviewRowLimit += ROW_PAGE_SIZE;
    renderHitOverview(currentPayload);
  });

  overviewShowAll.addEventListener('click', () => {
    overviewRowLimit = Infinity;
    renderHitOverview(currentPayload);
  });

  heatmapBody.addEventListener('click', (event) => {
    const row = event.target.closest('tr[data-hit-index]');
    if (row) selectHit(Number(row.dataset.hitIndex));
  });

  heatmapBody.addEventListener('keydown', (event) => {
    if (event.key !== 'Enter' && event.key !== ' ') return;
    const row = event.target.closest('tr[data-hit-index]');
    if (!row) return;
    event.preventDefault();
    selectHit(Number(row.dataset.hitIndex));
  });

  sourceFilterInput.addEventListener('input', () => {
    sourceFilter = sourceFilterInput.value;
    sourceRowLimit = SOURCE_ROW_PAGE_SIZE;
    renderSourceTable();
  });

  sourceShowMore.addEventListener('click', () => {
    sourceRowLimit += SOURCE_ROW_PAGE_SIZE;
    renderSourceTable();
  });

  sourceShowAll.addEventListener('click', () => {
    sourceRowLimit = Infinity;
    renderSourceTable();
  });

  sourceColumnsToggle.addEventListener('click', () => {
    const open = sourceColumnsPanel.hidden;
    sourceColumnsPanel.hidden = !open;
    sourceColumnsToggle.setAttribute('aria-expanded', open ? 'true' : 'false');
  });

  sourceColumnsPanel.addEventListener('change', (event) => {
    const checkbox = event.target.closest('input[data-source-column]');
    if (!checkbox) return;
    if (checkbox.checked) sourceHiddenColumns.delete(checkbox.dataset.sourceColumn);
    else sourceHiddenColumns.add(checkbox.dataset.sourceColumn);
    renderSourceTable();
  });

  sourceViewReset.addEventListener('click', () => {
    setupSourceView();
    renderSourceTable();
  });

  sourceHead.addEventListener('click', (event) => {
    const inspect = event.target.closest('button[data-source-inspect]');
    if (inspect) {
      const path = inspect.dataset.sourceInspect;
      inspectedSourceColumn = inspectedSourceColumn === path ? null : path;
      renderSourceTable();
      const restored = sourceHead.querySelector(
        `button[data-source-inspect="${path.replace(/["\\]/g, '\\$&')}"]`
      );
      if (restored) restored.focus({ preventScroll: true });
      return;
    }
    const button = event.target.closest('button[data-source-sort]');
    if (!button) return;
    const path = button.dataset.sourceSort;
    if (!sourceSort || sourceSort.path !== path) {
      sourceSort = { path, direction: 'asc' };
    } else if (sourceSort.direction === 'asc') {
      sourceSort = { path, direction: 'desc' };
    } else {
      sourceSort = null;
    }
    sourceRowLimit = SOURCE_ROW_PAGE_SIZE;
    renderSourceTable();
    const restored = sourceHead.querySelector(
      `button[data-source-sort="${path.replace(/["\\]/g, '\\$&')}"]`
    );
    if (restored) restored.focus({ preventScroll: true });
  });

  sourceDistributionPanel.addEventListener('click', (event) => {
    if (!event.target.closest('button[data-distribution-close]')) return;
    const path = inspectedSourceColumn;
    inspectedSourceColumn = null;
    renderSourceTable();
    if (path !== null) {
      const restored = sourceHead.querySelector(
        `button[data-source-inspect="${String(path).replace(/["\\]/g, '\\$&')}"]`
      );
      if (restored) restored.focus({ preventScroll: true });
    }
  });

  sourceBody.addEventListener('click', (event) => {
    const toggle = event.target.closest('button[data-source-cell]');
    if (toggle) {
      const key = toggle.dataset.sourceCell;
      if (sourceExpandedCells.has(key)) sourceExpandedCells.delete(key);
      else sourceExpandedCells.add(key);
      renderSourceTable();
      renderSourceDetail();
      const restored = sourceBody.querySelector(
        `button[data-source-cell="${key.replace(/["\\]/g, '\\$&')}"]`
      );
      if (restored) restored.focus({ preventScroll: true });
      return;
    }
    const row = event.target.closest('tr[data-hit-index]');
    if (row) selectHit(Number(row.dataset.hitIndex));
  });

  sourceDetailBody.addEventListener('click', (event) => {
    const toggle = event.target.closest('button[data-source-cell]');
    if (!toggle) return;
    const key = toggle.dataset.sourceCell;
    if (sourceExpandedCells.has(key)) sourceExpandedCells.delete(key);
    else sourceExpandedCells.add(key);
    renderSourceTable();
    renderSourceDetail();
    const restored = sourceDetailBody.querySelector(
      `button[data-source-cell="${key.replace(/["\\]/g, '\\$&')}"]`
    );
    if (restored) restored.focus({ preventScroll: true });
  });

  sourceBody.addEventListener('keydown', (event) => {
    if (event.key !== 'Enter' && event.key !== ' ') return;
    if (event.target.closest('button[data-source-cell]')) return;
    const row = event.target.closest('tr[data-hit-index]');
    if (!row) return;
    event.preventDefault();
    selectHit(Number(row.dataset.hitIndex));
  });

  icicleChart.addEventListener('click', (event) => {
    const cell = event.target.closest('button[data-path]');
    if (!cell) return;
    // Keyboard activation reports detail 0; keep focus on the new root cell
    // so tabbing continues inside the drilled subtree.
    const keyboard = event.detail === 0;
    if (Number(cell.dataset.childCount) > 0 && cell.dataset.path !== icicleRootPath) {
      icicleDrillTo(cell.dataset.path, keyboard);
    } else {
      icicleSelectedPath = cell.dataset.path;
      icicleTableScrollPending = true;
      renderTable(currentRows);
      renderChart(currentRows);
      if (keyboard) {
        const selected = icicleChart.querySelector(
          `button[data-path="${cell.dataset.path.replace(/["\\]/g, '\\$&')}"]`
        );
        if (selected) selected.focus({ preventScroll: true });
      }
    }
  });

  icicleChart.addEventListener('keydown', (event) => {
    if (event.key !== 'Escape' || !icicleRootPath) return;
    event.preventDefault();
    const parentPath = icicleRootPath.includes('.')
      ? icicleRootPath.slice(0, icicleRootPath.lastIndexOf('.'))
      : '';
    icicleDrillTo(parentPath, true);
  });

  icicleBreadcrumb.addEventListener('click', (event) => {
    const item = event.target.closest('button[data-path]');
    if (item && !item.disabled) icicleDrillTo(item.dataset.path, event.detail === 0);
  });

  function selectNodeRow(row) {
    icicleSelectedPath = row.dataset.path;
    nodeTable.querySelectorAll('tr.is-icicle-selected').forEach((entry) => {
      entry.classList.remove('is-icicle-selected');
    });
    row.classList.add('is-icicle-selected');
    if (chartMode.value === 'icicle') renderChart(currentRows);
  }

  nodeTable.addEventListener('click', (event) => {
    const row = event.target.closest('tr[data-path]');
    if (row) selectNodeRow(row);
  });

  nodeTable.addEventListener('keydown', (event) => {
    if (event.key !== 'Enter' && event.key !== ' ') return;
    const row = event.target.closest('tr[data-path]');
    if (!row) return;
    event.preventDefault();
    selectNodeRow(row);
  });

  copyLink.addEventListener('click', async () => {
    updateShareUrl();
    if (copyLink.disabled) return;
    shareUrl.select();
    try {
      await navigator.clipboard.writeText(shareUrl.value);
      copyLink.textContent = 'Copied';
      window.setTimeout(() => {
        copyLink.textContent = copyLink.disabled ? 'Link too long' : 'Copy Share Link';
      }, 1200);
    } catch (error) {
      document.execCommand('copy');
    }
  });

  includeSource.addEventListener('change', updateShareUrl);

  copyJson.addEventListener('click', async () => {
    const text = minifiedInput();
    if (!text) return;
    try {
      await navigator.clipboard.writeText(text);
      copyJson.textContent = 'Copied';
      window.setTimeout(() => {
        copyJson.textContent = 'Copy JSON';
      }, 1200);
    } catch (error) {
      input.focus();
      input.select();
      document.execCommand('copy');
    }
  });

  downloadJson.addEventListener('click', () => {
    const text = minifiedInput();
    if (!text) return;
    const blob = new Blob([text], { type: 'application/json' });
    const href = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = href;
    link.download = 'es-explain-response.json';
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(href);
  });

  sampleSelect.addEventListener('change', () => {
    const selected = samples().find((sample) => sample.id === sampleSelect.value);
    if (!selected) {
      updateSampleDescription(null);
      return;
    }
    applySample(selected);
  });

  if (typeof normalizeExplainPayload !== 'function' || typeof parseExplainInput !== 'function') {
    inputStatus.textContent = 'Normalizer failed to load';
    setMessage('The explain normalizer could not be loaded. Reload the page.', 'error');
    return;
  }

  populateSamples();
  restoreState();
})();
