import type {
	ActivePtyInfo,
	AppState,
	TerminalPreset,
} from "../../../../../shared/types.ts";
import type { RoleScope } from "../model/preset-model.ts";

export interface AccountSummary {
	account: string;
	presets: string[];
	nodes: number;
	activePtys: number;
}

export interface SkillPreviewState {
	path: string;
	content: string;
	truncated: boolean;
}

export interface PresetDraft {
	label: string;
	command: string;
	accent: string;
	description: string;
	account: string;
	maestro: boolean;
	chat: boolean;
	quickStart: boolean;
}

export interface RoleDraft {
	name: string;
	prompt: string;
	scope: RoleScope;
}

/** Serializa o rascunho de preset para comparação de alterações não salvas. */
export function serializePresetDraft(draft: PresetDraft): string {
	return JSON.stringify(draft);
}

/** Serializa o rascunho de role para comparação de alterações não salvas. */
export function serializeRoleDraft(draft: RoleDraft): string {
	return JSON.stringify(draft);
}

/** Calcula a cor de contraste (#111111 ou #ffffff) para o ícone sobre uma cor hexadecimal. */
export function getAccentContrastColor(hex: string): string {
	const match = /^#?([0-9a-f]{6})$/i.exec(hex);
	if (!match) return "#ffffff";
	const n = Number.parseInt(match[1]!, 16);
	const r = (n >> 16) & 255;
	const g = (n >> 8) & 255;
	const b = n & 255;
	return r * 0.299 + g * 0.587 + b * 0.114 > 150 ? "#111111" : "#ffffff";
}

/** Agrega presets, terminais configurados e PTYs ativos por conta/perfil. */
export function buildAccountSummaries(
	presets: readonly TerminalPreset[],
	workspaces: AppState["workspaces"],
	activePtys: Readonly<Record<string, ActivePtyInfo>>,
): AccountSummary[] {
	const map = new Map<string, AccountSummary>();
	const ensure = (label: string): AccountSummary => {
		const key = label.trim().toLowerCase();
		const existing = map.get(key);
		if (existing) return existing;
		const created: AccountSummary = {
			account: label.trim(),
			presets: [],
			nodes: 0,
			activePtys: 0,
		};
		map.set(key, created);
		return created;
	};
	for (const preset of presets) {
		if (!preset.account?.trim()) continue;
		const row = ensure(preset.account);
		if (!row.presets.includes(preset.label)) row.presets.push(preset.label);
	}
	for (const ws of workspaces) {
		for (const node of ws.nodes) {
			if (node.kind !== "terminal") continue;
			const preset = presets.find((p) => p.id === node.preset);
			const label = node.account?.trim() || preset?.account?.trim();
			if (!label) continue;
			const row = ensure(label);
			row.nodes += 1;
			if (activePtys[node.id]) row.activePtys += 1;
		}
	}
	return Array.from(map.values()).sort((a, b) => a.account.localeCompare(b.account, "pt-BR"));
}
