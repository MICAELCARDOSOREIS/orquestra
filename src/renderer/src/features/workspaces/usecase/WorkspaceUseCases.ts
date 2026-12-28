import { DEFAULT_NODE_HEIGHT, DEFAULT_NODE_WIDTH } from "../../../../../shared/canvas-math.ts";
import {
	CHAT_THREAD_COLORS,
	type ActivePtyInfo,
	type AppState,
	type Band,
	type CanvasEdge,
	type CanvasNode,
	type ChatMessage,
	type ChatThreadColor,
	type DrawingStroke,
	type Floor,
	type PortalNode,
	type PtyStatusEvent,
	type TerminalNode,
	type TextNode,
	type Workspace,
} from "../../../../../shared/types.ts";
import { DomainError, ValidationError } from "../../../shared/errors/domain-errors.ts";
import type { IWorkspaceDataSource, SaveStateResult } from "../model/IWorkspaceDataSource.ts";
import type {
	AddDrawingStrokeInput,
	AppendChatMessageInput,
	CreateWorkspaceInput,
	EditSpacePatch,
	IWorkspaceUseCases,
	MoveWorkspaceTarget,
} from "./IWorkspaceUseCases.ts";

const SPACE_COLORS = ["#e879a0", "#60a5fa", "#34d399", "#f59e0b", "#c084fc"];
const HEX_COLOR_RE = /^#[0-9a-f]{6}$/i;
const VALID_THREADS = new Set<string>(CHAT_THREAD_COLORS.map((c) => c.id));

let seq = 0;

function uid(prefix: string): string {
	seq += 1;
	return `${prefix}-${Date.now().toString(36)}-${seq.toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
}

function findWorkspaceOrThrow(state: AppState, workspaceId: string): Workspace {
	const ws = state.workspaces.find((w) => w.id === workspaceId);
	if (!ws) {
		throw new DomainError("Workspace não encontrado.", "WORKSPACE_NOT_FOUND");
	}
	return ws;
}

function mapWorkspace(
	state: AppState,
	workspaceId: string,
	updater: (ws: Workspace) => Workspace,
): AppState {
	findWorkspaceOrThrow(state, workspaceId);
	const updatedAt = new Date().toISOString();
	return {
		...state,
		workspaces: state.workspaces.map((w) =>
			w.id === workspaceId ? { ...updater(w), updatedAt } : w,
		),
	};
}

function findTerminalOrThrow(ws: Workspace, nodeId: string): TerminalNode {
	const node = ws.nodes.find((n) => n.id === nodeId);
	if (!node || node.kind !== "terminal") {
		throw new DomainError("Terminal não encontrado neste workspace.", "TERMINAL_NOT_FOUND");
	}
	return node;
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

	persist(state: AppState): Promise<SaveStateResult> {
		return this.#dataSource.saveState(state);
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

	testRemoteSpace(remote: Parameters<IWorkspaceUseCases["testRemoteSpace"]>[0]) {
		return this.#dataSource.testRemoteSpace(remote);
	}

	// ─────────────────────────── Spaces ───────────────────────────

	createSpace(state: AppState, name?: string, color?: string, icon?: string): AppState {
		const idx = state.spaces.length + 1;
		const label = name !== undefined ? name.trim() : `Espaço ${idx}`;
		if (name !== undefined && !label) {
			throw new ValidationError("Informe um nome para o espaço.");
		}
		const resolvedColor = color?.trim() || SPACE_COLORS[(idx - 1) % SPACE_COLORS.length]!;
		if (!HEX_COLOR_RE.test(resolvedColor)) {
			throw new ValidationError("Informe uma cor hexadecimal válida (#RRGGBB) para o espaço.");
		}
		const spaceId = uid("space");
		return {
			...state,
			activeSpaceId: spaceId,
			spaces: [
				...state.spaces,
				{
					id: spaceId,
					name: label,
					color: resolvedColor.toLowerCase(),
					...(icon?.trim() ? { icon: icon.trim() } : {}),
				},
			],
		};
	}

	editSpace(state: AppState, spaceId: string, patch: EditSpacePatch): AppState {
		const existing = state.spaces.find((s) => s.id === spaceId);
		if (!existing) {
			throw new DomainError("Espaço não encontrado.", "SPACE_NOT_FOUND");
		}
		const nextName = patch.name !== undefined ? patch.name.trim() : existing.name;
		if (!nextName) {
			throw new ValidationError("O nome do espaço não pode ficar vazio.");
		}
		const nextColor = patch.color !== undefined ? patch.color.trim() : existing.color;
		if (!HEX_COLOR_RE.test(nextColor)) {
			throw new ValidationError("Informe uma cor hexadecimal válida (#RRGGBB) para o espaço.");
		}
		const nextIcon =
			patch.icon !== undefined ? patch.icon.trim() || undefined : existing.icon;

		return {
			...state,
			spaces: state.spaces.map((s) =>
				s.id === spaceId
					? {
							...s,
							name: nextName,
							color: nextColor.toLowerCase(),
							icon: nextIcon,
							...(patch.remote !== undefined ? { remote: patch.remote ?? undefined } : {}),
						}
					: s,
			),
		};
	}

	deleteSpace(state: AppState, spaceId: string): AppState {
		if (state.spaces.length <= 1) {
			throw new DomainError("Não é possível excluir o último espaço.", "LAST_SPACE");
		}
		const exists = state.spaces.some((s) => s.id === spaceId);
		if (!exists) {
			throw new DomainError("Espaço não encontrado.", "SPACE_NOT_FOUND");
		}
		const remaining = state.spaces.filter((s) => s.id !== spaceId);
		const fallbackSpaceId = remaining[0]!.id;
		return {
			...state,
			activeSpaceId: state.activeSpaceId === spaceId ? fallbackSpaceId : state.activeSpaceId,
			spaces: remaining,
			workspaces: state.workspaces.map((w) =>
				w.spaceId === spaceId
					? { ...w, spaceId: fallbackSpaceId, updatedAt: new Date().toISOString() }
					: w,
			),
		};
	}

	// ─────────────────────────── Workspaces ───────────────────────────

	createWorkspace(
		state: AppState,
		input: CreateWorkspaceInput,
	): { state: AppState; created: Workspace } {
		const name = input.name.trim();
		const rootDir = input.rootDir.trim();
		if (!name) throw new ValidationError("Informe um nome para o workspace.");
		if (!rootDir) throw new ValidationError("Informe o diretório raiz do workspace.");

		const targetSpaceId = input.spaceId ?? state.activeSpaceId;
		if (!state.spaces.some((s) => s.id === targetSpaceId)) {
			throw new DomainError("Espaço selecionado não encontrado.", "SPACE_NOT_FOUND");
		}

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

		let floors: Floor[] = [ground];
		let nodes: CanvasNode[] = [];
		let edges: CanvasEdge[] = [];
		let bands: Band[] = [];
		let drawings: DrawingStroke[] = [];
		let viewport = { x: 160, y: 120, zoom: 1 };

		if (input.cloneFromWorkspaceId) {
			const source = state.workspaces.find((w) => w.id === input.cloneFromWorkspaceId);
			if (!source) {
				throw new DomainError("Workspace de origem para clonagem não encontrado.", "WORKSPACE_NOT_FOUND");
			}

			const floorIdMap = new Map<string, string>();
			for (const srcFloor of source.floors) {
				if (srcFloor.isGround || srcFloor.id === "floor-ground") {
					floorIdMap.set(srcFloor.id, ground.id);
				} else if (!srcFloor.isWorktree) {
					const clonedFloorId = uid("floor");
					floorIdMap.set(srcFloor.id, clonedFloorId);
					floors.push({
						...srcFloor,
						id: clonedFloorId,
						dirPath: rootDir,
						isGround: false,
						isWorktree: false,
						branch: undefined,
					});
				} else {
					floorIdMap.set(srcFloor.id, ground.id);
				}
			}

			const nodeIdMap = new Map<string, string>();
			nodes = source.nodes.map((node) => {
				const nextId = uid(node.kind === "terminal" ? "term" : node.kind);
				nodeIdMap.set(node.id, nextId);
				const mappedFloorId = floorIdMap.get(node.floorId ?? "floor-ground") ?? ground.id;
				if (node.kind === "terminal") {
					return {
						...node,
						id: nextId,
						floorId: mappedFloorId,
						cwd: undefined,
						threads: undefined,
					};
				}
				if (node.kind === "portal") {
					return {
						...node,
						id: nextId,
						floorId: mappedFloorId,
						partition: `persist:orquestra-portal-${nextId}`,
					};
				}
				return {
					...node,
					id: nextId,
					floorId: mappedFloorId,
				};
			});

			edges = source.edges
				.map((edge) => {
					const fromId = nodeIdMap.get(edge.fromId);
					const toId = nodeIdMap.get(edge.toId);
					if (!fromId || !toId || fromId === toId) return null;
					return {
						id: uid("edge"),
						fromId,
						toId,
						...(edge.bandName ? { bandName: edge.bandName } : {}),
					} satisfies CanvasEdge;
				})
				.filter((e): e is CanvasEdge => e !== null);

			bands = (source.bands ?? [])
				.map((band) => {
					const memberIds = band.memberIds
						.map((oldId) => nodeIdMap.get(oldId))
						.filter((id): id is string => Boolean(id));
					if (memberIds.length < 2) return null;
					return {
						...band,
						id: uid("band"),
						floorId: floorIdMap.get(band.floorId) ?? ground.id,
						memberIds,
					} satisfies Band;
				})
				.filter((b): b is Band => b !== null);

			drawings = (source.drawings ?? []).map((stroke) => ({
				...stroke,
				id: uid("stroke"),
				floorId: floorIdMap.get(stroke.floorId) ?? ground.id,
				points: stroke.points.map((pt) => ({ ...pt })),
			}));

			viewport = { ...source.viewport };
		} else {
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
			nodes = [firstTerm];
		}

		const created: Workspace = {
			id: wsId,
			spaceId: targetSpaceId,
			groupName: input.groupName?.trim() || undefined,
			folderName: input.folderName?.trim() || undefined,
			pinned: Boolean(input.pinned),
			name,
			rootDir,
			folderColor: SPACE_COLORS[state.workspaces.length % SPACE_COLORS.length],
			activeFloorId: ground.id,
			floors,
			bands,
			drawings,
			viewport,
			nodes,
			edges,
			createdAt: now,
			updatedAt: now,
		};

		return {
			created,
			state: {
				...state,
				activeSpaceId: targetSpaceId,
				activeWorkspaceId: wsId,
				workspaces: [...state.workspaces, created],
			},
		};
	}

	renameWorkspace(state: AppState, workspaceId: string, nextName: string): AppState {
		const name = nextName.trim();
		if (!name) throw new ValidationError("O nome do workspace não pode ficar vazio.");
		return mapWorkspace(state, workspaceId, (w) => ({ ...w, name }));
	}

	async deleteWorkspace(state: AppState, workspaceId: string): Promise<AppState> {
		if (state.workspaces.length <= 1) {
			throw new DomainError("Não é possível excluir o último workspace.", "LAST_WORKSPACE");
		}
		findWorkspaceOrThrow(state, workspaceId);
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

	togglePinWorkspace(state: AppState, workspaceId: string): AppState {
		return mapWorkspace(state, workspaceId, (w) => ({
			...w,
			pinned: !w.pinned,
		}));
	}

	moveWorkspace(state: AppState, workspaceId: string, target: MoveWorkspaceTarget): AppState {
		if (target.spaceId !== undefined && !state.spaces.some((s) => s.id === target.spaceId)) {
			throw new DomainError("Espaço de destino não encontrado.", "SPACE_NOT_FOUND");
		}
		return mapWorkspace(state, workspaceId, (w) => ({
			...w,
			spaceId: target.spaceId ?? w.spaceId,
			groupName:
				target.groupName !== undefined ? target.groupName.trim() || undefined : w.groupName,
			folderName:
				target.folderName !== undefined ? target.folderName.trim() || undefined : w.folderName,
		}));
	}

	duplicateWorkspace(
		state: AppState,
		sourceId: string,
		name: string,
		rootDir: string,
	): { state: AppState; created: Workspace } {
		const source = findWorkspaceOrThrow(state, sourceId);
		return this.createWorkspace(state, {
			name,
			rootDir,
			spaceId: source.spaceId,
			groupName: source.groupName,
			folderName: source.folderName,
			cloneFromWorkspaceId: source.id,
		});
	}

	unloadWorkspace(workspaceId: string): Promise<number> {
		return this.#dataSource.unloadWorkspacePtys(workspaceId);
	}

	killNode(nodeId: string): Promise<void> {
		return this.#dataSource.killNodePty(nodeId);
	}

	// ─────────────────────────── Bands ───────────────────────────

	createBand(
		state: AppState,
		workspaceId: string,
		name: string,
		memberIds: string[],
		color = "#3b82f6",
	): { state: AppState; band: Band } {
		const ws = findWorkspaceOrThrow(state, workspaceId);
		const cleanName = name.trim();
		if (!cleanName) {
			throw new ValidationError("Informe um nome para a banda.");
		}
		const cleanColor = color.trim();
		if (!HEX_COLOR_RE.test(cleanColor)) {
			throw new ValidationError("Informe uma cor hexadecimal válida (#RRGGBB) para a banda.");
		}

		const existingIds = new Set(ws.nodes.map((n) => n.id));
		const uniqueMembers = Array.from(new Set(memberIds)).filter((id) => existingIds.has(id));
		if (uniqueMembers.length < 2) {
			throw new ValidationError("Uma banda precisa de pelo menos 2 cards válidos.");
		}

		const firstMember = ws.nodes.find((n) => n.id === uniqueMembers[0]);
		const band: Band = {
			id: uid("band"),
			floorId: firstMember?.floorId ?? ws.activeFloorId,
			name: cleanName,
			color: cleanColor.toLowerCase(),
			memberIds: uniqueMembers,
		};

		const nextState = mapWorkspace(state, workspaceId, (w) => ({
			...w,
			bands: [...(w.bands ?? []), band],
		}));

		return { state: nextState, band };
	}

	addNodeToBand(state: AppState, workspaceId: string, bandId: string, nodeId: string): AppState {
		const ws = findWorkspaceOrThrow(state, workspaceId);
		if (!ws.nodes.some((n) => n.id === nodeId)) {
			throw new DomainError("Card não encontrado neste workspace.", "NODE_NOT_FOUND");
		}
		const band = (ws.bands ?? []).find((b) => b.id === bandId);
		if (!band) {
			throw new DomainError("Banda não encontrada neste workspace.", "BAND_NOT_FOUND");
		}
		if (band.memberIds.includes(nodeId)) return state;
		return mapWorkspace(state, workspaceId, (w) => ({
			...w,
			bands: (w.bands ?? []).map((b) =>
				b.id === bandId ? { ...b, memberIds: [...b.memberIds, nodeId] } : b,
			),
		}));
	}

	removeNodeFromBand(
		state: AppState,
		workspaceId: string,
		bandId: string,
		nodeId: string,
	): AppState {
		const ws = findWorkspaceOrThrow(state, workspaceId);
		const band = (ws.bands ?? []).find((b) => b.id === bandId);
		if (!band) {
			throw new DomainError("Banda não encontrada neste workspace.", "BAND_NOT_FOUND");
		}
		return mapWorkspace(state, workspaceId, (w) => ({
			...w,
			bands: (w.bands ?? [])
				.map((b) =>
					b.id === bandId
						? { ...b, memberIds: b.memberIds.filter((id) => id !== nodeId) }
						: b,
				)
				.filter((b) => b.memberIds.length >= 2),
		}));
	}

	dissolveBand(state: AppState, workspaceId: string, bandId: string): AppState {
		const ws = findWorkspaceOrThrow(state, workspaceId);
		if (!(ws.bands ?? []).some((b) => b.id === bandId)) {
			throw new DomainError("Banda não encontrada neste workspace.", "BAND_NOT_FOUND");
		}
		return mapWorkspace(state, workspaceId, (w) => ({
			...w,
			bands: (w.bands ?? []).filter((b) => b.id !== bandId),
		}));
	}

	// ─────────────────────────── Drawings ───────────────────────────

	addDrawingStroke(
		state: AppState,
		workspaceId: string,
		stroke: AddDrawingStrokeInput,
	): AppState {
		const ws = findWorkspaceOrThrow(state, workspaceId);
		if (!Array.isArray(stroke.points) || stroke.points.length < 2) {
			throw new ValidationError("Um traço de desenho precisa de pelo menos 2 pontos.");
		}
		const color = HEX_COLOR_RE.test(stroke.color) ? stroke.color.toLowerCase() : "#38bdf8";
		const width = Math.min(24, Math.max(1, Math.round(stroke.width || 3)));
		const nextStroke: DrawingStroke = {
			id: stroke.id?.trim() || uid("stroke"),
			floorId: stroke.floorId || ws.activeFloorId,
			color,
			width,
			points: stroke.points.map((p) => ({ x: Math.round(p.x), y: Math.round(p.y) })),
		};
		return mapWorkspace(state, workspaceId, (w) => ({
			...w,
			drawings: [...(w.drawings ?? []), nextStroke],
		}));
	}

	clearFloorDrawings(state: AppState, workspaceId: string, floorId?: string): AppState {
		const ws = findWorkspaceOrThrow(state, workspaceId);
		const targetFloorId = floorId ?? ws.activeFloorId;
		return mapWorkspace(state, workspaceId, (w) => ({
			...w,
			drawings: (w.drawings ?? []).filter((s) => s.floorId !== targetFloorId),
		}));
	}

	// ─────────────────────────── TextNode ───────────────────────────

	addTextNode(
		state: AppState,
		workspaceId: string,
		x: number,
		y: number,
		text?: string,
	): { state: AppState; created: TextNode } {
		const ws = findWorkspaceOrThrow(state, workspaceId);
		const maxZ = ws.nodes.reduce((acc, n) => Math.max(acc, n.zIndex), 0);
		const created: TextNode = {
			id: uid("text"),
			kind: "text",
			floorId: ws.activeFloorId,
			name: "Texto",
			text: text ?? "Texto",
			fontSize: 20,
			x: Math.round(x),
			y: Math.round(y),
			width: 280,
			height: 84,
			zIndex: maxZ + 1,
			accent: "#e5e5e5",
		};
		const nextState = mapWorkspace(state, workspaceId, (w) => ({
			...w,
			nodes: [...w.nodes, created],
		}));
		return { state: nextState, created };
	}

	// ─────────────────────────── Stacks / Fichários & Portal ───────────────────────────

	stackNodes(
		state: AppState,
		workspaceId: string,
		nodeIds: string[],
		stackName: string,
	): AppState {
		const ws = findWorkspaceOrThrow(state, workspaceId);
		const cleanName = stackName.trim();
		if (!cleanName) {
			throw new ValidationError("Informe um nome para o fichário (stack).");
		}
		const targetSet = new Set(nodeIds);
		const hasMatch = ws.nodes.some((n) => targetSet.has(n.id));
		if (!hasMatch) {
			throw new ValidationError("Selecione ao menos um card válido para empilhar.");
		}
		return mapWorkspace(state, workspaceId, (w) => ({
			...w,
			nodes: w.nodes.map((n) => (targetSet.has(n.id) ? { ...n, stackName: cleanName } : n)),
		}));
	}

	unstackNode(state: AppState, workspaceId: string, nodeId: string): AppState {
		const ws = findWorkspaceOrThrow(state, workspaceId);
		if (!ws.nodes.some((n) => n.id === nodeId)) {
			throw new DomainError("Card não encontrado neste workspace.", "NODE_NOT_FOUND");
		}
		return mapWorkspace(state, workspaceId, (w) => ({
			...w,
			nodes: w.nodes.map((n) => (n.id === nodeId ? { ...n, stackName: undefined } : n)),
		}));
	}

	duplicatePortal(
		state: AppState,
		workspaceId: string,
		portalId: string,
	): { state: AppState; created: PortalNode } {
		const ws = findWorkspaceOrThrow(state, workspaceId);
		const source = ws.nodes.find((n) => n.id === portalId);
		if (!source || source.kind !== "portal") {
			throw new DomainError("Portal não encontrado neste workspace.", "PORTAL_NOT_FOUND");
		}
		const maxZ = ws.nodes.reduce((acc, n) => Math.max(acc, n.zIndex), 0);
		const newId = uid("portal");
		const created: PortalNode = {
			...source,
			id: newId,
			name: `${source.name} (cópia)`,
			x: Math.round(source.x + 40),
			y: Math.round(source.y + 40),
			zIndex: maxZ + 1,
			partition: source.partition ?? `persist:orquestra-portal-${newId}`,
		};
		const nextState = mapWorkspace(state, workspaceId, (w) => ({
			...w,
			nodes: [...w.nodes, created],
		}));
		return { state: nextState, created };
	}

	// ─────────────────────────── Chat & Maestro / Role ───────────────────────────

	toggleTerminalChat(state: AppState, workspaceId: string, nodeId: string): AppState {
		const ws = findWorkspaceOrThrow(state, workspaceId);
		findTerminalOrThrow(ws, nodeId);
		return mapWorkspace(state, workspaceId, (w) => ({
			...w,
			nodes: w.nodes.map((n) =>
				n.id === nodeId && n.kind === "terminal"
					? {
							...n,
							chatMode: !n.chatMode,
							activeThread: n.activeThread ?? "blue",
						}
					: n,
			),
		}));
	}

	setTerminalThread(
		state: AppState,
		workspaceId: string,
		nodeId: string,
		thread: ChatThreadColor,
	): AppState {
		if (!VALID_THREADS.has(thread)) {
			throw new ValidationError("Cor de thread de chat inválida.");
		}
		const ws = findWorkspaceOrThrow(state, workspaceId);
		findTerminalOrThrow(ws, nodeId);
		return mapWorkspace(state, workspaceId, (w) => ({
			...w,
			nodes: w.nodes.map((n) =>
				n.id === nodeId && n.kind === "terminal" ? { ...n, activeThread: thread } : n,
			),
		}));
	}

	appendChatMessage(
		state: AppState,
		workspaceId: string,
		nodeId: string,
		msg: AppendChatMessageInput,
	): AppState {
		const ws = findWorkspaceOrThrow(state, workspaceId);
		const term = findTerminalOrThrow(ws, nodeId);
		const thread = msg.thread ?? term.activeThread ?? "blue";
		if (!VALID_THREADS.has(thread)) {
			throw new ValidationError("Cor de thread de chat inválida.");
		}
		if (!msg.text.trim() && !msg.question) {
			throw new ValidationError("A mensagem de chat não pode ficar vazia.");
		}
		const entry: ChatMessage = {
			...msg,
			id: msg.id?.trim() || uid("msg"),
			thread,
			createdAt: msg.createdAt ?? new Date().toISOString(),
		};
		return mapWorkspace(state, workspaceId, (w) => ({
			...w,
			nodes: w.nodes.map((n) => {
				if (n.id !== nodeId || n.kind !== "terminal") return n;
				const prevThreads = n.threads ?? {};
				const prevList = prevThreads[thread] ?? [];
				const nextList = [...prevList, entry].slice(-200);
				return {
					...n,
					activeThread: n.activeThread ?? thread,
					threads: {
						...prevThreads,
						[thread]: nextList,
					},
				};
			}),
		}));
	}

	answerChatQuestion(
		state: AppState,
		workspaceId: string,
		nodeId: string,
		messageId: string,
		selectedLabel: string,
	): AppState {
		const label = selectedLabel.trim();
		if (!label) {
			throw new ValidationError("Selecione uma opção válida para responder a pergunta.");
		}
		const ws = findWorkspaceOrThrow(state, workspaceId);
		const term = findTerminalOrThrow(ws, nodeId);

		let found = false;
		const nextThreads: Partial<Record<ChatThreadColor, ChatMessage[]>> = {};
		for (const [color, list] of Object.entries(term.threads ?? {}) as Array<
			[ChatThreadColor, ChatMessage[] | undefined]
		>) {
			if (!list) continue;
			nextThreads[color] = list.map((m) => {
				if (m.id === messageId && m.question) {
					found = true;
					return {
						...m,
						question: {
							...m.question,
							selected: label,
						},
					};
				}
				return m;
			});
		}

		if (!found) {
			throw new DomainError("Pergunta de chat não encontrada neste terminal.", "QUESTION_NOT_FOUND");
		}

		return mapWorkspace(state, workspaceId, (w) => ({
			...w,
			nodes: w.nodes.map((n) =>
				n.id === nodeId && n.kind === "terminal" ? { ...n, threads: nextThreads } : n,
			),
		}));
	}

	toggleTerminalMaestro(state: AppState, workspaceId: string, nodeId: string): AppState {
		const ws = findWorkspaceOrThrow(state, workspaceId);
		findTerminalOrThrow(ws, nodeId);
		return mapWorkspace(state, workspaceId, (w) => ({
			...w,
			nodes: w.nodes.map((n) =>
				n.id === nodeId && n.kind === "terminal" ? { ...n, maestro: !n.maestro } : n,
			),
		}));
	}

	assignTerminalRole(
		state: AppState,
		workspaceId: string,
		nodeId: string,
		roleId?: string,
	): AppState {
		const ws = findWorkspaceOrThrow(state, workspaceId);
		findTerminalOrThrow(ws, nodeId);
		const cleanRoleId = roleId?.trim() || undefined;
		if (cleanRoleId && !state.roles.some((r) => r.id === cleanRoleId)) {
			throw new DomainError("Role não encontrada.", "ROLE_NOT_FOUND");
		}
		return mapWorkspace(state, workspaceId, (w) => ({
			...w,
			nodes: w.nodes.map((n) =>
				n.id === nodeId && n.kind === "terminal" ? { ...n, roleId: cleanRoleId } : n,
			),
		}));
	}
}
