export interface NotePair {
	noteA: string;
	noteB: string;
	similarity: number;
	sharedWords: string[];
}

export function computeSimilarPairs(
	wordSets: Record<string, string[]>,
	totalDocs: number,
	existingLinks: Record<string, Record<string, number>>,
	minSimilarity: number,
	maxPairs: number
): NotePair[] {
	// Build inverted index: word → set of file paths
	const wordToFiles = new Map<string, Set<string>>();
	const allPaths = Object.keys(wordSets);

	for (const [filePath, words] of Object.entries(wordSets)) {
		for (const word of words) {
			let files = wordToFiles.get(word);
			if (!files) {
				files = new Set();
				wordToFiles.set(word, files);
			}
			files.add(filePath);
		}
	}

	// Compute IDF for each word
	const wordIdf = new Map<string, number>();
	for (const [word, files] of wordToFiles) {
		wordIdf.set(word, Math.log(totalDocs / files.size));
	}

	// Build TF-IDF vector magnitude for each note (for cosine similarity denominator)
	const noteMagnitude = new Map<string, number>();
	for (const [filePath, words] of Object.entries(wordSets)) {
		let sumSq = 0;
		for (const word of words) {
			const idf = wordIdf.get(word) ?? 0;
			sumSq += idf * idf;
		}
		noteMagnitude.set(filePath, Math.sqrt(sumSq));
	}

	// Find candidate pairs via inverted index (only compare notes that share at least one word)
	// Use a map to accumulate dot products
	const pairDotProduct = new Map<string, { dot: number; sharedWords: string[] }>();

	for (const [word, files] of wordToFiles) {
		const idf = wordIdf.get(word) ?? 0;
		if (idf === 0) continue;

		const fileArr = [...files];
		for (let i = 0; i < fileArr.length; i++) {
			for (let j = i + 1; j < fileArr.length; j++) {
				const a = fileArr[i];
				const b = fileArr[j];
				// Canonical key: alphabetically sorted
				const key = a < b ? `${a}\0${b}` : `${b}\0${a}`;

				let entry = pairDotProduct.get(key);
				if (!entry) {
					entry = { dot: 0, sharedWords: [] };
					pairDotProduct.set(key, entry);
				}
				entry.dot += idf * idf; // both have TF=1, so dot contribution = idf_a * idf_b = idf^2
				entry.sharedWords.push(word);
			}
		}
	}

	// Compute cosine similarity and filter
	const results: NotePair[] = [];

	for (const [key, { dot, sharedWords }] of pairDotProduct) {
		const [noteA, noteB] = key.split("\0");
		const magA = noteMagnitude.get(noteA) ?? 0;
		const magB = noteMagnitude.get(noteB) ?? 0;
		if (magA === 0 || magB === 0) continue;

		const similarity = dot / (magA * magB);
		if (similarity < minSimilarity) continue;

		// Check if already linked (either direction)
		const aLinks = existingLinks[noteA];
		const bLinks = existingLinks[noteB];
		if (aLinks && noteB in aLinks) continue;
		if (bLinks && noteA in bLinks) continue;

		results.push({ noteA, noteB, similarity, sharedWords });
	}

	// Sort by similarity descending
	results.sort((a, b) => b.similarity - a.similarity);

	return results.slice(0, maxPairs);
}
