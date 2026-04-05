import { Plugin, Notice, TFile, EventRef, debounce } from "obsidian";
import { WordGraphSettings, DEFAULT_SETTINGS, WordGraphSettingTab } from "./settings";
import { buildWordIndex, filterRareWords, type WordEntry } from "./tfidf";
import { buildGraphData, buildMissingLinksGraphData, type GraphData } from "./graphData";
import { WordGraphView, VIEW_TYPE_WORD_GRAPH } from "./graphView";
import { MissingLinksView, VIEW_TYPE_MISSING_LINKS } from "./missingLinksView";
import { computeSimilarPairs } from "./similarity";

interface CacheData {
	hashes: Record<string, number>;
	wordSets: Record<string, string[]>;
}

function simpleHash(str: string): number {
	let hash = 0;
	for (let i = 0; i < str.length; i++) {
		const ch = str.charCodeAt(i);
		hash = ((hash << 5) - hash + ch) | 0;
	}
	return hash;
}

export default class WordGraphPlugin extends Plugin {
	settings: WordGraphSettings = DEFAULT_SETTINGS;
	graphData: GraphData | null = null;
	missingLinksData: GraphData | null = null;
	private isRunning = false;
	private cache: CacheData | null = null;
	private autoRebuildEvents: EventRef[] = [];
	private debouncedRebuild: ReturnType<typeof debounce>;

	async onload(): Promise<void> {
		await this.loadSettings();
		await this.loadCache();

		this.debouncedRebuild = debounce(
			() => {
				if (!this.isRunning) {
					this.buildGraph();
				}
			},
			30000,
			true
		);

		this.registerView(VIEW_TYPE_WORD_GRAPH, (leaf) => new WordGraphView(leaf, this));
		this.registerView(VIEW_TYPE_MISSING_LINKS, (leaf) => new MissingLinksView(leaf, this));

		this.addCommand({
			id: "build-word-graph",
			name: "Build Word Graph",
			callback: () => this.buildGraph(),
		});

		this.addCommand({
			id: "open-word-graph",
			name: "Open Word Graph",
			callback: () => this.openGraphView(),
		});

		this.addCommand({
			id: "open-missing-links",
			name: "Open Missing Links",
			callback: () => this.openMissingLinksView(),
		});

		this.addRibbonIcon("git-fork", "Open Word Graph", () => {
			this.openGraphView();
		});

		this.addSettingTab(new WordGraphSettingTab(this.app, this));

		this.configureAutoRebuild();
	}

	async onunload(): Promise<void> {
		this.removeAutoRebuildEvents();
	}

	async loadSettings(): Promise<void> {
		this.settings = Object.assign({}, DEFAULT_SETTINGS, await this.loadData());
	}

	async saveSettings(): Promise<void> {
		await this.saveData({ ...this.settings, _cache: this.cache });
	}

	private async loadCache(): Promise<void> {
		const data = await this.loadData();
		if (data && data._cache) {
			this.cache = data._cache;
		}
	}

	private async saveCache(): Promise<void> {
		await this.saveData({ ...this.settings, _cache: this.cache });
	}

	configureAutoRebuild(): void {
		this.removeAutoRebuildEvents();

		if (this.settings.autoRebuild) {
			this.autoRebuildEvents.push(
				this.app.vault.on("modify", () => this.debouncedRebuild()),
				this.app.vault.on("delete", () => this.debouncedRebuild()),
				this.app.vault.on("create", () => this.debouncedRebuild()),
				this.app.vault.on("rename", () => this.debouncedRebuild())
			);
			for (const ref of this.autoRebuildEvents) {
				this.registerEvent(ref);
			}
		}
	}

	private removeAutoRebuildEvents(): void {
		// Events registered with registerEvent are cleaned up by Obsidian on unload,
		// but we need to remove them when toggling the setting off.
		for (const ref of this.autoRebuildEvents) {
			this.app.vault.offref(ref);
		}
		this.autoRebuildEvents = [];
	}

	async openGraphView(): Promise<void> {
		const existing = this.app.workspace.getLeavesOfType(VIEW_TYPE_WORD_GRAPH);
		if (existing.length > 0) {
			this.app.workspace.revealLeaf(existing[0]);
			return;
		}

		const leaf = this.app.workspace.getRightLeaf(false);
		if (leaf) {
			await leaf.setViewState({
				type: VIEW_TYPE_WORD_GRAPH,
				active: true,
			});
			this.app.workspace.revealLeaf(leaf);
		}

		// Build data if we don't have any
		if (!this.graphData) {
			await this.buildGraph();
		}
	}

	async openMissingLinksView(): Promise<void> {
		const existing = this.app.workspace.getLeavesOfType(VIEW_TYPE_MISSING_LINKS);
		if (existing.length > 0) {
			this.app.workspace.revealLeaf(existing[0]);
			return;
		}

		const leaf = this.app.workspace.getRightLeaf(false);
		if (leaf) {
			await leaf.setViewState({
				type: VIEW_TYPE_MISSING_LINKS,
				active: true,
			});
			this.app.workspace.revealLeaf(leaf);
		}

		if (!this.missingLinksData) {
			await this.buildGraph();
		}
	}

	async buildGraph(): Promise<void> {
		if (this.isRunning) {
			new Notice("WordGraph: Already building...");
			return;
		}

		this.isRunning = true;
		const startTime = Date.now();

		try {
			new Notice("WordGraph: Starting scan...");

			const allFiles = this.app.vault.getMarkdownFiles();
			if (allFiles.length === 0) {
				new Notice("WordGraph: No markdown files found.");
				this.graphData = { nodes: [], links: [] };
				this.refreshView();
				return;
			}

			const fileContents = new Map<string, string>();
			const newHashes: Record<string, number> = {};
			const newWordSets: Record<string, string[]> = {};
			const oldHashes = this.cache?.hashes ?? {};
			const oldWordSets = this.cache?.wordSets ?? {};
			const stopwordSet = new Set(this.settings.stopwords);

			// Read files in batches, using incremental cache where possible
			const batchSize = 50;
			let readCount = 0;
			let cacheHitCount = 0;

			for (let i = 0; i < allFiles.length; i += batchSize) {
				const batch = allFiles.slice(i, i + batchSize);
				const readPromises = batch.map(async (file: TFile) => {
					try {
						const content = await this.app.vault.cachedRead(file);
						const hash = simpleHash(content);
						newHashes[file.path] = hash;

						if (
							oldHashes[file.path] === hash &&
							oldWordSets[file.path]
						) {
							// File unchanged — reuse cached words
							cacheHitCount++;
							newWordSets[file.path] = oldWordSets[file.path];
						} else {
							// File changed or new — store content for tokenization
							fileContents.set(file.path, content);
						}
					} catch {
						// File may have been deleted mid-scan — skip
					}
				});

				await Promise.all(readPromises);
				readCount += batch.length;

				if (readCount < allFiles.length) {
					new Notice(
						`WordGraph: Reading notes... (${readCount}/${allFiles.length})`
					);
					// Yield to UI
					await sleep(0);
				}
			}

			// Build word index from changed files
			const wordDocMap = new Map<string, Set<string>>();

			// First, restore cached word sets for unchanged files
			for (const [filePath, words] of Object.entries(newWordSets)) {
				for (const word of words) {
					if (stopwordSet.has(word)) continue;
					let docs = wordDocMap.get(word);
					if (!docs) {
						docs = new Set();
						wordDocMap.set(word, docs);
					}
					docs.add(filePath);
				}
			}

			// Then process changed files
			for (const [filePath, content] of fileContents) {
				const { tokenize } = await import("./tfidf");
				const tokens = tokenize(content, stopwordSet);
				const uniqueWords = [...new Set(tokens)];
				newWordSets[filePath] = uniqueWords;

				for (const word of uniqueWords) {
					let docs = wordDocMap.get(word);
					if (!docs) {
						docs = new Set();
						wordDocMap.set(word, docs);
					}
					docs.add(filePath);
				}
			}

			// Build index from merged word map
			const index = new Map<string, { docFrequency: number; notePaths: Set<string> }>();
			for (const [word, docs] of wordDocMap) {
				index.set(word, { docFrequency: docs.size, notePaths: docs });
			}

			// Filter rare words
			const totalDocs = allFiles.length;
			const rareWords = filterRareWords(
				index,
				totalDocs,
				this.settings.idfThresholdPercent,
				this.settings.minDocFrequency,
				this.settings.maxWords
			);

			// Build word graph data
			this.graphData = buildGraphData(rareWords);

			// Build missing links data
			const existingLinks = (this.app.metadataCache as any).resolvedLinks ?? {};
			const pairs = computeSimilarPairs(
				newWordSets,
				totalDocs,
				existingLinks,
				this.settings.similarityThreshold,
				this.settings.maxMissingLinks
			);
			this.missingLinksData = buildMissingLinksGraphData(pairs);

			// Save cache
			this.cache = { hashes: newHashes, wordSets: newWordSets };
			await this.saveCache();

			// Refresh views
			this.refreshView();
			this.refreshMissingLinksView();

			const elapsed = ((Date.now() - startTime) / 1000).toFixed(1);
			const noteCount = this.graphData.nodes.filter((n) => n.type === "note").length;
			new Notice(
				`WordGraph: Done in ${elapsed}s. ${rareWords.length} words, ${noteCount} notes, ${pairs.length} missing links. (${cacheHitCount} cached)`,
				8000
			);
		} finally {
			this.isRunning = false;
		}
	}

	private refreshView(): void {
		const leaves = this.app.workspace.getLeavesOfType(VIEW_TYPE_WORD_GRAPH);
		for (const leaf of leaves) {
			const view = leaf.view;
			if (view instanceof WordGraphView && this.graphData) {
				view.refresh(this.graphData);
			}
		}
	}

	private refreshMissingLinksView(): void {
		const leaves = this.app.workspace.getLeavesOfType(VIEW_TYPE_MISSING_LINKS);
		for (const leaf of leaves) {
			const view = leaf.view;
			if (view instanceof MissingLinksView && this.missingLinksData) {
				view.refresh(this.missingLinksData);
			}
		}
	}
}

function sleep(ms: number): Promise<void> {
	return new Promise((resolve) => setTimeout(resolve, ms));
}
