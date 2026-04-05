import type { WordEntry } from "./tfidf";
import type { NotePair } from "./similarity";

export interface GraphNode {
	id: string;
	type: "note" | "word";
	label: string;
	filePath?: string;
	idf?: number;
	docFrequency?: number;
	// D3 simulation fields (mutated at runtime)
	x?: number;
	y?: number;
	vx?: number;
	vy?: number;
	fx?: number | null;
	fy?: number | null;
}

export interface GraphLink {
	source: string | GraphNode;
	target: string | GraphNode;
	similarity?: number;
	sharedWords?: string[];
}

export interface GraphData {
	nodes: GraphNode[];
	links: GraphLink[];
}

export function buildGraphData(rareWords: WordEntry[]): GraphData {
	const noteSet = new Set<string>();
	const nodes: GraphNode[] = [];
	const links: GraphLink[] = [];

	// Collect all unique note paths
	for (const entry of rareWords) {
		for (const path of entry.notePaths) {
			noteSet.add(path);
		}
	}

	// Create note nodes
	for (const path of noteSet) {
		const basename = path.replace(/\.md$/, "").split("/").pop() || path;
		nodes.push({
			id: path,
			type: "note",
			label: basename,
			filePath: path,
		});
	}

	// Create word nodes and links
	for (const entry of rareWords) {
		const wordId = `word::${entry.word}`;
		nodes.push({
			id: wordId,
			type: "word",
			label: entry.word,
			idf: entry.idf,
			docFrequency: entry.docFrequency,
		});

		for (const path of entry.notePaths) {
			links.push({
				source: wordId,
				target: path,
			});
		}
	}

	return { nodes, links };
}

export function buildMissingLinksGraphData(pairs: NotePair[]): GraphData {
	const noteSet = new Set<string>();
	const nodes: GraphNode[] = [];
	const links: GraphLink[] = [];

	for (const pair of pairs) {
		noteSet.add(pair.noteA);
		noteSet.add(pair.noteB);
	}

	for (const path of noteSet) {
		const basename = path.replace(/\.md$/, "").split("/").pop() || path;
		nodes.push({
			id: path,
			type: "note",
			label: basename,
			filePath: path,
		});
	}

	for (const pair of pairs) {
		links.push({
			source: pair.noteA,
			target: pair.noteB,
			similarity: pair.similarity,
			sharedWords: pair.sharedWords,
		});
	}

	return { nodes, links };
}
