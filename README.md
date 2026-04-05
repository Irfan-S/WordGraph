# WordGraph

An Obsidian plugin that surfaces hidden relationships between notes by analyzing rare word co-occurrence using TF-IDF scoring. It provides two custom graph views: a **Word Graph** showing which rare words connect your notes, and a **Missing Links** detector that finds notes that should probably be linked but aren't.

No external services, APIs, or accounts required. Everything runs locally inside Obsidian.

## How It Works

### TF-IDF Scoring

The plugin scans every markdown file in your vault and builds a word frequency index. It then computes [TF-IDF](https://en.wikipedia.org/wiki/Tf%E2%80%93idf) (Term Frequency-Inverse Document Frequency) scores to identify words that are **rare across the vault but meaningful within specific notes**.

```
IDF(word) = log(total_notes / notes_containing_word)
```

Words appearing in too many notes (configurable threshold, default 50%) are filtered out as de facto stopwords, along with an explicit stopword list (pre-populated with 179 standard English stopwords). Words must also appear in at least N notes (default 2) to filter out typos and one-off terms.

The tokenizer:
- Strips YAML frontmatter, code blocks, wikilinks, markdown formatting, URLs, and HTML
- Splits on Unicode word boundaries (`\p{L}` — supports accented Latin, Cyrillic, Greek, etc.)
- Filters tokens shorter than 3 characters and pure numbers

### View 1: Word Graph

A force-directed graph with two node types:

- **Note nodes** (blue) — your vault notes
- **Word nodes** (orange) — rare words, sized by IDF score (rarer = bigger)
- **Edges** connect word nodes to every note that contains that word

This shows you which uncommon terms create unexpected bridges between notes. Click a word node to highlight just its connections. Click a note node to open it. Right-click a word node to add it to the stopword list.

### View 2: Missing Links

A note-to-note graph that answers: *"Which notes are similar but not yet linked?"*

The plugin computes **cosine similarity** between every pair of notes using their TF-IDF word vectors. It then subtracts all existing wikilinks (from Obsidian's metadata cache) — what remains are connections you haven't noticed.

- **Nodes** are notes only (no word nodes)
- **Edge thickness** is proportional to similarity score
- **Hover an edge** to see the similarity score and which shared words created the connection
- Click a node to highlight its connections. Double-click to open the note.

The similarity computation uses an inverted index to efficiently find candidate pairs (only notes sharing at least one rare word are compared), avoiding O(n^2) brute-force comparison.

## Controls

### In-Graph Controls

Both graph views include a control panel (gear icon, top-left) with real-time sliders for:

- **Center force** — how strongly nodes pull toward the center
- **Repel force** — how strongly nodes push apart
- **Link distance** — target distance between connected nodes
- **Link thickness / opacity** — visual weight of edges
- **Node size** — scale factor for all nodes
- **Label zoom threshold** — zoom level at which labels become visible (labels fade in as you zoom closer, hover any node to see its label at any zoom)
- **Note / Word label toggles** — show or hide labels by type
- **Rebuild graph** button — re-scan the vault and regenerate the graph

### Navigation

- **Mouse drag** — pan the graph
- **Scroll wheel** — zoom in/out
- **Arrow keys** — smooth continuous panning (click the graph first to focus)
- **Click node** — highlight connections (word graph) or open note (note nodes)
- **Right-click word** — add to stopword list

## Project Structure

```
src/
  main.ts            Plugin entry point. Registers views, commands, ribbon icon.
                     Orchestrates vault scanning with batched reads, incremental
                     rebuild via content hashing, and optional auto-rebuild on
                     vault changes (debounced 30s).

  tfidf.ts           Pure computation module (no Obsidian API dependency).
                     tokenize() — cleans markdown and splits on Unicode boundaries.
                     filterRareWords() — applies IDF threshold, min frequency,
                     and max word cap.

  similarity.ts      Cosine similarity engine. Builds TF-IDF vectors per note,
                     uses inverted index for efficient candidate pair discovery,
                     filters out already-linked pairs using Obsidian's metadata
                     cache, returns ranked NotePair[] with shared words.

  graphData.ts       Transforms TF-IDF results and similarity pairs into D3-
                     compatible node/link format. Two builders:
                     buildGraphData() for word graph, buildMissingLinksGraphData()
                     for missing links.

  graphView.ts       Custom ItemView for the Word Graph. D3 force-directed layout
                     with pan/zoom/drag/keyboard nav, node highlighting, tooltips,
                     right-click stopword addition, and an in-view control panel.

  missingLinksView.ts Custom ItemView for Missing Links. Same D3 rendering with
                     similarity-weighted edges, edge hover tooltips showing shared
                     words, and its own control panel with similarity threshold.

  settings.ts        Plugin settings interface, defaults, and SettingTab UI.
                     Controls for IDF threshold, min doc frequency, max words,
                     graph physics, display options, and stopword management.

  stopwords.ts       179-word NLTK English stopword list.

styles.css           Graph node/edge styles using Obsidian CSS variables (auto
                     light/dark theme), control panel styling.
```

## Installation

### Manual

1. Clone or download this repository
2. `npm install && npm run build`
3. Copy `main.js`, `manifest.json`, and `styles.css` into your vault at `.obsidian/plugins/word-graph/`
4. Enable "WordGraph" in Obsidian Settings > Community Plugins

### Development

```bash
npm install
npm run dev    # watches for changes, rebuilds on save
npm run build  # production build with type-checking
```

## Usage

1. Open the command palette (Cmd/Ctrl+P)
2. Run **"Build Word Graph"** to scan your vault
3. Run **"Open Word Graph"** or **"Open Missing Links"** to view the results
4. Use the gear icon (top-left of the graph) to adjust display settings in real-time
5. Click **"Rebuild graph"** inside the settings panel to re-scan after vault changes

You can also click the fork icon in the ribbon to open the Word Graph.

## Settings

| Setting | Default | Description |
|---------|---------|-------------|
| Rarity threshold | 50% | Words in >= this % of notes are excluded |
| Min document frequency | 2 | Word must appear in >= N notes |
| Max word nodes | 200 | Cap on word nodes in the graph |
| Similarity threshold | 0.3 | Minimum cosine similarity for missing links |
| Max missing links | 100 | Cap on note pairs shown |
| Auto-rebuild | Off | Rebuild automatically when vault changes (30s debounce) |

Graph physics (center force, repel force, link distance) and display settings (node size, link thickness/opacity, label zoom threshold) are adjustable from the in-view control panel.

## Performance

- Files are read with `cachedRead` for speed
- Reads are batched (50 at a time) with UI yielding to prevent freezing
- Content hashing enables **incremental rebuilds** — only changed files are re-tokenized
- Similarity uses inverted index lookup, not brute-force O(n^2) comparison
- Max word/pair caps prevent graph rendering from bogging down
- Collision radius scales with node count to balance readability and density

Tested on vaults with 500+ notes.

## Known Limitations

- CJK text is not tokenized (would require a word segmentation library)
- No word stemming — "compute" and "computing" are separate nodes
- D3 bundle adds ~30KB to plugin size
