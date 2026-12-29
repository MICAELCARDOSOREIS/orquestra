import type {
	AgentRole,
	AppState,
	TerminalPreset,
	TerminalPresetId,
} from "../../../../../shared/types.ts";
import type { RoleScope } from "../model/preset-model.ts";

export interface SavePresetInput {
	/** Omitir (ou string vazia) para criar um novo preset customizado com slug único. */
	readonly id?: TerminalPresetId;
	readonly label: string;
	readonly command: string;
	readonly accent: string;
	readonly description?: string;
	readonly maestro?: boolean;
	readonly chat?: boolean;
	readonly quickStart?: boolean;
	readonly account?: string;
}

export interface CreateRoleInput {
	readonly name: string;
	readonly prompt: string;
	readonly scope: RoleScope;
	readonly workspaceId?: string;
}

export interface UpdateRoleInput {
	readonly name?: string;
	readonly prompt?: string;
	readonly scope?: RoleScope;
	readonly workspaceId?: string;
}

export interface IPresetUseCases {
	listPresets(state: AppState): readonly TerminalPreset[];
	savePreset(state: AppState, input: SavePresetInput): { state: AppState; preset: TerminalPreset };
	deletePreset(state: AppState, presetId: TerminalPresetId): AppState;
	movePreset(state: AppState, presetId: TerminalPresetId, direction: "up" | "down"): AppState;
	reorderPresets(state: AppState, orderedIds: readonly TerminalPresetId[]): AppState;
	resetDefaultPresets(state: AppState): AppState;
	listRoles(state: AppState, workspaceId: string): AgentRole[];
	createRole(state: AppState, input: CreateRoleInput): { state: AppState; role: AgentRole };
	updateRole(state: AppState, roleId: string, patch: UpdateRoleInput): AppState;
	deleteRole(state: AppState, roleId: string): AppState;
}
