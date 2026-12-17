# ES Explainer

**Read an Elasticsearch search response as a table, and its `explain` trees without a cluster, a proxy, or a CORS setting.** Paste the JSON you already have: the hits' `_source` documents line up as columns you can sort, filter, and hide, and below the table you can see which clauses produced each hit's score, how each node contributes to its parent, and the equation behind every step.

[**Open ES Explainer →**](https://jihogrammer.github.io/es-explainer/)

![ES Explainer showing a starter search response, the tree chart, and the node table with share and equation columns](docs/screenshot.jpg)

## Why

A search response is two things at once: the documents that came back, and — with `explain=true` — a tree of scores as flat text explaining why. Reading raw `_source` JSON hit by hit to compare documents is slow, and reading 50 lines of `sum of:` / `idf` / `tfNorm` to find out why document A outranks document B is slower. Existing tools either need cluster access (and CORS opened to the browser) or only format the text. ES Explainer works on a pasted response: documents become a table first, then the explain tree renders under it with an equation per node.

It is **not** a query runner. It never calls your cluster, holds no credentials, and sends nothing to a server — every byte stays in the browser tab.

## What it shows

- **Source Table** — the core view, directly under the input: one row per hit, one column per `_source` field, with nested objects flattened into dot-path columns (`author.name`) and fields only some documents carry lined up as columns with absent cells (hatched `—`, distinct from an explicit `null` badge). Rank, `_id`, and `_score` stay pinned while document fields scroll sideways — on phones too, where the pinned block shrinks so the first field column still peeks in. Numbers right-align, booleans and nulls are badges, long strings ellipsize with the full value on hover, scalar arrays read inline, and object arrays expand their JSON in the cell. **Columns** hides or shows fields (columns past the first 50 start hidden but can be switched on), header clicks sort ascending/descending/off with nulls and absent fields always last, and **Filter** finds rows by any field value, `_id`, or index. Only the first 100 rows render up front (filtering and sorting still cover every hit); **Show 100 more rows** / **Show all rows** reveal the rest. The small **▦** button beside a column header opens its **distribution inspector** without disturbing the header-click sort: numeric fields get min/median/mean/max and a histogram, categorical and boolean fields get value counts, ISO date fields (when many distinct) get a date histogram, and scalar arrays count rows carrying each element — always with present/absent/null and distinct counts, and always comparing the **top 10 rows in current table order against the rest** (dark vs light bar segments, shares of segment rows), so "are the top results all one category?" or "do only high-view documents rank?" reads off one panel instead of sorting the rank order away. Statistics cover every filtered row, not just the rendered 100, and the panel states its basis — response, simulated-rank, or sorted order, plus any active filter; sorting by the inspected column itself is flagged, since top-vs-rest then reflects the sort. That view state is ephemeral and deliberately stays out of share links. A response without `_source` gets guidance instead of an empty panel.
- **Response metadata + Aggregations** — a strip under the input shows `took`, total hits (with `≥` when the relation is `gte`, plus how many were returned), `max_score`, and shard counts; failed shards and `timed_out` render as warnings instead of silently looking like few results, and inputs without response metadata (`_explain`, single hit, bare explain) hide the strip. Aggregations render as one table per aggregation: bucket key (`key_as_string` preferred), `doc_count` with a share bar, range `from`/`to`, and metric sub-aggregations as columns; nested bucket aggregations get their own table with ancestor keys as leading columns, top-level metrics (avg/sum/stats/percentiles/cardinality/…) collect into a metric/value table, single-bucket aggregations (filter/global/nested) render as one row, and `sum_other_doc_count` / `doc_count_error_upper_bound` are noted, not dropped. A `size: 0` aggregation-only response leads with these tables instead of an empty screen; with hits present they sit after the Source Table. `_msearch` aggregations and metadata keep their response number. Bucket tables render the first 100 rows with **Show all** for the rest. Aggregations travel in share links like the rest of the response; document `_source` inside `top_hits` is still stripped by default.
- **Selected Document** — the selected hit's full `_source` as a field/value table under the Source Table, indented by nesting depth, with the same badges and in-cell JSON expansion. Selecting a row anywhere — Source Table, Hit Overview, heatmap — moves this panel and the explain views to the same hit.
- **Hit overview** — every hit with its score, explained score, node count, and max depth; pick one to inspect. Like the Source Table, only the first 100 rows render up front (simulated re-ranking still covers every hit), with **Show 100 more rows** / **Show all rows** to reveal the rest; the two tables keep independent row windows. On phones each row becomes a card — rank (with ▲▼ movement), document `_id`, and simulated score (with Δ and †) on the first line, then the root description, `_index` / `_score` / root score as labelled values, and node-count / depth badges — so it reads at 375px with no sideways scrolling, and tapping a card still selects that hit everywhere else.
- **Cause summary** — a one-line badge above the results naming the clause that carried the hit (`BM25 · title — 88.6% of 8.884`), how many filters scored 0, and the multipliers applied (`boost · title ×3`). It stays quiet about what did not happen: no filters and no multipliers are left out. For a single-document `_explain` response it leads with a **Matched** / **Not matched** badge, and when the document did not match it spells out the root description (`No matching clause`) next to it.
- **Node table** — path, depth, score, **share of the parent score**, symbolic equation, description, child count. Hover a share to see the child/parent numbers and what the parent operator means. On phones each row becomes a card — path and score on the first line, then description, share bar, equation, and depth/children badges, indented by depth — so it reads at 375px with no sideways scrolling, and tapping a card still selects that node in the icicle.
- **Icicle score tree** — the default chart: the selected hit's explain tree as stacked cells, root on top, each cell's width its share of the parent score, so the clause that dominates the hit is the widest cell on the page. Width follows the parent operator, because explain scores are not all additive: `sum of:` children split the width exactly, product multipliers (boost, decay, field value factor) get a fixed hatched strip instead of a fake contribution share, `idf × tfNorm` splits equally with the factor values in the labels, and `max of:` / `min of:` keep the losing alternatives visible as muted "not counted" strips. Zero-score filters keep a thin marker so they stay clickable, and every departure from "width = share" is stated in the legend under the chart. Click a cell to drill into that subtree (breadcrumb and Escape go back up), and the node table row for the clicked cell is highlighted. It follows the boost simulator, so dragging a slider visibly fattens or collapses a clause. The older indented **Tree rows** view stays available in the chart mode menu for exact per-node auditing, alongside flat score, share, depth and child-count modes.
- **Equations** — `sum of:` → `+`, `product of:` → `*`, `max of:` → `max(...)`, with `BM25`, `idf`, `tfNorm` leaves carrying their `computed as ...` formulas.
- **Boost simulator** — one slider per field in the response. Move it and every hit's score and rank recompute from the explain trees already on the page, with the original score kept next to the simulated one. A boost-only change does not move idf or tfNorm, so the recomputed scores are exact, not estimates; the one limit is that only documents already in the response can be re-ranked, so nothing outside it can enter. Hits containing `function_score`, `script_score`, or `dis_max`, and hits without an explanation, are marked † because their simulated scores are approximate.
- **Clause heatmap** — every hit as a row, every clause as a column, matched across hits by field and term. Colour is scaled to the largest clause score in the response (square-root scaled, so mid-sized contributions stay distinguishable), and each cell also prints its score and share of the hit total, so the pattern never rests on colour alone: a dark title column over the top hits fading into a body column below is visible at a glance. Absent clauses show `—`, zero-score filter clauses are omitted and counted, and past eight clauses the smaller ones fold into an **Other** column. The heatmap follows the boost simulator — drag a slider and cell values, colours, and row order move with the simulated ranking — and clicking a row selects that hit everywhere else.
- **Hit compare** — pick Hit A and Hit B and see each clause's score side by side with `Δ (B − A)`, ordered by how much it moves the score apart. Clauses are matched by field and term, so `title:elasticsearch` lines up across hits even when one hit has clauses the other lacks; a clause found on one side only stays visible with `—` on the other. Works without sideways scrolling down to 375px.
- **Samples** — quick scenarios (title boost, must vs filter, function_score, multi-hit, partial responses) plus a fixture corpus, realistic `_source` documents for the Source Table (nested fields, scalar/object arrays, union columns) and wide 30-field documents for the column controls, matched / not-matched `_explain` examples, an `_msearch` response with a failed sub-request, a no-explain response showing the guidance state, and a `size: 0` aggregation response with nested buckets and a failed shard, each with a note on what it demonstrates.

## Usage

1. Run your search (with `"explain": true` if you also want the scoring breakdown) and copy the whole response JSON (or just the `_explanation` object of one hit). To debug a document that never showed up, copy a `GET /{index}/_explain/{id}` response instead — Elasticsearch and OpenSearch share that shape.
2. Paste it into **Search Response JSON**, or pick a sample from the **Sample** menu to explore first.
3. Read the documents in the **Source Table**: sort by a field, filter by a value, hide columns you do not need. Select a row to read that document whole in **Selected Document** and its explain tree below.
4. Drag a field slider in **Boost Simulator** to see how scores and ranks would move if that field's boost changed, without running the query again. **Reset boosts** returns to the response as pasted.
5. Read the **Clause Heatmap** for the pattern across hits: which clause carries the top of the ranking, and where it gives way to another. Click a row to inspect that hit.
6. Read the **Icicle** chart for the selected hit: the widest cell under the root is what carried the score. Click a cell to drill into its subtree, Escape or the breadcrumb to come back.

Pastes do not need to be clean JSON. The reader accepts:

- Kibana Dev Tools commands — `#` / `//` comment lines and the `GET _search` request line above the body.
- A single hit copied out of a response — `{ "_id": ..., "_score": ..., "_explanation": ... }`.
- A single-document `_explain` response — `{ "_index": ..., "_id": ..., "matched": true|false, "explanation": ... }`, including `matched: false` for a document the query excluded. The matched state shows as a badge in Hit Overview and the cause summary.
- A bare `_explanation` object, and trailing commas before `}` or `]`.
- An `_msearch` response — `{ "responses": [ ... ] }` with several queries answered at once. Hits from every response are listed together with a **response N** badge showing which query they came from, and a failed sub-request (`error` entry) is skipped and counted in the status line instead of rejecting the whole paste.
- A response that was run **without** `"explain": true` still parses and lists its hits, but instead of a green success line over an empty page it shows a warning naming the fix, with a button that copies the `"explain": true` fragment for the request body.

Anything inside a JSON string (a URL's `//`, a `#` in a description) is left alone. When a paste still cannot be read, the message gives the line, the column, the offending line and a caret, plus whether the JSON simply ends too early.

## Sharing a response

**Copy Share Link** puts the response in the URL `#` fragment — no server, no upload. Browsers never send the fragment to a server, so the response cannot leak to the host; but the link itself carries the data, so anyone you send it to can read what is in it, and it stays in browser history.

- Document `_source` is **left out by default** — every `_source` key at any depth is stripped, covering search hits, `_msearch` sub-responses, single hits, `_explain` responses, and nested aggregation hits — so client documents do not travel into chat or mail just because the Source Table can now render them. Tick **Include document _source in links** only if a colleague needs the document bodies; the checkbox and the link status both say that anyone with the link can read the documents. Input that does not parse gets no share link at all, rather than a link carrying the raw paste.
- The JSON is minified before encoding. Links over **6,000 characters** warn that some messengers and mail clients truncate them; links over **8,000 characters** are refused rather than half-working: the copy button switches to `Link too long` and the message tells you the measured length (and to untick **Include document _source** if that is what made it long). Use **Copy JSON** or **Download JSON** and send the file instead.
- Source Table view state (hidden columns, sort, filter) is not in the link; a shared link opens on the default view.
- Links produced by earlier versions still open.

## Run locally

No build, no dependencies, no package.json:

```bash
git clone https://github.com/jihogrammer/es-explainer.git
cd es-explainer
python3 -m http.server 8000   # or open index.html directly
# http://localhost:8000
```

`index.html` also works from `file://`.

## Tests

The normalizer, the sample registry, the contribution maths, the boost simulation, the clause heatmap, the icicle layout, the Source Table flattening/sorting/filtering, the column distribution statistics, and the share-payload shaping are covered by Node's built-in test runner (Node 20+):

```bash
node --test
```

## Layout

```
index.html              page shell; loads the scripts below in order
app.js                  DOM: tables, icicle/tree charts, samples, share state
lib/normalizeExplain.js single source of truth for normalization, equations,
                        contribution shares, boost simulation, clause heatmap data,
                        icicle layout, source-table flattening/sorting/filtering,
                        column distribution statistics,
                        and share payload shaping
src/examples.js         curated samples
src/scenarios.js        quick scenarios (the first one is the starter sample)
src/fixtures.js         larger fixture corpus
styles.css              static styles, responsive layout
test/                   node --test suites
docs/                   screenshot and agent operation docs
```

## Privacy

Everything happens in the tab. There is no backend, no analytics, and no request to Elasticsearch. Share state lives only in the URL `#` fragment, which browsers never send to a server; a pasted response is only as exposed as the link you choose to share, and `_source` is omitted from that link by default.

## License

[MIT](LICENSE)

---

Repository workflow notes for agents live in [`docs/agent-operation-rules.md`](docs/agent-operation-rules.md).
