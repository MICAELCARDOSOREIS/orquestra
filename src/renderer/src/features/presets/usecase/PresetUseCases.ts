import {
	DEFAULT_TERMINAL_PRESETS,
	type AgentRole,
	type AppState,
	type TerminalPreset,
	type TerminalPresetId,
} from "../../../../../shared/types.ts";
import { DomainError, ValidationError } from "../../../shared/errors/domain-errors.ts";
import {
	generatePresetSlug,
	validatePresetFields,
	validateRoleFields,
} from "../model/preset-model.ts";
import type {
	CreateRoleInput,
	IPresetUseCases,
	SavePresetInput,
	UpdateRoleInput,
} from "./IPresetUseCases.ts";

let seq = 0;

function uid(prefix: string): string {
	seq += 1;
	return `${prefix}-${Date.now().toString(36)}-${seq.toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
}

export class PresetUseCases implements IPresetUseCases {
	listPresets(state: AppState): readonly TerminalPreset[] {
		return state.presets;
	}

	savePreset(
		state: AppState,
		input: SavePresetInput,
	): { state: AppState; preset: TerminalPreset } {
		const error = validatePresetFields(input);
		if (error) throw new ValidationError(error);

		const explicitId = input.id?.trim();
		const id = explicitId
			? explicitId.toLowerCase()
			: generatePresetSlug(
					input.label,
					state.presets.map((p) => p.id),
				);

		const account = input.account?.trim();
		const preset: TerminalPreset = {
			id,
			label: input.label.trim(),
			command: input.command.trim(),
			accent: input.accent.trim().toLowerCase(),
			description: input.description?.trim() ?? "",
			...(input.maestro ? { maestro: true } : {}),
			...(input.chat ? { chat: true } : {}),
			quickStart: input.quickStart !== false,
			...(account ? { account } : {}),
		};

		const exists = state.presets.some((p) => p.id === preset.id);
		const nextPresets = exists
			? state.presets.map((p) => (p.id === preset.id ? preset : p))
			: [...state.presets, preset];

		return {
			preset,
			state: {
				...state,
				presets: nextPresets,
			},
		};
	}

	deletePreset(state: AppState, presetId: TerminalPresetId): AppState {
		if (presetId === "shell") {
			throw new DomainError(
				"O preset padrão de Terminal (shell) não pode ser removido.",
				"PROTECTED_PRESET",
			);
		}
		const exists = state.presets.some((p) => p.id === presetId);
		if (!exists) {
			throw new DomainError("Preset não encontrado.", "PRESET_NOT_FOUND");
		}
		if (state.presets.length <= 1) {
			throw new DomainError("Mantenha ao menos um preset configurado.", "LAST_PRESET");
		}
		return {
			...state,
			presets: state.presets.filter((p) => p.id !== presetId),
		};
	}

	movePreset(state: AppState, presetId: TerminalPresetId, direction: "up" | "down"): AppState {
		const index = state.presets.findIndex((p) => p.id === presetId);
		if (index === -1) {
			throw new DomainError("Preset não encontrado.", "PRESET_NOT_FOUND");
		}
		const targetIndex = direction === "up" ? index - 1 : index + 1;
		if (targetIndex < 0 || targetIndex >= state.presets.length) {
			return state;
		}
		const nextPresets = [...state.presets];
		const [moved] = nextPresets.splice(index, 1);
		if (!moved) return state;
		nextPresets.splice(targetIndex, 0, moved);
		return {
			...state,
			presets: nextPresets,
		};
	}

	reorderPresets(state: AppState, orderedIds: readonly TerminalPresetId[]): AppState {
		const byId = new Map(state.presets.map((p) => [p.id, p]));
		const seen = new Set<TerminalPresetId>();
		const nextPresets: TerminalPreset[] = [];
		for (const id of orderedIds) {
			const preset = byId.get(id);
			if (!preset || seen.has(id)) continue;
			seen.add(id);
			nextPresets.push(preset);
		}
		for (const preset of state.presets) {
			if (!seen.has(preset.id)) nextPresets.push(preset);
		}
		const unchanged =
			nextPresets.length === state.presets.length &&
			nextPresets.every((p, idx) => p.id === state.presets[idx]?.id);
		if (unchanged) return state;
		return {
			...state,
			presets: nextPresets,
		};
	}

	resetDefaultPresets(state: AppState): AppState {
		return {
			...state,
			presets: DEFAULT_TERMINAL_PRESETS.map((p) => ({ ...p })),
		};
	}

	listRoles(state: AppState, workspaceId: string): AgentRole[] {
		return state.roles.filter((r) => r.scope === "global" || r.workspaceId === workspaceId);
	}

	createRole(state: AppState, input: CreateRoleInput): { state: AppState; role: AgentRole } {
		const error = validateRoleFields(input);
		if (error) throw new ValidationError(error);

		const name = input.name.trim();
		const duplicated = state.roles.some(
			(r) =>
				r.name.trim().toLowerCase() === name.toLowerCase() &&
				r.scope === input.scope &&
				(input.scope === "global" || r.workspaceId === input.workspaceId),
		);
		if (duplicated) {
			throw new ValidationError(`Já existe uma role chamada "${name}" neste escopo.`);
		}

		const role: AgentRole = {
			id: uid("role"),
			name,
			prompt: input.prompt.trim(),
			scope: input.scope,
			workspaceId: input.scope === "workspace" ? input.workspaceId : undefined,
		};

		return {
			role,
			state: {
				...state,
				roles: [...state.roles, role],
			},
		};
	}

	updateRole(state: AppState, roleId: string, patch: UpdateRoleInput): AppState {
		const existing = state.roles.find((r) => r.id === roleId);
		if (!existing) {
			throw new DomainError("Role não encontrada.", "ROLE_NOT_FOUND");
		}

		const nextScope = patch.scope ?? existing.scope;
		const nextWorkspaceId =
			nextScope === "workspace" ? (patch.workspaceId ?? existing.workspaceId) : undefined;
		const nextName = patch.name !== undefined ? patch.name : existing.name;
		const nextPrompt = patch.prompt !== undefined ? patch.prompt : existing.prompt;

		const error = validateRoleFields({
			name: nextName,
			prompt: nextPrompt,
			scope: nextScope,
			workspaceId: nextWorkspaceId,
		});
		if (error) throw new ValidationError(error);

		return {
			...state,
			roles: state.roles.map((r) =>
				r.id === roleId
					? {
							...r,
							name: nextName.trim(),
							prompt: nextPrompt.trim(),
							scope: nextScope,
							workspaceId: nextWorkspaceId,
						}
					: r,
			),
		};
	}

	deleteRole(state: AppState, roleId: string): AppState {
		const exists = state.roles.some((r) => r.id === roleId);
		if (!exists) {
			throw new DomainError("Role não encontrada.", "ROLE_NOT_FOUND");
		}

		return {
			...state,
			roles: state.roles.filter((r) => r.id !== roleId),
			workspaces: state.workspaces.map((ws) => ({
				...ws,
				nodes: ws.nodes.map((node) =>
					node.kind === "terminal" && node.roleId === roleId
						? { ...node, roleId: undefined }
						: node,
				),
			})),
		};
	}
}
