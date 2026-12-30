/**
 * Helpers puros de formatação rica para o modo Chat (LaTeX -> Unicode offline,
 * classificação/preview de anexos e segmentação de markdown/math/código).
 * Zero React, zero dependências externas.
 */

export type AttachmentKind = "image" | "pdf" | "html" | "code" | "file";

export interface ClassifiedAttachment {
	readonly kind: AttachmentKind;
	readonly name: string;
	readonly ext: string;
	readonly previewUrl?: string;
}

export type RichChatSegmentType =
	| "text"
	| "math-block"
	| "math-inline"
	| "code-block"
	| "code-inline"
	| "bold"
	| "link";

export interface RichChatSegment {
	readonly type: RichChatSegmentType;
	readonly content: string;
	readonly label?: string;
}

const IMAGE_EXTS = new Set(["png", "jpg", "jpeg", "gif", "webp", "svg", "bmp", "ico", "avif"]);
const PDF_EXTS = new Set(["pdf"]);
const HTML_EXTS = new Set(["html", "htm"]);
const CODE_EXTS = new Set([
	"ts",
	"tsx",
	"js",
	"jsx",
	"mjs",
	"cjs",
	"json",
	"css",
	"scss",
	"md",
	"py",
	"rs",
	"go",
	"java",
	"c",
	"cpp",
	"h",
	"hpp",
	"sh",
	"bash",
	"zsh",
	"yaml",
	"yml",
	"toml",
	"sql",
	"xml",
	"lua",
	"rb",
	"php",
]);

const LATEX_SYMBOLS: ReadonlyArray<readonly [string, string]> = [
	// Setas (mais longas primeiro para evitar colisão de prefixo)
	["\\Leftrightarrow", "⇔"],
	["\\leftrightarrow", "↔"],
	["\\Rightarrow", "⇒"],
	["\\Leftarrow", "⇐"],
	["\\rightarrow", "→"],
	["\\leftarrow", "←"],
	["\\to", "→"],
	// Gregas maiúsculas
	["\\Gamma", "Γ"],
	["\\Delta", "Δ"],
	["\\Theta", "Θ"],
	["\\Lambda", "Λ"],
	["\\Xi", "Ξ"],
	["\\Pi", "Π"],
	["\\Sigma", "Σ"],
	["\\Phi", "Φ"],
	["\\Psi", "Ψ"],
	["\\Omega", "Ω"],
	// Gregas minúsculas
	["\\varepsilon", "ε"],
	["\\varphi", "φ"],
	["\\omicron", "ο"],
	["\\upsilon", "υ"],
	["\\epsilon", "ε"],
	["\\lambda", "λ"],
	["\\alpha", "α"],
	["\\gamma", "γ"],
	["\\delta", "δ"],
	["\\theta", "θ"],
	["\\kappa", "κ"],
	["\\sigma", "σ"],
	["\\omega", "ω"],
	["\\beta", "β"],
	["\\zeta", "ζ"],
	["\\iota", "ι"],
	["\\eta", "η"],
	["\\rho", "ρ"],
	["\\tau", "τ"],
	["\\phi", "φ"],
	["\\chi", "χ"],
	["\\psi", "ψ"],
	["\\mu", "μ"],
	["\\nu", "ν"],
	["\\xi", "ξ"],
	["\\pi", "π"],
	// Operadores, relações e cálculo
	["\\subseteq", "⊆"],
	["\\emptyset", "∅"],
	["\\partial", "∂"],
	["\\approx", "≈"],
	["\\subset", "⊂"],
	["\\forall", "∀"],
	["\\exists", "∃"],
	["\\infty", "∞"],
	["\\equiv", "≡"],
	["\\times", "×"],
	["\\nabla", "∇"],
	["\\notin", "∉"],
	["\\cdot", "·"],
	["\\prod", "∏"],
	["\\leq", "≤"],
	["\\geq", "≥"],
	["\\neq", "≠"],
	["\\sum", "∑"],
	["\\int", "∫"],
	["\\div", "÷"],
	["\\cup", "∪"],
	["\\cap", "∩"],
	["\\le", "≤"],
	["\\ge", "≥"],
	["\\ne", "≠"],
	["\\pm", "±"],
	["\\mp", "∓"],
	["\\in", "∈"],
];

const SUPERSCRIPT_MAP: Record<string, string> = {
	"0": "⁰",
	"1": "¹",
	"2": "²",
	"3": "³",
	"4": "⁴",
	"5": "⁵",
	"6": "⁶",
	"7": "⁷",
	"8": "⁸",
	"9": "⁹",
	n: "ⁿ",
	i: "ⁱ",
	"+": "⁺",
	"-": "⁻",
	"=": "⁼",
	"(": "⁽",
	")": "⁾",
};

const SUBSCRIPT_MAP: Record<string, string> = {
	"0": "₀",
	"1": "₁",
	"2": "₂",
	"3": "₃",
	"4": "₄",
	"5": "₅",
	"6": "₆",
	"7": "₇",
	"8": "₈",
	"9": "₉",
	"+": "₊",
	"-": "₋",
	"=": "₌",
	"(": "₍",
	")": "₎",
	a: "ₐ",
	e: "ₑ",
	i: "ᵢ",
	j: "ⱼ",
	k: "ₖ",
	n: "ₙ",
	x: "ₓ",
};

function mapCharsIfAllSupported(raw: string, map: Record<string, string>): string | null {
	let out = "";
	for (const ch of raw) {
		const mapped = map[ch];
		if (!mapped) return null;
		out += mapped;
	}
	return out;
}

/**
 * Converte expressões LaTeX comuns em Unicode limpo para renderização offline sem KaTeX/CDN.
 */
export function formatLatexExpression(expr: string): string {
	let out = expr.trim();
	if (!out) return "";

	// Remove delimitadores de escala e espaçamento LaTeX (sem afetar \leftarrow / \rightarrow)
	out = out
		.replace(/\\left(?![a-zA-Z])\s*/g, "")
		.replace(/\\right(?![a-zA-Z])\s*/g, "")
		.replace(/\\[,;:!]/g, " ");

	// \frac{a}{b} -> (a)/(b) (itera para suportar aninhamento simples)
	let prev = "";
	while (out !== prev) {
		prev = out;
		out = out.replace(/\\frac\{([^{}]+)\}\{([^{}]+)\}/g, "($1)/($2)");
		out = out.replace(/\\sqrt\[([^{}\]]+)\]\{([^{}]+)\}/g, (_, deg: string, inner: string) => {
			const sup = mapCharsIfAllSupported(deg.trim(), SUPERSCRIPT_MAP);
			return `${sup ?? deg.trim()}√(${inner})`;
		});
		out = out.replace(/\\sqrt\{([^{}]+)\}/g, "√($1)");
	}

	// Substituição de comandos LaTeX por Unicode respeitando fronteira de palavra
	for (const [cmd, symbol] of LATEX_SYMBOLS) {
		const escaped = cmd.replace(/\\/g, "\\\\");
		out = out.replace(new RegExp(`${escaped}(?![a-zA-Z])`, "g"), symbol);
	}

	// Sobrescritos agrupados ^{...} e simples ^x
	out = out.replace(/\^\{([^{}]+)\}/g, (full, inner: string) => {
		const mapped = mapCharsIfAllSupported(inner, SUPERSCRIPT_MAP);
		return mapped ?? full;
	});
	out = out.replace(/\^([0-9ni+\-()])/g, (_, ch: string) => SUPERSCRIPT_MAP[ch] ?? `^${ch}`);

	// Subscritos agrupados _{...} e simples _x
	out = out.replace(/_\{([^{}]+)\}/g, (full, inner: string) => {
		const mapped = mapCharsIfAllSupported(inner, SUBSCRIPT_MAP);
		return mapped ?? full;
	});
	out = out.replace(/_([0-9aeijknx+\-()])/g, (_, ch: string) => SUBSCRIPT_MAP[ch] ?? `_${ch}`);

	return out.replace(/\s{2,}/g, " ").trim();
}

function toFilePreviewUrl(filePath: string): string {
	const trimmed = filePath.trim();
	if (/^file:\/\//i.test(trimmed)) return trimmed;
	const normalized = trimmed.replace(/\\/g, "/");
	const encoded = normalized
		.split("/")
		.map((seg, idx) => (idx === 0 && /^[a-zA-Z]:$/.test(seg) ? seg : encodeURIComponent(seg)))
		.join("/");
	return encoded.startsWith("/") ? `file://${encoded}` : `file:///${encoded}`;
}

/**
 * Classifica um caminho de anexo para exibição rica no chat.
 * `previewUrl` (`file://`) só é gerado para image, pdf e html.
 */
export function classifyAttachment(filePath: string): ClassifiedAttachment {
	const trimmed = filePath.trim();
	const normalized = trimmed.replace(/\\/g, "/");
	const parts = normalized.split("/");
	const name = parts[parts.length - 1] || trimmed;
	const dotIdx = name.lastIndexOf(".");
	const ext = dotIdx > 0 && dotIdx < name.length - 1 ? name.slice(dotIdx + 1).toLowerCase() : "";

	let kind: AttachmentKind = "file";
	if (IMAGE_EXTS.has(ext)) kind = "image";
	else if (PDF_EXTS.has(ext)) kind = "pdf";
	else if (HTML_EXTS.has(ext)) kind = "html";
	else if (CODE_EXTS.has(ext)) kind = "code";

	const supportsPreview = kind === "image" || kind === "pdf" || kind === "html";
	return {
		kind,
		name,
		ext,
		...(supportsPreview && trimmed ? { previewUrl: toFilePreviewUrl(trimmed) } : {}),
	};
}

const RICH_TOKEN_RE =
	/```(?:[^\n`]*\n)?([\s\S]*?)```|\$\$([\s\S]+?)\$\$|`([^`\n]+)`|(?<!\$)\$(?!\s)([^$\n]+?)(?<!\s)\$(?!\$)|\*\*([^*\n]+?)\*\*|\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)|(https?:\/\/[^\s<>()]+)/g;

/**
 * Segmenta uma mensagem de chat em blocos de texto, LaTeX (bloco/inline),
 * código (bloco/inline), negrito e links HTTP(S).
 */
export function parseRichChatSegments(text: string): RichChatSegment[] {
	if (!text) return [];

	const segments: RichChatSegment[] = [];
	let cursor = 0;

	for (const match of text.matchAll(RICH_TOKEN_RE)) {
		const index = match.index ?? 0;
		if (index > cursor) {
			segments.push({ type: "text", content: text.slice(cursor, index) });
		}

		if (match[1] !== undefined) {
			const codeBody = match[1].endsWith("\n") ? match[1].slice(0, -1) : match[1];
			segments.push({
				type: "code-block",
				content: codeBody,
				...(/^```mermaid\s*\n/i.test(match[0]) ? { label: "mermaid" } : {}),
			});
		} else if (match[2] !== undefined) {
			segments.push({ type: "math-block", content: match[2].trim() });
		} else if (match[3] !== undefined) {
			segments.push({ type: "code-inline", content: match[3] });
		} else if (match[4] !== undefined) {
			segments.push({ type: "math-inline", content: match[4].trim() });
		} else if (match[5] !== undefined) {
			segments.push({ type: "bold", content: match[5] });
		} else if (match[6] !== undefined && match[7] !== undefined) {
			segments.push({ type: "link", content: match[7], label: match[6] });
		} else if (match[8] !== undefined) {
			segments.push({ type: "link", content: match[8] });
		}

		cursor = index + match[0].length;
	}

	if (cursor < text.length) {
		segments.push({ type: "text", content: text.slice(cursor) });
	}

	return segments;
}
