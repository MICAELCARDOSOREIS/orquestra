import { DEFAULT_NODE_HEIGHT, DEFAULT_NODE_WIDTH } from "../../../../../shared/canvas-math.ts";
import type { Floor, FloorScripts, TerminalNode, Workspace } from "../../../../../shared/types.ts";
import {
	DomainError,
	InfrastructureError,
	ValidationError,
} from "../../../shared/errors/domain-errors.ts";
import {
	type IFloorDataSource,
	isGroundFloor,
	isValidFloorStatus,
	validateBranchName,
	validateFloorName,
} from "../model/IFloorDataSource.ts";
import type {
	CreateFloorInput,
	DeleteFloorInput,
	IFloorUseCases,
	LandFloorInput,
	OpenFloorPrInput,
	UpdateFloorStatusInput,
} from "./IFloorUseCases.ts";

function removeFloorFromWorkspace(workspace: Workspace, floorId: string): Workspace {
	const remainingFloors = workspace.floors.filter((f) => f.id !== floorId);
	const fallbackFloor = remainingFloors.find((f) => isGroundFloor(f)) ?? remainingFloors[0]!;
	const removedNodeIds = new Set(
		workspace.nodes.filter((n) => n.floorId === floorId).map((n) => n.id),
	);

	return {
		...workspace,
		activeFloorId:
			workspace.activeFloorId === floorId ? fallbackFloor.id : workspace.activeFloorId,
		floors: remainingFloors,
		nodes: workspace.nodes.filter((n) => !removedNodeIds.has(n.id)),
		edges: workspace.edges.filter(
			(e) => !removedNodeIds.has(e.fromId) && !removedNodeIds.has(e.toId),
		),
		bands: (workspace.bands ?? [])
			.filter((b) => b.floorId !== floorId)
			.map((b) => ({
				...b,
				memberIds: b.memberIds.filter((id) => !removedNodeIds.has(id)),
			}))
			.filter((b) => b.memberIds.length >= 2),
		drawings: (workspace.drawings ?? []).filter((d) => d.floorId !== floorId),
		updatedAt: new Date().toISOString(),
	};
}

export class FloorUseCases implements IFloorUseCases {
	readonly #dataSource: IFloorDataSource;

	constructor(dataSource: IFloorDataSource) {
		this.#dataSource = dataSource;
	}

	listFloors(workspace: Workspace): readonly Floor[] {
		return workspace.floors;
	}

	async createFloor(
		workspace: Workspace,
		input: CreateFloorInput,
	): Promise<{ workspace: Workspace; floor: Floor }> {
		const nameError = validateFloorName(input.name);
		if (nameError) throw new ValidationError(nameError);

		const name = input.name.trim();
		const duplicated = workspace.floors.some(
			(f) => f.name.trim().toLowerCase() === name.toLowerCase(),
		);
		if (duplicated) {
			throw new ValidationError(`Já existe um andar chamado "${name}" neste workspace.`);
		}

		const branch = input.noGit || input.copyMode ? undefined : input.branch?.trim() || undefined;
		const branchError = validateBranchName(branch);
		if (branchError) throw new ValidationError(branchError);

		if (input.existingBranch && !branch) {
			throw new ValidationError("Informe o nome da branch existente para criar o andar.");
		}

		const res = await this.#dataSource.createFloor({
			workspaceId: workspace.id,
			name,
			branch,
			existingBranch: Boolean(input.existingBranch),
			noGit: Boolean(input.noGit),
			copyMode: Boolean(input.copyMode),
			dirPath: input.dirPath?.trim() || undefined,
		});

		if (!res.ok || !res.floor) {
			throw new InfrastructureError(res.error ?? "Não foi possível criar o andar.");
		}

		const created = res.floor;
		const nextWorkspace: Workspace = {
			...workspace,
			activeFloorId: created.id,
			floors: [...workspace.floors, created],
			updatedAt: new Date().toISOString(),
		};

		return { workspace: nextWorkspace, floor: created };
	}

	async landFloor(
		workspace: Workspace,
		input: LandFloorInput,
	): Promise<{ workspace: Workspace; message: string }> {
		const target = workspace.floors.find((f) => f.id === input.floorId);
		if (!target) {
			throw new DomainError("Andar não encontrado neste workspace.", "FLOOR_NOT_FOUND");
		}
		if (isGroundFloor(target)) {
			throw new DomainError(
				"O andar Térreo é a base do workspace e não pode receber land.",
				"GROUND_FLOOR_PROTECTED",
			);
		}
		if (!target.isWorktree) {
			throw new DomainError(
				"Apenas andares baseados em git worktree podem ser integrados (land).",
				"FLOOR_NOT_WORKTREE",
			);
		}

		const intoBranch = input.intoBranch?.trim() || undefined;
		const branchError = validateBranchName(intoBranch);
		if (branchError) throw new ValidationError(branchError);

		const res = await this.#dataSource.landFloor({
			workspaceId: workspace.id,
			floorId: target.id,
			intoBranch,
			deleteBranch: Boolean(input.deleteBranch),
			keepFloor: Boolean(input.keepFloor),
		});

		if (!res.ok) {
			throw new InfrastructureError(res.error ?? "Falha ao integrar o andar.");
		}

		const message = res.message ?? `Andar "${target.name}" integrado com sucesso.`;

		// Bug #5: quando o worktree foi removido (e !keepFloor), encerrar PTYs dos nós do floor
		// e remover o floor + seus nós do estado, retornando ao Ground.
		if (res.worktreeRemoved && !input.keepFloor) {
			const floorNodeIds = workspace.nodes
				.filter((n) => n.floorId === target.id)
				.map((n) => n.id);
			if (floorNodeIds.length > 0) {
				await this.#dataSource.killPtys(floorNodeIds);
			}
			const cleaned = removeFloorFromWorkspace(workspace, target.id);
			const ground = cleaned.floors.find((f) => isGroundFloor(f)) ?? cleaned.floors[0]!;
			return {
				workspace: {
					...cleaned,
					activeFloorId: ground.id,
				},
				message,
			};
		}

		const nextWorkspace: Workspace = {
			...workspace,
			floors: workspace.floors.map((f) =>
				f.id === target.id
					? {
							...(res.floor ?? f),
							statusState: "done",
							statusText: res.floor?.statusText || message,
						}
					: f,
			),
			updatedAt: new Date().toISOString(),
		};

		return { workspace: nextWorkspace, message };
	}

	async deleteFloor(workspace: Workspace, input: DeleteFloorInput): Promise<Workspace> {
		const target = workspace.floors.find((f) => f.id === input.floorId);
		if (!target) {
			throw new DomainError("Andar não encontrado neste workspace.", "FLOOR_NOT_FOUND");
		}
		if (isGroundFloor(target)) {
			throw new DomainError(
				"Não é possível excluir o andar Térreo do workspace.",
				"GROUND_FLOOR_PROTECTED",
			);
		}

		// Bug #5: encerrar PTYs do floor antes de remover worktree/floor para não deixar processos órfãos.
		const floorNodeIds = workspace.nodes
			.filter((n) => n.floorId === target.id)
			.map((n) => n.id);
		if (floorNodeIds.length > 0) {
			await this.#dataSource.killPtys(floorNodeIds);
		}

		const res = await this.#dataSource.deleteFloor({
			workspaceId: workspace.id,
			floorId: target.id,
			keepBranch: Boolean(input.keepBranch),
			keepFolder: Boolean(input.keepFolder),
		});

		if (!res.ok) {
			throw new InfrastructureError(res.error ?? "Não foi possível excluir o andar.");
		}

		return removeFloorFromWorkspace(workspace, target.id);
	}

	async unloadFloor(
		workspace: Workspace,
		floorId: string,
	): Promise<{ workspace: Workspace; killedCount: number }> {
		const target = workspace.floors.find((f) => f.id === floorId);
		if (!target) {
			throw new DomainError("Andar não encontrado neste workspace.", "FLOOR_NOT_FOUND");
		}

		const killedCount = await this.#dataSource.floorUnload({
			workspaceId: workspace.id,
			floorId,
		});

		const nextWorkspace: Workspace = {
			...workspace,
			floors: workspace.floors.map((f) => (f.id === floorId ? { ...f, unloaded: true } : f)),
			nodes: workspace.nodes.map((n) =>
				n.kind === "portal" && (n.floorId ?? "floor-ground") === floorId
					? { ...n, unloaded: true }
					: n,
			),
			updatedAt: new Date().toISOString(),
		};

		return { workspace: nextWorkspace, killedCount };
	}

	loadFloor(workspace: Workspace, floorId: string): Workspace {
		const target = workspace.floors.find((f) => f.id === floorId);
		if (!target) {
			throw new DomainError("Andar não encontrado neste workspace.", "FLOOR_NOT_FOUND");
		}

		return {
			...workspace,
			activeFloorId: floorId,
			floors: workspace.floors.map((f) => (f.id === floorId ? { ...f, unloaded: false } : f)),
			nodes: workspace.nodes.map((n) =>
				n.kind === "portal" && (n.floorId ?? "floor-ground") === floorId
					? { ...n, unloaded: false }
					: n,
			),
			updatedAt: new Date().toISOString(),
		};
	}

	switchFloor(workspace: Workspace, floorId: string): Workspace {
		const target = workspace.floors.find((f) => f.id === floorId);
		if (!target) {
			throw new DomainError("Andar selecionado não existe neste workspace.", "FLOOR_NOT_FOUND");
		}
		if (workspace.activeFloorId === floorId && !target.unloaded) return workspace;
		return {
			...workspace,
			activeFloorId: floorId,
			floors: workspace.floors.map((f) => (f.id === floorId ? { ...f, unloaded: false } : f)),
			updatedAt: new Date().toISOString(),
		};
	}

	updateFloorStatus(workspace: Workspace, input: UpdateFloorStatusInput): Workspace {
		if (!isValidFloorStatus(input.statusState)) {
			throw new ValidationError("Estado de status do andar inválido.");
		}
		const exists = workspace.floors.some((f) => f.id === input.floorId);
		if (!exists) {
			throw new DomainError("Andar não encontrado neste workspace.", "FLOOR_NOT_FOUND");
		}
		return {
			...workspace,
			floors: workspace.floors.map((f) =>
				f.id === input.floorId
					? {
							...f,
							statusState: input.statusState,
							statusText: input.statusText !== undefined ? input.statusText.trim() : f.statusText,
							progress:
								input.progress !== undefined ? input.progress.trim() || undefined : f.progress,
						}
					: f,
			),
			updatedAt: new Date().toISOString(),
		};
	}

	setScripts(workspace: Workspace, scripts: FloorScripts): Workspace {
		const clean: FloorScripts = {};
		for (const kind of ["setup", "run", "teardown"] as const) {
			const value = scripts[kind]?.trim();
			if (value) clean[kind] = value;
		}
		const { scripts: _previous, ...rest } = workspace;
		return {
			...rest,
			...(Object.keys(clean).length > 0 ? { scripts: clean } : {}),
			updatedAt: new Date().toISOString(),
		};
	}

	runFloor(workspace: Workspace, floorId: string): { workspace: Workspace; nodeId: string } {
		const command = workspace.scripts?.run;
		if (!command) throw new ValidationError("Defina o comando Executar em Automação.");
		const floor = workspace.floors.find((f) => f.id === floorId);
		if (!floor) throw new DomainError("Andar não encontrado neste workspace.", "FLOOR_NOT_FOUND");
		const onFloor = workspace.nodes.filter(
			(n) => n.floorId === floorId || (!n.floorId && isGroundFloor(floor)),
		);
		const existing = onFloor.find((n) => n.kind === "terminal" && n.name === "Executar" && n.command === command);
		const nodeId = existing?.id ?? `term-exec-${crypto.randomUUID()}`;
		const card: TerminalNode = {
			id: nodeId,
			kind: "terminal",
			floorId,
			name: "Executar",
			preset: "custom",
			command,
			cwd: floor.dirPath,
			x: onFloor.length > 0 ? Math.max(...onFloor.map((n) => n.x + n.width)) + 40 : 0,
			y: onFloor.length > 0 ? Math.min(...onFloor.map((n) => n.y)) : 0,
			width: DEFAULT_NODE_WIDTH,
			height: DEFAULT_NODE_HEIGHT,
			zIndex: Math.max(0, ...workspace.nodes.map((n) => n.zIndex)) + 1,
			accent: "#34d399",
		};
		return {
			nodeId,
			workspace: {
				...workspace,
				activeFloorId: floorId,
				floors: workspace.floors.map((f) => (f.id === floorId ? { ...f, unloaded: false } : f)),
				nodes: existing ? workspace.nodes : [...workspace.nodes, card],
				updatedAt: new Date().toISOString(),
			},
		};
	}

	async openPr(workspace: Workspace, input: OpenFloorPrInput): Promise<{ workspace: Workspace; message: string }> {
		const floor = workspace.floors.find((f) => f.id === input.floorId);
		if (!floor?.isWorktree) throw new DomainError("Só andares com branch própria abrem PR.", "FLOOR_NOT_WORKTREE");
		if (!input.title.trim()) throw new ValidationError("Informe o título do PR.");
		const base = input.base?.trim();
		const branchError = validateBranchName(base);
		if (branchError) throw new ValidationError(branchError);
		const res = await this.#dataSource.openPr({
			dir: floor.dirPath,
			title: input.title.trim(),
			body: input.body,
			...(base ? { base } : {}),
		});
		if (!res.ok) throw new InfrastructureError(res.error);
		const url = typeof res.data === "string" ? res.data : "";
		const number = Number(/\/(\d+)\/?$/.exec(url)?.[1]);
		return {
			message: res.message ?? "PR aberto.",
			workspace: {
				...workspace,
				floors: workspace.floors.map((f) =>
					f.id === floor.id
						? {
								...f,
								statusState: "review" as const,
								statusText: number ? `PR #${number} aberto` : "PR aberto",
								...(url ? { prUrl: url } : {}),
								...(number ? { prNumber: number } : {}),
							}
						: f,
				),
				updatedAt: new Date().toISOString(),
			},
		};
	}
}
