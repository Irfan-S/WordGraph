export interface WordEntry {
	word: string;
	idf: number;
	docFrequency: number;
	notePaths: string[];
}

export function tokenize(text: string, stopwords: Set<string>): string[] {
	// Strip YAML frontmatter
	let cleaned = text.replace(/^---\r?\n[\s\S]*?\r?\n---/, "");

	// Strip code blocks (fenced)
	cleaned = cleaned.replace(/```[\s\S]*?```/g, "");
	// Strip inline code
	cleaned = cleaned.replace(/`[^`]+`/g, "");

	// Strip wikilinks but keep display text: [[target|display]] → display, [[target]] → target
	cleaned = cleaned.replace(/\[\[([^\]|]+)\|([^\]]+)\]\]/g, "$2");
	cleaned = cleaned.replace(/\[\[([^\]]+)\]\]/g, "$1");

	// Strip markdown image/link syntax
	cleaned = cleaned.replace(/!\[.*?\]\(.*?\)/g, "");
	cleaned = cleaned.replace(/\[([^\]]*)\]\(.*?\)/g, "$1");

	// Strip URLs
	cleaned = cleaned.replace(/https?:\/\/\S+/g, "");

	// Strip HTML tags
	cleaned = cleaned.replace(/<[^>]+>/g, "");

	// Strip heading markers, bold, italic, strikethrough
	cleaned = cleaned.replace(/#{1,6}\s/g, "");
	cleaned = cleaned.replace(/(\*{1,3}|_{1,3}|~~)(.*?)\1/g, "$2");

	// Split on non-letter, non-number, non-apostrophe boundaries (Unicode-aware)
	const tokens = cleaned.toLowerCase().split(/[^\p{L}\p{N}''\-]+/u);

	return tokens.filter((t) => {
		if (t.length < 3) return false;
		// Pure numbers
		if (/^\d+$/.test(t)) return false;
		// In stopword list
		if (stopwords.has(t)) return false;
		return true;
	});
}

export function buildWordIndex(
	fileContents: Map<string, string>,
	stopwords: Set<string>
): Map<string, { docFrequency: number; notePaths: Set<string> }> {
	const wordDocMap = new Map<string, Set<string>>();

	for (const [filePath, content] of fileContents) {
		const tokens = tokenize(content, stopwords);
		const uniqueWords = new Set(tokens);
		for (const word of uniqueWords) {
			let docs = wordDocMap.get(word);
			if (!docs) {
				docs = new Set();
				wordDocMap.set(word, docs);
			}
			docs.add(filePath);
		}
	}

	const index = new Map<string, { docFrequency: number; notePaths: Set<string> }>();
	for (const [word, docs] of wordDocMap) {
		index.set(word, { docFrequency: docs.size, notePaths: docs });
	}
	return index;
}

export function filterRareWords(
	index: Map<string, { docFrequency: number; notePaths: Set<string> }>,
	totalDocs: number,
	thresholdPercent: number,
	minDocFrequency: number,
	maxWords: number
): WordEntry[] {
	const maxDocFreq = Math.floor(totalDocs * thresholdPercent / 100);

	const results: WordEntry[] = [];
	for (const [word, data] of index) {
		if (data.docFrequency >= maxDocFreq) continue;
		if (data.docFrequency < minDocFrequency) continue;

		const idf = Math.log(totalDocs / data.docFrequency);
		results.push({
			word,
			idf,
			docFrequency: data.docFrequency,
			notePaths: [...data.notePaths],
		});
	}

	// Sort by IDF descending (rarest first)
	results.sort((a, b) => b.idf - a.idf);

	// Cap at maxWords
	return results.slice(0, maxWords);
}
