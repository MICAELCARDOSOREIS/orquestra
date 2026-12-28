import { DEFAULT_NODE_HEIGHT, DEFAULT_NODE_WIDTH } from "../../../../../shared/canvas-math.ts";
import type {
	ActivePtyInfo,
	AppState,
	Floor,
	PtyStatusEvent,
	TerminalNode,
	Workspace,
} from "../../../../../shared/types.ts";
import { DomainError, ValidationError } from "../../../shared/errors/domain-errors.ts";
import type { IWorkspaceDataSource } from "../model/IWorkspaceDataSource.ts";
import type { CreateWorkspaceInput, IWorkspaceUseCases } from "./IWorkspaceUseCases.ts";

const SPACE_COLORS = ["#e879a0", "#60a5fa", "#34d399", "#f59e0b", "#c084fc"];

function uid(prefix: string): string {
	return `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;
}

export class WorkspaceUseCases implements IWorkspaceUseCases {
	readonly #dataSource: IWorkspaceDataSource;

	constructor(dataSource: IWorkspaceDataSource) {
		this.#dataSource = dataSource;
	}

	async bootstrap(): Promise<{
		state: AppState;
		homeDir: string;
		activePtys: Record<string, ActivePtyInfo>;
	}> {
		const [state, homeDir, activePtys] = await Promise.all([
			this.#dataSource.loadState(),
			this.#dataSource.getHomeDir(),
			this.#dataSource.listActivePtys(),
		]);
		return { state, homeDir, activePtys };
	}

	async persist(state: AppState): Promise<void> {
		await this.#dataSource.saveState(state);
	}

	subscribeState(cb: (state: AppState) => void): () => void {
		return this.#dataSource.onStateChanged(cb);
	}

	subscribePtyStatus(cb: (ev: PtyStatusEvent) => void): () => void {
		return this.#dataSource.onPtyStatus(cb);
	}

	pickDirectory(defaultPath?: string): Promise<string | null> {
		return this.#dataSource.pickDirectory(defaultPath);
	}

	createWorkspace(
		state: AppState,
		input: CreateWorkspaceInput,
	): { state: AppState; created: Workspace } {
		const name = input.name.trim();
		const rootDir = input.rootDir.trim();
		if (!name) throw new ValidationError("Informe um nome para o workspace.");
		if (!rootDir) throw new ValidationError("Informe o diretório raiz do workspace.");

		const now = new Date().toISOString();
		const wsId = uid("ws");
		const ground: Floor = {
			id: "floor-ground",
			name: "Ground",
			dirPath: rootDir,
			isWorktree: false,
			isGround: true,
			statusState: "idle",
			statusText: "",
		};
		const firstTerm: TerminalNode = {
			id: uid("term"),
			kind: "terminal",
			floorId: ground.id,
			name: "Terminal",
			preset: "shell",
			command: "",
			x: 0,
			y: 0,
			width: DEFAULT_NODE_WIDTH,
			height: DEFAULT_NODE_HEIGHT,
			zIndex: 1,
			accent: "#60a5fa",
		};
		const created: Workspace = {
			id: wsId,
			spaceId: state.activeSpaceId,
			groupName: input.groupName?.trim() || undefined,
			folderName: input.folderName?.trim() || undefined,
			name,
			rootDir,
			folderColor: SPACE_COLORS[state.workspaces.length % SPACE_COLORS.length],
			activeFloorId: ground.id,
			floors: [ground],
			viewport: { x: 160, y: 120, zoom: 1 },
			nodes: [firstTerm],
			edges: [],
			createdAt: now,
			updatedAt: now,
		};

		return {
			created,
			state: {
				...state,
				activeWorkspaceId: wsId,
				workspaces: [...state.workspaces, created],
			},
		};
	}

	renameWorkspace(state: AppState, workspaceId: string, nextName: string): AppState {
		const name = nextName.trim();
		if (!name) throw new ValidationError("O nome do workspace não pode ficar vazio.");
		return {
			...state,
			workspaces: state.workspaces.map((w) =>
				w.id === workspaceId ? { ...w, name, updatedAt: new Date().toISOString() } : w,
			),
		};
	}

	async deleteWorkspace(state: AppState, workspaceId: string): Promise<AppState> {
		if (state.workspaces.length <= 1) {
			throw new DomainError("Não é possível excluir o último workspace.", "LAST_WORKSPACE");
		}
		await this.#dataSource.unloadWorkspacePtys(workspaceId);
		const remaining = state.workspaces.filter((w) => w.id !== workspaceId);
		const nextActiveId =
			state.activeWorkspaceId === workspaceId ? remaining[0]!.id : state.activeWorkspaceId;
		return {
			...state,
			activeWorkspaceId: nextActiveId,
			workspaces: remaining,
		};
	}

	createSpace(state: AppState, name?: string): AppState {
		const idx = state.spaces.length + 1;
		const label = name?.trim() || `Espaço ${idx}`;
		const spaceId = uid("space");
		const color = SPACE_COLORS[(idx - 1) % SPACE_COLORS.length]!;
		return {
			...state,
			activeSpaceId: spaceId,
			spaces: [...state.spaces, { id: spaceId, name: label, color }],
		};
	}

	unloadWorkspace(workspaceId: string): Promise<number> {
		return this.#dataSource.unloadWorkspacePtys(workspaceId);
	}

	killNode(nodeId: string): Promise<void> {
		return this.#dataSource.killNodePty(nodeId);
	}
}
