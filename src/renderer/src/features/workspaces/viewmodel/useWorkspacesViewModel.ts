import { useCallback, useEffect, useRef, useState } from "react";
import type {
	ActivePtyInfo,
	AppState,
	Band,
	ChatThreadColor,
	PortalNode,
	RemoteSpaceConfig,
	TextNode,
	Workspace,
} from "../../../../../shared/types.ts";
import { StateSyncCoordinator } from "../model/state-sync.ts";
import { useWorkspaceHistory } from "./useWorkspaceHistory.ts";
import type {
	AddDrawingStrokeInput,
	AppendChatMessageInput,
	CreateWorkspaceInput,
	EditSpacePatch,
	IWorkspaceUseCases,
	MoveWorkspaceTarget,
} from "../usecase/IWorkspaceUseCases.ts";

export interface WorkspacesViewModel {
	state: AppState | null;
	homeDir: string;
	activePtys: Record<string, ActivePtyInfo>;
	loading: boolean;
	error: string | null;
	activeWorkspace: Workspace | null;
	commitState: (updater: (prev: AppState) => AppState) => void;
	canUndo: boolean;
	canRedo: boolean;
	/** Desfaz (ou refaz) a última edição do andar atual; `null` quando não há o que desfazer. */
	travel: (redo: boolean) => AppState | null;

	// Spaces
	createSpace: (name?: string, color?: string, icon?: string) => void;
	editSpace: (spaceId: string, patch: EditSpacePatch) => void;
	deleteSpace: (spaceId: string) => void;

	// Workspaces
	createWorkspace: (input: CreateWorkspaceInput) => Workspace | null;
	renameWorkspace: (workspaceId: string, nextName: string) => void;
	deleteWorkspace: (workspaceId: string) => Promise<void>;
	togglePinWorkspace: (workspaceId: string) => void;
	moveWorkspace: (workspaceId: string, target: MoveWorkspaceTarget) => void;
	duplicateWorkspace: (sourceId: string, name: string, rootDir: string) => Workspace | null;
	unloadWorkspace: (workspaceId: string) => Promise<void>;
	killNode: (nodeId: string) => Promise<void>;
	pickDirectory: (defaultPath?: string) => Promise<string | null>;
	testRemoteSpace: (remote: RemoteSpaceConfig) => Promise<{ ok: boolean; message?: string; error?: string }>;

	// Bands
	createBand: (name: string, memberIds: string[], color?: string) => Band | null;
	addNodeToBand: (bandId: string, nodeId: string) => void;
	removeNodeFromBand: (bandId: string, nodeId: string) => void;
	dissolveBand: (bandId: string) => void;

	// Drawings
	addDrawingStroke: (stroke: AddDrawingStrokeInput) => void;
	clearFloorDrawings: (floorId?: string) => void;

	// TextNode
	addTextNode: (x: number, y: number, text?: string) => TextNode | null;

	// Stacks / Fichários & Portal
	stackNodes: (nodeIds: string[], stackName: string) => void;
	unstackNode: (nodeId: string) => void;
	duplicatePortal: (portalId: string) => PortalNode | null;

	// Chat & Maestro / Role em TerminalNode
	toggleTerminalChat: (nodeId: string) => void;
	setTerminalThread: (nodeId: string, thread: ChatThreadColor) => void;
	appendChatMessage: (nodeId: string, msg: AppendChatMessageInput) => void;
	answerChatQuestion: (nodeId: string, messageId: string, selectedLabel: string) => void;
	toggleTerminalMaestro: (nodeId: string) => void;
	assignTerminalRole: (nodeId: string, roleId?: string) => void;

	clearError: () => void;
}

export function useWorkspacesViewModel(useCases: IWorkspaceUseCases): WorkspacesViewModel {
	const [state, setState] = useState<AppState | null>(null);
	const [homeDir, setHomeDir] = useState("");
	const [activePtys, setActivePtys] = useState<Record<string, ActivePtyInfo>>({});
	const [loading, setLoading] = useState(true);
	const [error, setError] = useState<string | null>(null);
	const syncRef = useRef<StateSyncCoordinator | null>(null);
	const { trackLocal, trackOther, travel: travelHistory, canUndo, canRedo } = useWorkspaceHistory(state);

	useEffect(() => {
		let mounted = true;
		const coordinator = new StateSyncCoordinator({
			debounceMs: 200,
			persist: (payload) => useCases.persist(payload),
			onRevisionUpdated: (revision) => {
				if (!mounted) return;
				setState((prev) => {
					if (!prev) return prev;
					if ((prev.revision ?? 0) >= revision) return prev;
					const next = { ...prev, revision };
					trackOther(prev, next);
					return next;
				});
			},
			onError: (err) => {
				if (!mounted) return;
				setError(err instanceof Error ? err.message : "Falha ao salvar estado.");
			},
		});
		syncRef.current = coordinator;

		void useCases
			.bootstrap()
			.then(({ state: loaded, homeDir: home, activePtys: ptys }) => {
				if (!mounted) return;
				coordinator.reset(loaded);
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
			if (!mounted) return;
			// Dentro do updater para que edições locais já enfileiradas sejam mescladas antes.
			setState((prev) => {
				const next = coordinator.handleIncomingMainState(nextState);
				trackOther(prev, next);
				return next;
			});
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

		const flush = () => coordinator.flush();
		window.addEventListener("beforeunload", flush);

		return () => {
			mounted = false;
			window.removeEventListener("beforeunload", flush);
			coordinator.dispose();
			syncRef.current = null;
			offState();
			offStatus();
		};
	}, [useCases, trackOther]);

	const scheduleSave = useCallback((nextState: AppState) => {
		syncRef.current?.scheduleSave(nextState);
	}, []);

	const commitState = useCallback(
		(updater: (prev: AppState) => AppState) => {
			setState((prev) => {
				if (!prev) return prev;
				try {
					const next = updater(prev);
					trackLocal(prev, next);
					scheduleSave(next);
					return next;
				} catch (err) {
					setError(err instanceof Error ? err.message : "Operação inválida no estado.");
					return prev;
				}
			});
		},
		[scheduleSave, trackLocal],
	);

	const travel = useCallback(
		(redo: boolean): AppState | null => {
			const apply = state ? travelHistory(state, redo) : null;
			if (!state || !apply) return null;
			setState((prev) => {
				if (!prev) return prev;
				const next = apply(prev);
				trackOther(prev, next);
				scheduleSave(next);
				return next;
			});
			return apply(state);
		},
		[scheduleSave, state, trackOther, travelHistory],
	);

	const activeWorkspace = state
		? (state.workspaces.find((w) => w.id === state.activeWorkspaceId) ?? state.workspaces[0] ?? null)
		: null;

	const activeWorkspaceId = activeWorkspace?.id ?? null;

	// ─────────────────────────── Spaces ───────────────────────────

	const createSpace = useCallback(
		(name?: string, color?: string, icon?: string) => {
			setError(null);
			commitState((prev) => useCases.createSpace(prev, name, color, icon));
		},
		[commitState, useCases],
	);

	const editSpace = useCallback(
		(spaceId: string, patch: EditSpacePatch) => {
			setError(null);
			commitState((prev) => useCases.editSpace(prev, spaceId, patch));
		},
		[commitState, useCases],
	);

	const deleteSpace = useCallback(
		(spaceId: string) => {
			setError(null);
			commitState((prev) => useCases.deleteSpace(prev, spaceId));
		},
		[commitState, useCases],
	);

	// ─────────────────────────── Workspaces ───────────────────────────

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
			setError(null);
			commitState((prev) => useCases.renameWorkspace(prev, workspaceId, nextName));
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

	const togglePinWorkspace = useCallback(
		(workspaceId: string) => {
			setError(null);
			commitState((prev) => useCases.togglePinWorkspace(prev, workspaceId));
		},
		[commitState, useCases],
	);

	const moveWorkspace = useCallback(
		(workspaceId: string, target: MoveWorkspaceTarget) => {
			setError(null);
			commitState((prev) => useCases.moveWorkspace(prev, workspaceId, target));
		},
		[commitState, useCases],
	);

	const duplicateWorkspace = useCallback(
		(sourceId: string, name: string, rootDir: string): Workspace | null => {
			if (!state) return null;
			try {
				setError(null);
				const { state: next, created } = useCases.duplicateWorkspace(state, sourceId, name, rootDir);
				setState(next);
				scheduleSave(next);
				return created;
			} catch (err) {
				setError(err instanceof Error ? err.message : "Não foi possível duplicar workspace.");
				return null;
			}
		},
		[scheduleSave, state, useCases],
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

	const testRemoteSpace = useCallback(
		(remote: RemoteSpaceConfig) => useCases.testRemoteSpace(remote),
		[useCases],
	);

	// ─────────────────────────── Bands ───────────────────────────

	const createBand = useCallback(
		(name: string, memberIds: string[], color?: string): Band | null => {
			if (!state || !activeWorkspaceId) return null;
			try {
				setError(null);
				const { state: next, band } = useCases.createBand(
					state,
					activeWorkspaceId,
					name,
					memberIds,
					color,
				);
				setState(next);
				scheduleSave(next);
				return band;
			} catch (err) {
				setError(err instanceof Error ? err.message : "Não foi possível criar o grupo.");
				return null;
			}
		},
		[activeWorkspaceId, scheduleSave, state, useCases],
	);

	const addNodeToBand = useCallback(
		(bandId: string, nodeId: string) => {
			if (!activeWorkspaceId) return;
			setError(null);
			commitState((prev) => useCases.addNodeToBand(prev, activeWorkspaceId, bandId, nodeId));
		},
		[activeWorkspaceId, commitState, useCases],
	);

	const removeNodeFromBand = useCallback(
		(bandId: string, nodeId: string) => {
			if (!activeWorkspaceId) return;
			setError(null);
			commitState((prev) => useCases.removeNodeFromBand(prev, activeWorkspaceId, bandId, nodeId));
		},
		[activeWorkspaceId, commitState, useCases],
	);

	const dissolveBand = useCallback(
		(bandId: string) => {
			if (!activeWorkspaceId) return;
			setError(null);
			commitState((prev) => useCases.dissolveBand(prev, activeWorkspaceId, bandId));
		},
		[activeWorkspaceId, commitState, useCases],
	);

	// ─────────────────────────── Drawings ───────────────────────────

	const addDrawingStroke = useCallback(
		(stroke: AddDrawingStrokeInput) => {
			if (!activeWorkspaceId) return;
			setError(null);
			commitState((prev) => useCases.addDrawingStroke(prev, activeWorkspaceId, stroke));
		},
		[activeWorkspaceId, commitState, useCases],
	);

	const clearFloorDrawings = useCallback(
		(floorId?: string) => {
			if (!activeWorkspaceId) return;
			setError(null);
			commitState((prev) => useCases.clearFloorDrawings(prev, activeWorkspaceId, floorId));
		},
		[activeWorkspaceId, commitState, useCases],
	);

	// ─────────────────────────── TextNode ───────────────────────────

	const addTextNode = useCallback(
		(x: number, y: number, text?: string): TextNode | null => {
			if (!state || !activeWorkspaceId) return null;
			try {
				setError(null);
				const { state: next, created } = useCases.addTextNode(state, activeWorkspaceId, x, y, text);
				setState(next);
				scheduleSave(next);
				return created;
			} catch (err) {
				setError(err instanceof Error ? err.message : "Não foi possível adicionar texto.");
				return null;
			}
		},
		[activeWorkspaceId, scheduleSave, state, useCases],
	);

	// ─────────────────────────── Stacks / Portal ───────────────────────────

	const stackNodes = useCallback(
		(nodeIds: string[], stackName: string) => {
			if (!activeWorkspaceId) return;
			setError(null);
			commitState((prev) => useCases.stackNodes(prev, activeWorkspaceId, nodeIds, stackName));
		},
		[activeWorkspaceId, commitState, useCases],
	);

	const unstackNode = useCallback(
		(nodeId: string) => {
			if (!activeWorkspaceId) return;
			setError(null);
			commitState((prev) => useCases.unstackNode(prev, activeWorkspaceId, nodeId));
		},
		[activeWorkspaceId, commitState, useCases],
	);

	const duplicatePortal = useCallback(
		(portalId: string): PortalNode | null => {
			if (!state || !activeWorkspaceId) return null;
			try {
				setError(null);
				const { state: next, created } = useCases.duplicatePortal(
					state,
					activeWorkspaceId,
					portalId,
				);
				setState(next);
				scheduleSave(next);
				return created;
			} catch (err) {
				setError(err instanceof Error ? err.message : "Não foi possível duplicar portal.");
				return null;
			}
		},
		[activeWorkspaceId, scheduleSave, state, useCases],
	);

	// ─────────────────────────── Chat & Maestro / Role ───────────────────────────

	const toggleTerminalChat = useCallback(
		(nodeId: string) => {
			if (!activeWorkspaceId) return;
			setError(null);
			commitState((prev) => useCases.toggleTerminalChat(prev, activeWorkspaceId, nodeId));
		},
		[activeWorkspaceId, commitState, useCases],
	);

	const setTerminalThread = useCallback(
		(nodeId: string, thread: ChatThreadColor) => {
			if (!activeWorkspaceId) return;
			setError(null);
			commitState((prev) => useCases.setTerminalThread(prev, activeWorkspaceId, nodeId, thread));
		},
		[activeWorkspaceId, commitState, useCases],
	);

	const appendChatMessage = useCallback(
		(nodeId: string, msg: AppendChatMessageInput) => {
			if (!activeWorkspaceId) return;
			setError(null);
			commitState((prev) => useCases.appendChatMessage(prev, activeWorkspaceId, nodeId, msg));
		},
		[activeWorkspaceId, commitState, useCases],
	);

	const answerChatQuestion = useCallback(
		(nodeId: string, messageId: string, selectedLabel: string) => {
			if (!activeWorkspaceId) return;
			setError(null);
			commitState((prev) =>
				useCases.answerChatQuestion(prev, activeWorkspaceId, nodeId, messageId, selectedLabel),
			);
		},
		[activeWorkspaceId, commitState, useCases],
	);

	const toggleTerminalMaestro = useCallback(
		(nodeId: string) => {
			if (!activeWorkspaceId) return;
			setError(null);
			commitState((prev) => useCases.toggleTerminalMaestro(prev, activeWorkspaceId, nodeId));
		},
		[activeWorkspaceId, commitState, useCases],
	);

	const assignTerminalRole = useCallback(
		(nodeId: string, roleId?: string) => {
			if (!activeWorkspaceId) return;
			setError(null);
			commitState((prev) => useCases.assignTerminalRole(prev, activeWorkspaceId, nodeId, roleId));
		},
		[activeWorkspaceId, commitState, useCases],
	);

	return {
		state,
		homeDir,
		activePtys,
		loading,
		error,
		activeWorkspace,
		commitState,
		canUndo,
		canRedo,
		travel,
		createSpace,
		editSpace,
		deleteSpace,
		createWorkspace,
		renameWorkspace,
		deleteWorkspace,
		togglePinWorkspace,
		moveWorkspace,
		duplicateWorkspace,
		unloadWorkspace,
		killNode,
		pickDirectory,
		testRemoteSpace,
		createBand,
		addNodeToBand,
		removeNodeFromBand,
		dissolveBand,
		addDrawingStroke,
		clearFloorDrawings,
		addTextNode,
		stackNodes,
		unstackNode,
		duplicatePortal,
		toggleTerminalChat,
		setTerminalThread,
		appendChatMessage,
		answerChatQuestion,
		toggleTerminalMaestro,
		assignTerminalRole,
		clearError: () => setError(null),
	};
}
