import type { AgentRole, TerminalPresetId } from "../../../../../shared/types.ts";

export const PRESET_ACCENT_PALETTE: readonly string[] = [
	"#3b82f6",
	"#60a5fa",
	"#f97316",
	"#10b981",
	"#a855f7",
	"#e879a0",
	"#facc15",
	"#a3a3a3",
];

export const TERMINAL_PRESET_IDS: readonly TerminalPresetId[] = [
	"antigravity",
	"claude",
	"codex",
	"opencode",
	"shell",
];

export type RoleScope = AgentRole["scope"];

const HEX_COLOR_RE = /^#[0-9a-f]{6}$/i;
const PRESET_SLUG_RE = /^[a-z0-9][a-z0-9_-]{0,47}$/i;

export function isValidHexColor(raw: string): boolean {
	return HEX_COLOR_RE.test(raw.trim());
}

export function isValidPresetId(raw: string): raw is TerminalPresetId {
	return PRESET_SLUG_RE.test(raw.trim());
}

/**
 * Gera um slug único para presets customizados ilimitados (correção do Bug #8).
 */
export function generatePresetSlug(label: string, existingIds: Iterable<string>): string {
	const used = new Set(Array.from(existingIds, (id) => id.trim().toLowerCase()));
	const baseRaw = label
		.normalize("NFD")
		.replace(/[\u0300-\u036f]/g, "")
		.toLowerCase()
		.replace(/[^a-z0-9]+/g, "-")
		.replace(/^-+|-+$/g, "")
		.slice(0, 40);
	const base = baseRaw || "preset";
	if (!used.has(base)) return base;

	let suffix = 2;
	while (used.has(`${base}-${suffix}`)) {
		suffix += 1;
	}
	return `${base}-${suffix}`;
}

export function validatePresetFields(input: {
	id?: string;
	label: string;
	accent: string;
}): string | null {
	if (input.id !== undefined && input.id.trim() && !isValidPresetId(input.id)) {
		return "Identificador de preset inválido. Use apenas letras, números, '-' ou '_'.";
	}
	if (!input.label.trim()) return "Informe um rótulo para o preset.";
	if (input.label.trim().length > 48) return "O rótulo do preset deve ter no máximo 48 caracteres.";
	if (!isValidHexColor(input.accent)) {
		return "Informe uma cor hexadecimal válida no formato #RRGGBB.";
	}
	return null;
}

export function validateRoleFields(input: {
	name: string;
	prompt: string;
	scope: RoleScope;
	workspaceId?: string;
}): string | null {
	if (!input.name.trim()) return "Informe um nome para a role.";
	if (input.name.trim().length > 60) return "O nome da role deve ter no máximo 60 caracteres.";
	if (!input.prompt.trim()) return "Informe o prompt de instruções da role.";
	if (input.scope === "workspace" && !input.workspaceId?.trim()) {
		return "Roles com escopo de workspace exigem um workspace selecionado.";
	}
	return null;
}
