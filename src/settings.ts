import { App, PluginSettingTab, Setting } from "obsidian";
import type WordGraphPlugin from "./main";
import { DEFAULT_STOPWORDS } from "./stopwords";

export interface WordGraphSettings {
	idfThresholdPercent: number;
	minDocFrequency: number;
	maxWords: number;
	stopwords: string[];
	autoRebuild: boolean;
	showNoteLabels: boolean;
	showWordLabels: boolean;
	// Display settings (controlled from in-view panel)
	linkThickness: number;
	linkDistance: number;
	repelForce: number;
	centerForce: number;
	nodeScale: number;
	linkOpacity: number;
	labelScale: number;
	// Missing links settings
	similarityThreshold: number;
	maxMissingLinks: number;
}

export const DEFAULT_SETTINGS: WordGraphSettings = {
	idfThresholdPercent: 50,
	minDocFrequency: 2,
	maxWords: 200,
	stopwords: [...DEFAULT_STOPWORDS],
	autoRebuild: false,
	showNoteLabels: true,
	showWordLabels: true,
	// Match Obsidian's native graph defaults
	linkThickness: 1,
	linkDistance: 30,
	repelForce: 100,
	centerForce: 0.5,
	nodeScale: 1,
	linkOpacity: 0.5,
	labelScale: 0.5,
	// Missing links defaults
	similarityThreshold: 0.3,
	maxMissingLinks: 100,
};

export class WordGraphSettingTab extends PluginSettingTab {
	plugin: WordGraphPlugin;

	constructor(app: App, plugin: WordGraphPlugin) {
		super(app, plugin);
		this.plugin = plugin;
	}

	display(): void {
		const { containerEl } = this;
		containerEl.empty();

		new Setting(containerEl)
			.setName("Rarity threshold (%)")
			.setDesc(
				"Words appearing in this percentage or more of your notes are excluded. Lower = stricter (fewer words)."
			)
			.addSlider((slider) =>
				slider
					.setLimits(5, 95, 5)
					.setValue(this.plugin.settings.idfThresholdPercent)
					.setDynamicTooltip()
					.onChange(async (value) => {
						this.plugin.settings.idfThresholdPercent = value;
						await this.plugin.saveSettings();
					})
			);

		new Setting(containerEl)
			.setName("Minimum document frequency")
			.setDesc(
				"A word must appear in at least this many notes to be included. Prevents one-off typos from showing."
			)
			.addSlider((slider) =>
				slider
					.setLimits(2, 20, 1)
					.setValue(this.plugin.settings.minDocFrequency)
					.setDynamicTooltip()
					.onChange(async (value) => {
						this.plugin.settings.minDocFrequency = value;
						await this.plugin.saveSettings();
					})
			);

		new Setting(containerEl)
			.setName("Max word nodes")
			.setDesc(
				"Maximum number of rare words shown in the graph. Higher values may slow rendering."
			)
			.addSlider((slider) =>
				slider
					.setLimits(10, 500, 10)
					.setValue(this.plugin.settings.maxWords)
					.setDynamicTooltip()
					.onChange(async (value) => {
						this.plugin.settings.maxWords = value;
						await this.plugin.saveSettings();
					})
			);

		new Setting(containerEl)
			.setName("Auto-rebuild")
			.setDesc(
				"Automatically rebuild the word graph when vault contents change (debounced 30s)."
			)
			.addToggle((toggle) =>
				toggle
					.setValue(this.plugin.settings.autoRebuild)
					.onChange(async (value) => {
						this.plugin.settings.autoRebuild = value;
						await this.plugin.saveSettings();
						this.plugin.configureAutoRebuild();
					})
			);

		new Setting(containerEl)
			.setName("Show note labels")
			.setDesc("Display note names on graph nodes.")
			.addToggle((toggle) =>
				toggle
					.setValue(this.plugin.settings.showNoteLabels)
					.onChange(async (value) => {
						this.plugin.settings.showNoteLabels = value;
						await this.plugin.saveSettings();
					})
			);

		new Setting(containerEl)
			.setName("Show word labels")
			.setDesc("Display word text on graph nodes.")
			.addToggle((toggle) =>
				toggle
					.setValue(this.plugin.settings.showWordLabels)
					.onChange(async (value) => {
						this.plugin.settings.showWordLabels = value;
						await this.plugin.saveSettings();
					})
			);

		new Setting(containerEl)
			.setName("Stopwords")
			.setDesc(
				"Comma-separated list of words to exclude. Pre-populated with standard English stopwords."
			)
			.addTextArea((textArea) => {
				textArea.inputEl.rows = 8;
				textArea.inputEl.style.width = "100%";
				textArea
					.setValue(this.plugin.settings.stopwords.join(", "))
					.onChange(async (value) => {
						this.plugin.settings.stopwords = value
							.split(",")
							.map((w) => w.trim().toLowerCase())
							.filter((w) => w.length > 0);
						await this.plugin.saveSettings();
					});
			});

		new Setting(containerEl)
			.setName("Reset stopwords")
			.setDesc("Restore the default NLTK English stopword list.")
			.addButton((button) =>
				button.setButtonText("Reset").onClick(async () => {
					this.plugin.settings.stopwords = [...DEFAULT_STOPWORDS];
					await this.plugin.saveSettings();
					this.display();
				})
			);
	}
}
