# ES Explainer

**Read an Elasticsearch `explain` response without a cluster, a proxy, or a CORS setting.** Paste the JSON you already have and see which clauses produced a hit's score, how each node contributes to its parent, and the equation behind every step.

[**Open ES Explainer →**](https://jihogrammer.github.io/es-explainer/)

![ES Explainer showing a starter search response, the tree chart, and the node table with share and equation columns](docs/screenshot.jpg)

## Why

`explain=true` returns a tree of scores as flat text. Reading 50 lines of `sum of:` / `idf` / `tfNorm` to find out why document A outranks document B is slow, and existing tools either need cluster access (and CORS opened to the browser) or only format the text. ES Explainer works on a pasted response, renders the tree, and turns each node into an equation.

It is **not** a query runner. It never calls your cluster, holds no credentials, and sends nothing to a server — every byte stays in the browser tab.

## What it shows

- **Hit overview** — every hit with its score, explained score, node count, and max depth; pick one to inspect. On phones each row becomes a card — rank (with ▲▼ movement), document `_id`, and simulated score (with Δ and †) on the first line, then the root description, `_index` / `_score` / root score as labelled values, and node-count / depth badges — so it reads at 375px with no sideways scrolling, and tapping a card still selects that hit everywhere else.
- **Cause summary** — a one-line badge above the results naming the clause that carried the hit (`BM25 · title — 88.6% of 8.884`), how many filters scored 0, and the multipliers applied (`boost · title ×3`). It stays quiet about what did not happen: no filters and no multipliers are left out. For a single-document `_explain` response it leads with a **Matched** / **Not matched** badge, and when the document did not match it spells out the root description (`No matching clause`) next to it.
- **Node table** — path, depth, score, **share of the parent score**, symbolic equation, description, child count. Hover a share to see the child/parent numbers and what the parent operator means. On phones each row becomes a card — path and score on the first line, then description, share bar, equation, and depth/children badges, indented by depth — so it reads at 375px with no sideways scrolling, and tapping a card still selects that node in the icicle.
- **Icicle score tree** — the default chart: the selected hit's explain tree as stacked cells, root on top, each cell's width its share of the parent score, so the clause that dominates the hit is the widest cell on the page. Width follows the parent operator, because explain scores are not all additive: `sum of:` children split the width exactly, product multipliers (boost, decay, field value factor) get a fixed hatched strip instead of a fake contribution share, `idf × tfNorm` splits equally with the factor values in the labels, and `max of:` / `min of:` keep the losing alternatives visible as muted "not counted" strips. Zero-score filters keep a thin marker so they stay clickable, and every departure from "width = share" is stated in the legend under the chart. Click a cell to drill into that subtree (breadcrumb and Escape go back up), and the node table row for the clicked cell is highlighted. It follows the boost simulator, so dragging a slider visibly fattens or collapses a clause. The older indented **Tree rows** view stays available in the chart mode menu for exact per-node auditing, alongside flat score, share, depth and child-count modes.
- **Equations** — `sum of:` → `+`, `product of:` → `*`, `max of:` → `max(...)`, with `BM25`, `idf`, `tfNorm` leaves carrying their `computed as ...` formulas.
- **Boost simulator** — one slider per field in the response. Move it and every hit's score and rank recompute from the explain trees already on the page, with the original score kept next to the simulated one. A boost-only change does not move idf or tfNorm, so the recomputed scores are exact, not estimates; the one limit is that only documents already in the response can be re-ranked, so nothing outside it can enter. Hits containing `function_score`, `script_score`, or `dis_max`, and hits without an explanation, are marked † because their simulated scores are approximate.
- **Clause heatmap** — every hit as a row, every clause as a column, matched across hits by field and term. Colour is scaled to the largest clause score in the response (square-root scaled, so mid-sized contributions stay distinguishable), and each cell also prints its score and share of the hit total, so the pattern never rests on colour alone: a dark title column over the top hits fading into a body column below is visible at a glance. Absent clauses show `—`, zero-score filter clauses are omitted and counted, and past eight clauses the smaller ones fold into an **Other** column. The heatmap follows the boost simulator — drag a slider and cell values, colours, and row order move with the simulated ranking — and clicking a row selects that hit everywhere else.
- **Hit compare** — pick Hit A and Hit B and see each clause's score side by side with `Δ (B − A)`, ordered by how much it moves the score apart. Clauses are matched by field and term, so `title:elasticsearch` lines up across hits even when one hit has clauses the other lacks; a clause found on one side only stays visible with `—` on the other. Works without sideways scrolling down to 375px.
- **Samples** — quick scenarios (title boost, must vs filter, function_score, multi-hit, partial responses) plus a fixture corpus, matched / not-matched `_explain` examples, an `_msearch` response with a failed sub-request, and a no-explain response showing the guidance state, each with a note on what it demonstrates.

## Usage

1. Run your search with `"explain": true` and copy the whole response JSON (or just the `_explanation` object of one hit). To debug a document that never showed up, copy a `GET /{index}/_explain/{id}` response instead — Elasticsearch and OpenSearch share that shape.
2. Paste it into **Search Response JSON**, or pick a sample from the **Sample** menu to explore first.
3. Select a hit in **Hit Overview** to see its tree, share columns, and equations.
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

**Copy Share Link** puts the response in the URL hash — no server, no upload.

- Document `_source` is **left out by default** so client documents do not travel into browser history, chat, or mail. Tick **Include document _source in links** if a colleague needs the document bodies.
- The JSON is minified before encoding. Links over **8,000 characters** are refused rather than half-working: the copy button switches to `Link too long` and the message tells you the measured length. Use **Copy JSON** or **Download JSON** and send the file instead.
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

The normalizer, the sample registry, the contribution maths, the boost simulation, the clause heatmap, the icicle layout, and the share-payload shaping are covered by Node's built-in test runner (Node 20+):

```bash
node --test
```

## Layout

```
index.html              page shell; loads the scripts below in order
app.js                  DOM: tables, icicle/tree charts, samples, share state
lib/normalizeExplain.js single source of truth for normalization, equations,
                        contribution shares, boost simulation, clause heatmap data,
                        icicle layout, and share payload shaping
src/examples.js         curated samples
src/scenarios.js        quick scenarios (the first one is the starter sample)
src/fixtures.js         larger fixture corpus
styles.css              static styles, responsive layout
test/                   node --test suites
docs/                   screenshot and agent operation docs
```

## Privacy

Everything happens in the tab. There is no backend, no analytics, and no request to Elasticsearch. A pasted response is only as exposed as the URL you choose to share, and `_source` is omitted from that URL by default.

## License

[MIT](LICENSE)

---

Repository workflow notes for agents live in [`docs/agent-operation-rules.md`](docs/agent-operation-rules.md).
