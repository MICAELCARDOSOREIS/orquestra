import type { Partitura } from "../../../../../shared/types.ts";
import { validatePartituraName, type PartituraNodeTemplate } from "./partitura-model.ts";

export const MAX_LAYOUT_BYTES = 1024 * 1024;
const FORMAT = "orquestra.layouts";
type Layout = Pick<Partitura, "name" | "description" | "nodes" | "edges">;

function object(value: unknown): Record<string, unknown> {
	if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error("Estrutura de layout inválida.");
	return value as Record<string, unknown>;
}

function list(value: unknown, max: number): unknown[] {
	if (!Array.isArray(value) || value.length > max) throw new Error(`Lista inválida ou acima de ${max} itens.`);
	return value;
}

function label(value: unknown, max = 160): string {
	if (typeof value !== "string" || !value.trim() || value.length > max || /[\x00-\x1f\x7f\u202a-\u202e\u2066-\u2069]/.test(value)) {
		throw new Error("Nome inválido no layout.");
	}
	return value.trim();
}

function dimension(value: unknown, min = -100000, max = 100000): number {
	if (typeof value !== "number" || !Number.isFinite(value) || value < min || value > max)
		throw new Error("Posição ou dimensão inválida no layout.");
	return Math.round(value);
}

function color(value: unknown) {
	if (typeof value !== "string" || !/^#[a-f0-9]{6}$/i.test(value)) throw new Error("Cor inválida no layout.");
	return value;
}

// A lista explícita impede que sessões, comandos, URLs e vínculos locais atravessem o arquivo.
function layoutNode(raw: unknown, index: number) {
	const node = object(raw);
	const kind = node.kind;
	if (kind !== "terminal" && kind !== "note" && kind !== "files" && kind !== "text" && kind !== "portal")
		throw new Error("Tipo de card desconhecido.");
	const templateBands = list(node.templateBands ?? [], 16).map((entry) => {
		const band = object(entry);
		return { name: label(band.name), color: color(band.color) };
	});
	return {
		kind,
		templateKey: label(node.templateKey, 100),
		name: label(node.name),
		x: dimension(node.x), y: dimension(node.y),
		width: dimension(node.width, 1, 8192), height: dimension(node.height, 1, 8192),
		zIndex: index + 1,
		accent: color(node.accent),
		...(templateBands.length ? { templateBands } : {}),
	} satisfies PartituraNodeTemplate;
}

function layout(raw: unknown): Layout {
	const item = object(raw);
	const name = label(item.name, 80);
	const error = validatePartituraName(name);
	if (error) throw new Error(error);
	const description = item.description ?? "";
	if (typeof description !== "string" || description.length > 1000) throw new Error("Descrição inválida no layout.");
	const nodes = list(item.nodes, 128).map(layoutNode);
	const keys = new Set(nodes.map((n) => n.templateKey));
	if (!nodes.length || keys.size !== nodes.length) throw new Error("Layout sem cards ou com chaves repetidas.");
	const edges = list(item.edges, 512).map((entry) => {
		const edge = object(entry);
		const fromKey = label(edge.fromKey, 100), toKey = label(edge.toKey, 100);
		if (fromKey === toKey || !keys.has(fromKey) || !keys.has(toKey)) throw new Error("Conexão inválida no layout.");
		return { fromKey, toKey };
	});
	return { name, description, nodes, edges };
}

function checkSize(text: string) {
	if (new TextEncoder().encode(text).length > MAX_LAYOUT_BYTES) throw new Error("O limite é de 1 MB por arquivo.");
}

export function exportLayouts(items: readonly Partitura[]): string {
	if (!items.length || items.length > 64) throw new Error("Selecione de 1 a 64 partituras usando os filtros.");
	const text = JSON.stringify({ format: FORMAT, version: 1, layouts: items.map(layout) }, null, 2);
	checkSize(text);
	return text;
}

export function importLayouts(text: string): Layout[] {
	checkSize(text);
	let parsed: unknown;
	try {
		parsed = JSON.parse(text);
	} catch {
		throw new Error("O arquivo não contém JSON válido.");
	}
	const data = object(parsed);
	if (data.format !== FORMAT || data.version !== 1) throw new Error("Formato ou versão de layout incompatível.");
	const items = list(data.layouts, 64).map(layout);
	if (!items.length) throw new Error("O arquivo não contém partituras.");
	return items.map((item) => ({
		...item,
		nodes: item.nodes.map((node) => {
			switch (node.kind) {
				case "terminal": return { ...node, preset: "shell", command: "" };
				case "portal": return { ...node, url: "about:blank", unloaded: true };
				case "note": return { ...node, content: "", locked: false };
				case "text": return { ...node, text: "" };
				case "files": return node;
			}
		}),
	}));
}
