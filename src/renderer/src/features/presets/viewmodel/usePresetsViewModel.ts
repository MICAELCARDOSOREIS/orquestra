import { useCallback, useMemo, useState } from "react";
import type {
	AgentRole,
	AppState,
	TerminalPreset,
	TerminalPresetId,
} from "../../../../../shared/types.ts";
import type {
	CreateRoleInput,
	IPresetUseCases,
	SavePresetInput,
	UpdateRoleInput,
} from "../usecase/IPresetUseCases.ts";
import { PresetUseCases } from "../usecase/PresetUseCases.ts";

const defaultPresetUseCases: IPresetUseCases = new PresetUseCases();

export type PresetsModalTab = "presets" | "roles" | "skills" | "accounts";

export interface UsePresetsViewModelParams {
	readonly state: AppState;
	readonly workspaceId: string;
	readonly onStateChange: (nextState: AppState) => void;
}

export interface PresetsViewModel {
	readonly activeTab: PresetsModalTab;
	readonly setActiveTab: (tab: PresetsModalTab) => void;
	readonly presets: readonly TerminalPreset[];
	readonly roles: readonly AgentRole[];
	readonly error: string | null;
	readonly notice: string | null;
	readonly savePreset: (input: SavePresetInput) => TerminalPreset | null;
	readonly deletePreset: (presetId: TerminalPresetId) => void;
	readonly movePreset: (presetId: TerminalPresetId, direction: "up" | "down") => void;
	readonly reorderPresets: (orderedIds: readonly TerminalPresetId[]) => void;
	readonly resetDefaultPresets: () => void;
	readonly createRole: (input: Omit<CreateRoleInput, "workspaceId">) => AgentRole | null;
	readonly updateRole: (roleId: string, patch: UpdateRoleInput) => boolean;
	readonly deleteRole: (roleId: string) => void;
	readonly clearFeedback: () => void;
}

export function usePresetsViewModel(
	{ state, workspaceId, onStateChange }: UsePresetsViewModelParams,
	useCases: IPresetUseCases = defaultPresetUseCases,
): PresetsViewModel {
	const [activeTab, setActiveTab] = useState<PresetsModalTab>("presets");
	const [error, setError] = useState<string | null>(null);
	const [notice, setNotice] = useState<string | null>(null);

	const presets = useMemo(() => useCases.listPresets(state), [state, useCases]);
	const roles = useMemo(
		() => useCases.listRoles(state, workspaceId),
		[state, useCases, workspaceId],
	);

	const clearFeedback = useCallback(() => {
		setError(null);
		setNotice(null);
	}, []);

	const savePreset = useCallback(
		(input: SavePresetInput): TerminalPreset | null => {
			setError(null);
			setNotice(null);
			try {
				const { state: nextState, preset } = useCases.savePreset(state, input);
				onStateChange(nextState);
				setNotice(`Preset "${preset.label}" salvo.`);
				return preset;
			} catch (err) {
				setError(err instanceof Error ? err.message : "Não foi possível salvar o preset.");
				return null;
			}
		},
		[onStateChange, state, useCases],
	);

	const deletePreset = useCallback(
		(presetId: TerminalPresetId) => {
			setError(null);
			setNotice(null);
			try {
				const nextState = useCases.deletePreset(state, presetId);
				onStateChange(nextState);
				setNotice("Preset removido.");
			} catch (err) {
				setError(err instanceof Error ? err.message : "Não foi possível remover o preset.");
			}
		},
		[onStateChange, state, useCases],
	);

	const movePreset = useCallback(
		(presetId: TerminalPresetId, direction: "up" | "down") => {
			setError(null);
			setNotice(null);
			try {
				const nextState = useCases.movePreset(state, presetId, direction);
				if (nextState !== state) {
					onStateChange(nextState);
					setNotice("Ordem dos presets atualizada.");
				}
			} catch (err) {
				setError(err instanceof Error ? err.message : "Não foi possível mover o preset.");
			}
		},
		[onStateChange, state, useCases],
	);

	const reorderPresets = useCallback(
		(orderedIds: readonly TerminalPresetId[]) => {
			setError(null);
			setNotice(null);
			try {
				const nextState = useCases.reorderPresets(state, orderedIds);
				if (nextState !== state) {
					onStateChange(nextState);
					setNotice("Ordem dos presets atualizada.");
				}
			} catch (err) {
				setError(err instanceof Error ? err.message : "Não foi possível reordenar os presets.");
			}
		},
		[onStateChange, state, useCases],
	);

	const resetDefaultPresets = useCallback(() => {
		setError(null);
		const nextState = useCases.resetDefaultPresets(state);
		onStateChange(nextState);
		setNotice("Presets restaurados para o padrão do Orquestra.");
	}, [onStateChange, state, useCases]);

	const createRole = useCallback(
		(input: Omit<CreateRoleInput, "workspaceId">): AgentRole | null => {
			setError(null);
			setNotice(null);
			try {
				const { state: nextState, role } = useCases.createRole(state, {
					...input,
					workspaceId: input.scope === "workspace" ? workspaceId : undefined,
				});
				onStateChange(nextState);
				setNotice(`Role "${role.name}" criada.`);
				return role;
			} catch (err) {
				setError(err instanceof Error ? err.message : "Não foi possível criar a role.");
				return null;
			}
		},
		[onStateChange, state, useCases, workspaceId],
	);

	const updateRole = useCallback(
		(roleId: string, patch: UpdateRoleInput): boolean => {
			setError(null);
			setNotice(null);
			try {
				const nextState = useCases.updateRole(state, roleId, {
					...patch,
					workspaceId: patch.scope === "workspace" ? workspaceId : patch.workspaceId,
				});
				onStateChange(nextState);
				setNotice("Role atualizada.");
				return true;
			} catch (err) {
				setError(err instanceof Error ? err.message : "Não foi possível atualizar a role.");
				return false;
			}
		},
		[onStateChange, state, useCases, workspaceId],
	);

	const deleteRole = useCallback(
		(roleId: string) => {
			setError(null);
			setNotice(null);
			try {
				const nextState = useCases.deleteRole(state, roleId);
				onStateChange(nextState);
				setNotice("Role excluída.");
			} catch (err) {
				setError(err instanceof Error ? err.message : "Não foi possível excluir a role.");
			}
		},
		[onStateChange, state, useCases],
	);

	return {
		activeTab,
		setActiveTab,
		presets,
		roles,
		error,
		notice,
		savePreset,
		deletePreset,
		movePreset,
		reorderPresets,
		resetDefaultPresets,
		createRole,
		updateRole,
		deleteRole,
		clearFeedback,
	};
}
