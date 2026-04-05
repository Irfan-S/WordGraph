import { ItemView, WorkspaceLeaf, Menu } from "obsidian";
import {
	forceSimulation,
	forceLink,
	forceManyBody,
	forceCenter,
	forceCollide,
	type Simulation,
	type ForceLink,
} from "d3-force";
import { select, type Selection } from "d3-selection";
import { zoom, zoomIdentity, type ZoomBehavior } from "d3-zoom";
import { scaleLinear, type ScaleLinear } from "d3-scale";
import type { GraphData, GraphNode, GraphLink } from "./graphData";
import type WordGraphPlugin from "./main";

export const VIEW_TYPE_WORD_GRAPH = "word-graph";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type NodeSel = Selection<SVGGElement, GraphNode, any, any>;
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type LinkSel = Selection<SVGLineElement, GraphLink, any, any>;

export class WordGraphView extends ItemView {
	plugin: WordGraphPlugin;
	private simulation: Simulation<GraphNode, GraphLink> | null = null;
	private svgEl: SVGSVGElement | null = null;
	private data: GraphData | null = null;
	private highlightedWord: string | null = null;
	private nodeSelection: NodeSel | null = null;
	private linkSelection: LinkSel | null = null;
	private radiusScale: ScaleLinear<number, number> | null = null;
	private panelOpen = true;
	private currentZoomScale = 1;

	constructor(leaf: WorkspaceLeaf, plugin: WordGraphPlugin) {
		super(leaf);
		this.plugin = plugin;
	}

	getViewType(): string {
		return VIEW_TYPE_WORD_GRAPH;
	}

	getDisplayText(): string {
		return "Word Graph";
	}

	getIcon(): string {
		return "git-fork";
	}

	async onOpen(): Promise<void> {
		const container = this.containerEl.children[1] as HTMLElement;
		container.empty();
		container.addClass("word-graph-container");

		if (!this.plugin.graphData) {
			const msg = container.createEl("div", {
				cls: "word-graph-empty",
				text: 'No graph data yet. Run "Build Word Graph" from the command palette.',
			});
			msg.style.padding = "2em";
			msg.style.color = "var(--text-muted)";
			return;
		}

		this.data = this.plugin.graphData;
		this.renderGraph(container);
	}

	async onClose(): Promise<void> {
		select(document)
			.on("mousemove.wordgraph-drag", null)
			.on("mouseup.wordgraph-drag", null);

		if (this.simulation) {
			this.simulation.stop();
			this.simulation = null;
		}
		this.svgEl = null;
		this.data = null;
		this.nodeSelection = null;
		this.linkSelection = null;
		this.radiusScale = null;
	}

	refresh(data: GraphData): void {
		this.data = data;
		this.highlightedWord = null;
		const container = this.containerEl.children[1] as HTMLElement;
		container.empty();
		container.addClass("word-graph-container");

		if (this.simulation) {
			this.simulation.stop();
			this.simulation = null;
		}

		if (data.nodes.length === 0) {
			const msg = container.createEl("div", {
				cls: "word-graph-empty",
				text: "No rare words found with current settings.",
			});
			msg.style.padding = "2em";
			msg.style.color = "var(--text-muted)";
			return;
		}

		this.renderGraph(container);
	}

	private renderGraph(container: HTMLElement): void {
		if (!this.data) return;

		const s = this.plugin.settings;
		const width = container.clientWidth || 800;
		const height = container.clientHeight || 600;

		// IDF range for word node sizing
		const idfValues = this.data.nodes
			.filter((n) => n.type === "word" && n.idf != null)
			.map((n) => n.idf as number);
		const idfMin = idfValues.length > 0 ? Math.min(...idfValues) : 0;
		const idfMax = idfValues.length > 0 ? Math.max(...idfValues) : 1;
		this.radiusScale = scaleLinear()
			.domain([idfMin, idfMax])
			.range([4 * s.nodeScale, 14 * s.nodeScale])
			.clamp(true);
		const radiusScale = this.radiusScale;

		// SVG
		const svgSelection = select(container)
			.append("svg")
			.attr("width", "100%")
			.attr("height", "100%")
			.attr("viewBox", `0 0 ${width} ${height}`);

		this.svgEl = svgSelection.node() as SVGSVGElement;

		const g = svgSelection.append("g");

		// Zoom
		const zoomBehavior: ZoomBehavior<SVGSVGElement, unknown> = zoom<SVGSVGElement, unknown>()
			.scaleExtent([0.1, 8])
			.on("zoom", (event) => {
				g.attr("transform", event.transform.toString());
				this.currentZoomScale = event.transform.k;
				this.updateLabelOpacity();
			});
		svgSelection.call(zoomBehavior);
		svgSelection.call(zoomBehavior.transform, zoomIdentity);

		// Arrow key navigation (smooth continuous panning)
		container.setAttribute("tabindex", "-1");
		container.style.outline = "none";
		svgSelection.on("mousedown.focus", () => container.focus());
		const keysDown = new Set<string>();
		let panFrame = 0;
		const panLoop = () => {
			const speed = 5 / this.currentZoomScale;
			let dx = 0, dy = 0;
			if (keysDown.has("ArrowUp")) dy += speed;
			if (keysDown.has("ArrowDown")) dy -= speed;
			if (keysDown.has("ArrowLeft")) dx += speed;
			if (keysDown.has("ArrowRight")) dx -= speed;
			if (dx !== 0 || dy !== 0) {
				svgSelection.call(zoomBehavior.translateBy, dx, dy);
			}
			if (keysDown.size > 0) panFrame = requestAnimationFrame(panLoop);
		};
		this.registerDomEvent(container, "keydown", (e: KeyboardEvent) => {
			if (!["ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight"].includes(e.key)) return;
			e.preventDefault();
			e.stopPropagation();
			if (!keysDown.has(e.key)) {
				keysDown.add(e.key);
				if (keysDown.size === 1) panFrame = requestAnimationFrame(panLoop);
			}
		});
		this.registerDomEvent(container, "keyup", (e: KeyboardEvent) => {
			keysDown.delete(e.key);
			if (keysDown.size === 0) cancelAnimationFrame(panFrame);
		});

		// Click on background clears highlight
		svgSelection.on("click", () => {
			if (this.highlightedWord && this.nodeSelection && this.linkSelection) {
				this.highlightedWord = null;
				this.nodeSelection.classed("node-dimmed", false);
				this.linkSelection.classed("link-dimmed", false);
			}
		});

		// Links
		this.linkSelection = g
			.append("g")
			.selectAll<SVGLineElement, GraphLink>("line")
			.data(this.data.links)
			.join("line")
			.attr("class", "graph-link")
			.attr("stroke-width", s.linkThickness)
			.style("stroke-opacity", s.linkOpacity);
		const linkSelection = this.linkSelection;

		// Nodes
		this.nodeSelection = g
			.append("g")
			.selectAll<SVGGElement, GraphNode>("g")
			.data(this.data.nodes)
			.join("g")
			.attr("class", (d) =>
				d.type === "note" ? "node-group node-note-group" : "node-group node-word-group"
			);
		const nodeSelection = this.nodeSelection;

		// Circles
		nodeSelection
			.append("circle")
			.attr("r", (d) => {
				if (d.type === "word" && d.idf != null) return radiusScale(d.idf);
				return 5 * s.nodeScale;
			})
			.attr("class", (d) => (d.type === "note" ? "node-note" : "node-word"));

		// Labels
		nodeSelection
			.append("text")
			.attr("class", "node-label")
			.attr("dx", (d) => {
				const r = d.type === "word" && d.idf != null ? radiusScale(d.idf) : 5 * s.nodeScale;
				return r + 3;
			})
			.attr("dy", "0.35em")
			.text((d) => {
				if (d.type === "note" && !s.showNoteLabels) return "";
				if (d.type === "word" && !s.showWordLabels) return "";
				return d.label.length > 25 ? d.label.substring(0, 22) + "..." : d.label;
			});

		// Tooltip
		const tooltip = select(container)
			.append("div")
			.attr("class", "word-graph-tooltip")
			.style("position", "absolute")
			.style("display", "none")
			.style("background", "var(--background-primary)")
			.style("border", "1px solid var(--background-modifier-border)")
			.style("border-radius", "4px")
			.style("padding", "6px 10px")
			.style("font-size", "12px")
			.style("color", "var(--text-normal)")
			.style("pointer-events", "none")
			.style("z-index", "1000")
			.style("max-width", "300px");

		nodeSelection
			.on("mouseenter", (event, d) => {
				const el = tooltip.node() as HTMLElement;
				el.empty();
				if (d.type === "note") {
					el.appendText(d.filePath || d.label);
				} else {
					el.createEl("strong", { text: d.label });
					el.createEl("br");
					el.appendText(`IDF: ${d.idf?.toFixed(2)}`);
					el.createEl("br");
					el.appendText(`Found in ${d.docFrequency} notes`);
				}
				const rect = container.getBoundingClientRect();
				tooltip
					.style("display", "block")
					.style("left", event.clientX - rect.left + 12 + "px")
					.style("top", event.clientY - rect.top - 10 + "px");
			})
			.on("mouseleave", () => {
				tooltip.style("display", "none");
			});

		nodeSelection.on("click", (event, d) => {
			event.stopPropagation();
			if (d.type === "note" && d.filePath) {
				this.app.workspace.openLinkText(d.filePath.replace(/\.md$/, ""), "", true);
			} else if (d.type === "word") {
				this.toggleHighlight(d.id, nodeSelection, linkSelection);
			}
		});

		nodeSelection
			.filter((d) => d.type === "word")
			.on("contextmenu", (event, d) => {
				event.preventDefault();
				const menu = new Menu();
				menu.addItem((item) => {
					item.setTitle(`Add "${d.label}" to stopwords`).onClick(async () => {
						if (!this.plugin.settings.stopwords.includes(d.label)) {
							this.plugin.settings.stopwords.push(d.label);
							await this.plugin.saveSettings();
						}
					});
				});
				menu.showAtMouseEvent(event);
			});

		this.setupDrag(nodeSelection);

		// Force simulation
		const collidePad = Math.min(30, 300 / (this.data.nodes.length || 1));
		this.simulation = forceSimulation<GraphNode, GraphLink>(this.data.nodes)
			.force(
				"link",
				forceLink<GraphNode, GraphLink>(this.data.links)
					.id((d) => d.id)
					.distance(s.linkDistance)
			)
			.force("charge", forceManyBody().strength(-s.repelForce))
			.force("center", forceCenter(width / 2, height / 2).strength(s.centerForce))
			.force(
				"collide",
				forceCollide<GraphNode>().radius((d) => {
					if (d.type === "word" && d.idf != null) return radiusScale(d.idf) + collidePad;
					return 5 * s.nodeScale + collidePad;
				})
			)
			.on("tick", () => {
				linkSelection
					.attr("x1", (d) => ((d.source as GraphNode).x ?? 0))
					.attr("y1", (d) => ((d.source as GraphNode).y ?? 0))
					.attr("x2", (d) => ((d.target as GraphNode).x ?? 0))
					.attr("y2", (d) => ((d.target as GraphNode).y ?? 0));
				nodeSelection.attr("transform", (d) => `translate(${d.x ?? 0},${d.y ?? 0})`);
			});

		// Control panel (overlays the graph, top-right)
		this.buildControlPanel(container, width);
	}

	private buildControlPanel(container: HTMLElement, _width: number): void {
		const panel = container.createEl("div", { cls: "wg-controls" });

		const toggle = panel.createEl("div", { cls: "wg-controls-toggle" });
		toggle.innerHTML = `<svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 0 1 0 2.83 2 2 0 0 1-2.83 0l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 0 1-2 2 2 2 0 0 1-2-2v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 0 1-2.83 0 2 2 0 0 1 0-2.83l.06-.06A1.65 1.65 0 0 0 4.68 15a1.65 1.65 0 0 0-1.51-1H3a2 2 0 0 1-2-2 2 2 0 0 1 2-2h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 0 1 0-2.83 2 2 0 0 1 2.83 0l.06.06A1.65 1.65 0 0 0 9 4.68a1.65 1.65 0 0 0 1-1.51V3a2 2 0 0 1 2-2 2 2 0 0 1 2 2v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 0 1 2.83 0 2 2 0 0 1 0 2.83l-.06.06A1.65 1.65 0 0 0 19.4 9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 0 1 2 2 2 2 0 0 1-2 2h-.09a1.65 1.65 0 0 0-1.51 1z"/></svg>`;
		toggle.addEventListener("click", () => {
			this.panelOpen = !this.panelOpen;
			body.style.display = this.panelOpen ? "block" : "none";
		});

		const body = panel.createEl("div", { cls: "wg-controls-body" });
		body.style.display = this.panelOpen ? "block" : "none";

		const s = this.plugin.settings;

		this.addSlider(body, "Center force", s.centerForce, 0, 1, 0.05, (v) => {
			this.plugin.settings.centerForce = v;
			this.updateForces();
		});

		this.addSlider(body, "Repel force", s.repelForce, 0, 500, 10, (v) => {
			this.plugin.settings.repelForce = v;
			this.updateForces();
		});

		this.addSlider(body, "Link distance", s.linkDistance, 5, 300, 5, (v) => {
			this.plugin.settings.linkDistance = v;
			this.updateForces();
		});

		this.addSlider(body, "Link thickness", s.linkThickness, 0.5, 5, 0.5, (v) => {
			this.plugin.settings.linkThickness = v;
			this.updateLinkStyle();
		});

		this.addSlider(body, "Link opacity", s.linkOpacity, 0.05, 1, 0.05, (v) => {
			this.plugin.settings.linkOpacity = v;
			this.updateLinkStyle();
		});

		this.addSlider(body, "Node size", s.nodeScale, 0.3, 3, 0.1, (v) => {
			this.plugin.settings.nodeScale = v;
			this.updateNodeSize();
		});

		this.addSlider(body, "Label zoom threshold", s.labelScale, 0, 2, 0.1, (v) => {
			this.plugin.settings.labelScale = v;
			this.updateLabelOpacity();
		});

		// Label toggles
		const labelSection = body.createEl("div", { cls: "wg-control-row" });

		const noteLabel = labelSection.createEl("label", { cls: "wg-checkbox-label" });
		const noteCheck = noteLabel.createEl("input", { type: "checkbox" });
		noteCheck.checked = s.showNoteLabels;
		noteLabel.appendText(" Note labels");
		noteCheck.addEventListener("change", () => {
			this.plugin.settings.showNoteLabels = noteCheck.checked;
			this.updateLabels();
		});

		const wordLabel = labelSection.createEl("label", { cls: "wg-checkbox-label" });
		const wordCheck = wordLabel.createEl("input", { type: "checkbox" });
		wordCheck.checked = s.showWordLabels;
		wordLabel.appendText(" Word labels");
		wordCheck.addEventListener("change", () => {
			this.plugin.settings.showWordLabels = wordCheck.checked;
			this.updateLabels();
		});

		// Rebuild button
		const rebuildBtn = body.createEl("button", { text: "Rebuild graph", cls: "wg-rebuild-btn" });
		rebuildBtn.addEventListener("click", () => {
			this.plugin.buildGraph();
		});

		// Save on any interaction end (mouseup on sliders)
		body.addEventListener("mouseup", () => {
			this.plugin.saveSettings();
		});
		body.addEventListener("touchend", () => {
			this.plugin.saveSettings();
		});
	}

	private addSlider(
		parent: HTMLElement,
		label: string,
		value: number,
		min: number,
		max: number,
		step: number,
		onChange: (v: number) => void
	): void {
		const row = parent.createEl("div", { cls: "wg-control-row" });
		const header = row.createEl("div", { cls: "wg-control-header" });
		header.createEl("span", { text: label, cls: "wg-control-label" });
		const valueDisplay = header.createEl("span", {
			text: String(Math.round(value * 100) / 100),
			cls: "wg-control-value",
		});

		const input = row.createEl("input");
		input.type = "range";
		input.min = String(min);
		input.max = String(max);
		input.step = String(step);
		input.value = String(value);
		input.className = "wg-slider";

		input.addEventListener("input", () => {
			const v = parseFloat(input.value);
			valueDisplay.textContent = String(Math.round(v * 100) / 100);
			onChange(v);
		});
	}

	private updateForces(): void {
		if (!this.simulation) return;
		const s = this.plugin.settings;

		const linkForce = this.simulation.force("link") as ForceLink<GraphNode, GraphLink> | undefined;
		if (linkForce) linkForce.distance(s.linkDistance);

		this.simulation.force("charge", forceManyBody().strength(-s.repelForce));

		const width = this.svgEl?.viewBox?.baseVal?.width ?? 800;
		const height = this.svgEl?.viewBox?.baseVal?.height ?? 600;
		this.simulation.force("center", forceCenter(width / 2, height / 2).strength(s.centerForce));

		this.simulation.alpha(0.5).restart();
	}

	private updateLinkStyle(): void {
		if (!this.linkSelection) return;
		const s = this.plugin.settings;
		this.linkSelection
			.attr("stroke-width", s.linkThickness)
			.style("stroke-opacity", s.linkOpacity);
	}

	private updateNodeSize(): void {
		if (!this.nodeSelection || !this.radiusScale || !this.simulation) return;
		const s = this.plugin.settings;

		// Recompute radius scale with new nodeScale
		const idfValues = (this.data?.nodes ?? [])
			.filter((n) => n.type === "word" && n.idf != null)
			.map((n) => n.idf as number);
		const idfMin = idfValues.length > 0 ? Math.min(...idfValues) : 0;
		const idfMax = idfValues.length > 0 ? Math.max(...idfValues) : 1;
		this.radiusScale = scaleLinear()
			.domain([idfMin, idfMax])
			.range([4 * s.nodeScale, 14 * s.nodeScale])
			.clamp(true);
		const rs = this.radiusScale;

		this.nodeSelection.select("circle").attr("r", (d: GraphNode) => {
			if (d.type === "word" && d.idf != null) return rs(d.idf);
			return 5 * s.nodeScale;
		});

		this.nodeSelection.select("text").attr("dx", (d: GraphNode) => {
			const r = d.type === "word" && d.idf != null ? rs(d.idf) : 5 * s.nodeScale;
			return r + 3;
		});

		// Update collision radius
		const pad = Math.min(30, 300 / ((this.data?.nodes.length) || 1));
		this.simulation.force(
			"collide",
			forceCollide<GraphNode>().radius((d) => {
				if (d.type === "word" && d.idf != null) return rs(d.idf) + pad;
				return 5 * s.nodeScale + pad;
			})
		);
		this.simulation.alpha(0.3).restart();
	}

	private updateLabels(): void {
		if (!this.nodeSelection) return;
		const s = this.plugin.settings;
		this.nodeSelection.select("text").text((d: GraphNode) => {
			if (d.type === "note" && !s.showNoteLabels) return "";
			if (d.type === "word" && !s.showWordLabels) return "";
			return d.label.length > 25 ? d.label.substring(0, 22) + "..." : d.label;
		});
		this.plugin.saveSettings();
	}

	private updateLabelOpacity(): void {
		if (!this.nodeSelection) return;
		const threshold = this.plugin.settings.labelScale;
		const k = this.currentZoomScale;
		const opacity = Math.max(0, Math.min(1, (k - threshold) / 0.5));
		this.nodeSelection.selectAll<SVGTextElement, GraphNode>(".node-label")
			.style("opacity", opacity);
	}

	private toggleHighlight(
		wordId: string,
		nodeSelection: NodeSel,
		linkSelection: LinkSel
	): void {
		if (this.highlightedWord === wordId) {
			this.highlightedWord = null;
			nodeSelection.classed("node-dimmed", false);
			linkSelection.classed("link-dimmed", false);
			return;
		}

		this.highlightedWord = wordId;

		const connectedNotes = new Set<string>();
		if (this.data) {
			for (const link of this.data.links) {
				const srcId = typeof link.source === "string" ? link.source : (link.source as GraphNode).id;
				const tgtId = typeof link.target === "string" ? link.target : (link.target as GraphNode).id;
				if (srcId === wordId) connectedNotes.add(tgtId);
				if (tgtId === wordId) connectedNotes.add(srcId);
			}
		}

		nodeSelection.classed("node-dimmed", (d) => {
			if (d.id === wordId) return false;
			if (connectedNotes.has(d.id)) return false;
			return true;
		});

		linkSelection.classed("link-dimmed", (d) => {
			const srcId = typeof d.source === "string" ? d.source : (d.source as GraphNode).id;
			const tgtId = typeof d.target === "string" ? d.target : (d.target as GraphNode).id;
			return srcId !== wordId && tgtId !== wordId;
		});
	}

	private setupDrag(nodeSelection: NodeSel): void {
		let dragTarget: GraphNode | null = null;

		nodeSelection.on("mousedown.drag", (event: MouseEvent, d: GraphNode) => {
			dragTarget = d;
			d.fx = d.x;
			d.fy = d.y;
			if (this.simulation) this.simulation.alphaTarget(0.3).restart();
			event.stopPropagation();
		});

		select(document)
			.on("mousemove.wordgraph-drag", (event: MouseEvent) => {
				if (!dragTarget || !this.svgEl) return;

				const svgPoint = this.svgEl.createSVGPoint();
				svgPoint.x = event.clientX;
				svgPoint.y = event.clientY;

				const gElement = this.svgEl.querySelector("g");
				if (gElement) {
					const ctm = gElement.getScreenCTM();
					if (ctm) {
						const transformed = svgPoint.matrixTransform(ctm.inverse());
						dragTarget.fx = transformed.x;
						dragTarget.fy = transformed.y;
						return;
					}
				}

				const svgRect = this.svgEl.getBoundingClientRect();
				const viewBox = this.svgEl.viewBox.baseVal;
				const sx = viewBox.width / svgRect.width;
				const sy = viewBox.height / svgRect.height;
				dragTarget.fx = (event.clientX - svgRect.left) * sx;
				dragTarget.fy = (event.clientY - svgRect.top) * sy;
			})
			.on("mouseup.wordgraph-drag", () => {
				if (!dragTarget) return;
				if (this.simulation) this.simulation.alphaTarget(0);
				dragTarget.fx = null;
				dragTarget.fy = null;
				dragTarget = null;
			});
	}
}
