import { useCallback, useMemo, useState } from "react";
import type { Floor, FloorScripts, Workspace } from "../../../../../shared/types.ts";
import { InfrastructureError } from "../../../shared/errors/domain-errors.ts";
import { plural } from "../../../shared/ui-format.ts";
import type {
	CreateFloorInput,
	DeleteFloorInput,
	IFloorUseCases,
	LandFloorInput,
	OpenFloorPrInput,
	UpdateFloorStatusInput,
} from "../usecase/IFloorUseCases.ts";

let registeredFloorUseCases: IFloorUseCases | null = null;

const unconfiguredFloorUseCases: IFloorUseCases = {
	listFloors: (workspace) => workspace.floors,
	createFloor: async () => {
		throw new InfrastructureError(
			"FloorUseCases não configurado. Injete via parâmetro ou registre no container DI.",
		);
	},
	landFloor: async () => {
		throw new InfrastructureError(
			"FloorUseCases não configurado. Injete via parâmetro ou registre no container DI.",
		);
	},
	deleteFloor: async () => {
		throw new InfrastructureError(
			"FloorUseCases não configurado. Injete via parâmetro ou registre no container DI.",
		);
	},
	unloadFloor: async () => {
		throw new InfrastructureError(
			"FloorUseCases não configurado. Injete via parâmetro ou registre no container DI.",
		);
	},
	setScripts: (workspace) => workspace,
	runFloor: () => {
		throw new InfrastructureError("FloorUseCases não configurado.");
	},
	openPr: async () => {
		throw new InfrastructureError("FloorUseCases não configurado.");
	},
	loadFloor: () => {
		throw new InfrastructureError(
			"FloorUseCases não configurado. Injete via parâmetro ou registre no container DI.",
		);
	},
	switchFloor: () => {
		throw new InfrastructureError(
			"FloorUseCases não configurado. Injete via parâmetro ou registre no container DI.",
		);
	},
	updateFloorStatus: () => {
		throw new InfrastructureError(
			"FloorUseCases não configurado. Injete via parâmetro ou registre no container DI.",
		);
	},
};

export function registerDefaultFloorUseCases(useCases: IFloorUseCases): void {
	registeredFloorUseCases = useCases;
}

export function getDefaultFloorUseCases(): IFloorUseCases {
	return registeredFloorUseCases ?? unconfiguredFloorUseCases;
}

export interface UseFloorsViewModelParams {
	readonly workspace: Workspace;
	readonly onWorkspaceChange: (nextWorkspace: Workspace) => void;
}

export interface FloorsViewModel {
	readonly floors: readonly Floor[];
	readonly activeFloor: Floor | null;
	readonly busyFloorId: string | null;
	readonly creating: boolean;
	readonly error: string | null;
	readonly notice: string | null;
	readonly createFloor: (input: CreateFloorInput) => Promise<Floor | null>;
	readonly landFloor: (input: LandFloorInput) => Promise<boolean>;
	readonly deleteFloor: (input: DeleteFloorInput) => Promise<boolean>;
	readonly unloadFloor: (floorId: string) => Promise<boolean>;
	readonly loadFloor: (floorId: string) => void;
	readonly switchFloor: (floorId: string) => void;
	readonly updateFloorStatus: (input: UpdateFloorStatusInput) => void;
	readonly setScripts: (scripts: FloorScripts) => void;
	readonly runFloor: (floorId: string) => string | null;
	readonly openPr: (input: OpenFloorPrInput) => Promise<boolean>;
	readonly clearFeedback: () => void;
}

export function useFloorsViewModel(
	{ workspace, onWorkspaceChange }: UseFloorsViewModelParams,
	useCases: IFloorUseCases = getDefaultFloorUseCases(),
): FloorsViewModel {
	const [creating, setCreating] = useState(false);
	const [busyFloorId, setBusyFloorId] = useState<string | null>(null);
	const [error, setError] = useState<string | null>(null);
	const [notice, setNotice] = useState<string | null>(null);

	const floors = useMemo(() => useCases.listFloors(workspace), [useCases, workspace]);
	const activeFloor = useMemo(
		() => floors.find((f) => f.id === workspace.activeFloorId) ?? floors[0] ?? null,
		[floors, workspace.activeFloorId],
	);

	const clearFeedback = useCallback(() => {
		setError(null);
		setNotice(null);
	}, []);

	const createFloor = useCallback(
		async (input: CreateFloorInput): Promise<Floor | null> => {
			setCreating(true);
			setError(null);
			setNotice(null);
			try {
				const { workspace: nextWorkspace, floor } = await useCases.createFloor(workspace, input);
				onWorkspaceChange(nextWorkspace);
				setNotice(`Andar "${floor.name}" criado.`);
				return floor;
			} catch (err) {
				setError(err instanceof Error ? err.message : "Não foi possível criar o andar.");
				return null;
			} finally {
				setCreating(false);
			}
		},
		[onWorkspaceChange, useCases, workspace],
	);

	const landFloor = useCallback(
		async (input: LandFloorInput): Promise<boolean> => {
			setBusyFloorId(input.floorId);
			setError(null);
			setNotice(null);
			try {
				const { workspace: nextWorkspace, message } = await useCases.landFloor(workspace, input);
				onWorkspaceChange(nextWorkspace);
				setNotice(message);
				return true;
			} catch (err) {
				setError(err instanceof Error ? err.message : "Não foi possível integrar o andar.");
				return false;
			} finally {
				setBusyFloorId(null);
			}
		},
		[onWorkspaceChange, useCases, workspace],
	);

	const deleteFloor = useCallback(
		async (input: DeleteFloorInput): Promise<boolean> => {
			setBusyFloorId(input.floorId);
			setError(null);
			setNotice(null);
			try {
				const nextWorkspace = await useCases.deleteFloor(workspace, input);
				onWorkspaceChange(nextWorkspace);
				setNotice("Andar removido do workspace.");
				return true;
			} catch (err) {
				setError(err instanceof Error ? err.message : "Não foi possível excluir o andar.");
				return false;
			} finally {
				setBusyFloorId(null);
			}
		},
		[onWorkspaceChange, useCases, workspace],
	);

	const unloadFloor = useCallback(
		async (floorId: string): Promise<boolean> => {
			setBusyFloorId(floorId);
			setError(null);
			setNotice(null);
			try {
				const { workspace: nextWorkspace, killedCount } = await useCases.unloadFloor(
					workspace,
					floorId,
				);
				onWorkspaceChange(nextWorkspace);
				setNotice(
					killedCount > 0
						? `Andar descarregado (${plural(killedCount, "processo encerrado", "processos encerrados")}).`
						: "Andar descarregado para economizar memória.",
				);
				return true;
			} catch (err) {
				setError(err instanceof Error ? err.message : "Não foi possível descarregar o andar.");
				return false;
			} finally {
				setBusyFloorId(null);
			}
		},
		[onWorkspaceChange, useCases, workspace],
	);

	const loadFloor = useCallback(
		(floorId: string) => {
			setError(null);
			setNotice(null);
			try {
				const nextWorkspace = useCases.loadFloor(workspace, floorId);
				onWorkspaceChange(nextWorkspace);
				setNotice("Andar reativado.");
			} catch (err) {
				setError(err instanceof Error ? err.message : "Não foi possível reativar o andar.");
			}
		},
		[onWorkspaceChange, useCases, workspace],
	);

	const switchFloor = useCallback(
		(floorId: string) => {
			setError(null);
			try {
				const nextWorkspace = useCases.switchFloor(workspace, floorId);
				if (nextWorkspace !== workspace) {
					onWorkspaceChange(nextWorkspace);
				}
			} catch (err) {
				setError(err instanceof Error ? err.message : "Não foi possível alternar o andar.");
			}
		},
		[onWorkspaceChange, useCases, workspace],
	);

	const updateFloorStatus = useCallback(
		(input: UpdateFloorStatusInput) => {
			setError(null);
			try {
				const nextWorkspace = useCases.updateFloorStatus(workspace, input);
				onWorkspaceChange(nextWorkspace);
			} catch (err) {
				setError(err instanceof Error ? err.message : "Não foi possível atualizar o status.");
			}
		},
		[onWorkspaceChange, useCases, workspace],
	);

	const setScripts = useCallback(
		(scripts: FloorScripts) => {
			setError(null);
			onWorkspaceChange(useCases.setScripts(workspace, scripts));
			setNotice("Automação salva.");
		},
		[onWorkspaceChange, useCases, workspace],
	);

	const runFloor = useCallback(
		(floorId: string): string | null => {
			setError(null);
			try {
				const { workspace: nextWorkspace, nodeId } = useCases.runFloor(workspace, floorId);
				onWorkspaceChange(nextWorkspace);
				return nodeId;
			} catch (err) {
				setError(err instanceof Error ? err.message : "Não foi possível executar.");
				return null;
			}
		},
		[onWorkspaceChange, useCases, workspace],
	);

	const openPr = useCallback(
		async (input: OpenFloorPrInput): Promise<boolean> => {
			setBusyFloorId(input.floorId);
			setError(null);
			setNotice(null);
			try {
				const { workspace: nextWorkspace, message } = await useCases.openPr(workspace, input);
				onWorkspaceChange(nextWorkspace);
				setNotice(message);
				return true;
			} catch (err) {
				setError(err instanceof Error ? err.message : "Não foi possível abrir o PR.");
				return false;
			} finally {
				setBusyFloorId(null);
			}
		},
		[onWorkspaceChange, useCases, workspace],
	);

	return {
		setScripts,
		runFloor,
		openPr,
		floors,
		activeFloor,
		busyFloorId,
		creating,
		error,
		notice,
		createFloor,
		landFloor,
		deleteFloor,
		unloadFloor,
		loadFloor,
		switchFloor,
		updateFloorStatus,
		clearFeedback,
	};
}
