import { useCallback, useEffect, useRef, useState } from "react";
import type { ActivePtyInfo, AppState, Workspace } from "../../../../../shared/types.ts";
import type { CreateWorkspaceInput, IWorkspaceUseCases } from "../usecase/IWorkspaceUseCases.ts";

export interface WorkspacesViewModel {
	state: AppState | null;
	homeDir: string;
	activePtys: Record<string, ActivePtyInfo>;
	loading: boolean;
	error: string | null;
	activeWorkspace: Workspace | null;
	commitState: (updater: (prev: AppState) => AppState) => void;
	createWorkspace: (input: CreateWorkspaceInput) => Workspace | null;
	renameWorkspace: (workspaceId: string, nextName: string) => void;
	deleteWorkspace: (workspaceId: string) => Promise<void>;
	createSpace: (name?: string) => void;
	unloadWorkspace: (workspaceId: string) => Promise<void>;
	killNode: (nodeId: string) => Promise<void>;
	pickDirectory: (defaultPath?: string) => Promise<string | null>;
	clearError: () => void;
}

export function useWorkspacesViewModel(useCases: IWorkspaceUseCases): WorkspacesViewModel {
	const [state, setState] = useState<AppState | null>(null);
	const [homeDir, setHomeDir] = useState("");
	const [activePtys, setActivePtys] = useState<Record<string, ActivePtyInfo>>({});
	const [loading, setLoading] = useState(true);
	const [error, setError] = useState<string | null>(null);
	const saveTimerRef = useRef<number | null>(null);

	useEffect(() => {
		let mounted = true;
		void useCases
			.bootstrap()
			.then(({ state: loaded, homeDir: home, activePtys: ptys }) => {
				if (!mounted) return;
				setState(loaded);
				setHomeDir(home);
				setActivePtys(ptys);
				setLoading(false);
			})
			.catch((err) => {
				if (!mounted) return;
				setError(err instanceof Error ? err.message : "Falha ao carregar o Orquestra.");
				setLoading(false);
			});

		const offState = useCases.subscribeState((nextState) => {
			if (mounted) setState(nextState);
		});

		const offStatus = useCases.subscribePtyStatus((ev) => {
			if (!mounted) return;
			setActivePtys((prev) => {
				const next = { ...prev };
				if (ev.status === "running" && ev.pid !== undefined) {
					next[ev.nodeId] = { workspaceId: ev.workspaceId, pid: ev.pid };
				} else {
					delete next[ev.nodeId];
				}
				return next;
			});
		});

		return () => {
			mounted = false;
			offState();
			offStatus();
		};
	}, [useCases]);

	const scheduleSave = useCallback(
		(nextState: AppState) => {
			if (saveTimerRef.current !== null) window.clearTimeout(saveTimerRef.current);
			saveTimerRef.current = window.setTimeout(() => {
				void useCases.persist(nextState).catch((err) => {
					setError(err instanceof Error ? err.message : "Falha ao salvar estado.");
				});
			}, 200);
		},
		[useCases],
	);

	const commitState = useCallback(
		(updater: (prev: AppState) => AppState) => {
			setState((prev) => {
				if (!prev) return prev;
				const next = updater(prev);
				scheduleSave(next);
				return next;
			});
		},
		[scheduleSave],
	);

	const createWorkspace = useCallback(
		(input: CreateWorkspaceInput): Workspace | null => {
			if (!state) return null;
			try {
				setError(null);
				const { state: next, created } = useCases.createWorkspace(state, input);
				setState(next);
				scheduleSave(next);
				return created;
			} catch (err) {
				setError(err instanceof Error ? err.message : "Não foi possível criar workspace.");
				return null;
			}
		},
		[scheduleSave, state, useCases],
	);

	const renameWorkspace = useCallback(
		(workspaceId: string, nextName: string) => {
			try {
				setError(null);
				commitState((prev) => useCases.renameWorkspace(prev, workspaceId, nextName));
			} catch (err) {
				setError(err instanceof Error ? err.message : "Não foi possível renomear workspace.");
			}
		},
		[commitState, useCases],
	);

	const deleteWorkspace = useCallback(
		async (workspaceId: string) => {
			if (!state) return;
			try {
				setError(null);
				const next = await useCases.deleteWorkspace(state, workspaceId);
				setState(next);
				scheduleSave(next);
			} catch (err) {
				setError(err instanceof Error ? err.message : "Não foi possível excluir workspace.");
			}
		},
		[scheduleSave, state, useCases],
	);

	const createSpace = useCallback(
		(name?: string) => {
			commitState((prev) => useCases.createSpace(prev, name));
		},
		[commitState, useCases],
	);

	const unloadWorkspace = useCallback(
		async (workspaceId: string) => {
			await useCases.unloadWorkspace(workspaceId);
		},
		[useCases],
	);

	const killNode = useCallback(
		async (nodeId: string) => {
			await useCases.killNode(nodeId);
		},
		[useCases],
	);

	const pickDirectory = useCallback(
		(defaultPath?: string) => useCases.pickDirectory(defaultPath),
		[useCases],
	);

	const activeWorkspace = state
		? (state.workspaces.find((w) => w.id === state.activeWorkspaceId) ?? state.workspaces[0] ?? null)
		: null;

	return {
		state,
		homeDir,
		activePtys,
		loading,
		error,
		activeWorkspace,
		commitState,
		createWorkspace,
		renameWorkspace,
		deleteWorkspace,
		createSpace,
		unloadWorkspace,
		killNode,
		pickDirectory,
		clearError: () => setError(null),
	};
}
