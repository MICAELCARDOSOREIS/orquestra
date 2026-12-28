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
	"custom",
];

export type RoleScope = AgentRole["scope"];

const HEX_COLOR_RE = /^#[0-9a-f]{6}$/i;

export function isValidHexColor(raw: string): boolean {
	return HEX_COLOR_RE.test(raw.trim());
}

export function isValidPresetId(raw: string): raw is TerminalPresetId {
	return (TERMINAL_PRESET_IDS as readonly string[]).includes(raw);
}

export function validatePresetFields(input: {
	id: string;
	label: string;
	accent: string;
}): string | null {
	if (!isValidPresetId(input.id)) return "Identificador de preset inválido.";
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
