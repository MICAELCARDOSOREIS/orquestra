import {
	type AgentTaskState,
	isTaskOpen,
	type TeamReservation,
	type TeamSnapshot,
	type TeamWait,
} from "../../../../../shared/agent-tasks.ts";

export type TeamTask = TeamSnapshot["tasks"][number];

export interface ITeamSource {
	load(): Promise<TeamSnapshot>;
	subscribe(cb: (snapshot: TeamSnapshot) => void): () => void;
	cancel(taskId: string): Promise<boolean>;
	resume(taskId: string): Promise<boolean>;
}

/** O que o card de um agente precisa saber da equipe. */
export interface NodeTeamInfo {
	readonly waits: readonly TeamWait[];
	readonly reservations: readonly TeamReservation[];
}

const EMPTY: TeamSnapshot = { tasks: [], reservations: [], waits: [] };

/** Fonte única da equipe na tela: cada card assina só a própria parte. */
export class TeamStore {
	readonly source: ITeamSource;
	readonly #listeners = new Set<() => void>();
	#snapshot = EMPTY;
	#byNode = new Map<string, NodeTeamInfo>();
	#stop: (() => void) | null = null;

	constructor(source: ITeamSource) {
		this.source = source;
	}

	subscribe = (listener: () => void): (() => void) => {
		this.#listeners.add(listener);
		if (!this.#stop) this.#start();
		return () => {
			this.#listeners.delete(listener);
			if (this.#listeners.size > 0) return;
			this.#stop?.();
			this.#stop = null;
		};
	};

	snapshot = (): TeamSnapshot => this.#snapshot;
	/** Mesmo objeto enquanto nada mudar para o agente, para o card não renderizar à toa. */
	ofNode = (nodeId: string): NodeTeamInfo | null => this.#byNode.get(nodeId) ?? null;

	#start(): void {
		// Um aviso recebido durante a leitura é mais novo que ela.
		let fresh = true;
		const stop = this.source.subscribe((snapshot) => {
			fresh = false;
			this.#set(snapshot);
		});
		this.#stop = () => {
			fresh = false;
			stop();
		};
		this.source
			.load()
			.then((snapshot) => fresh && this.#set(snapshot))
			.catch(() => {});
	}

	#set(snapshot: TeamSnapshot): void {
		const next = new Map<string, { waits: TeamWait[]; reservations: TeamReservation[] }>();
		const at = (nodeId: string) => {
			const info = next.get(nodeId) ?? { waits: [], reservations: [] };
			next.set(nodeId, info);
			return info;
		};
		for (const wait of snapshot.waits) at(wait.nodeId).waits.push(wait);
		for (const item of snapshot.reservations) at(item.ownerId).reservations.push(item);
		this.#byNode = new Map(
			[...next].map(([nodeId, info]) => {
				const previous = this.#byNode.get(nodeId);
				return [nodeId, previous && JSON.stringify(previous) === JSON.stringify(info) ? previous : info];
			}),
		);
		this.#snapshot = snapshot;
		for (const listener of this.#listeners) listener();
	}
}

export const TEAM_STATE_LABELS: Record<AgentTaskState, string> = {
	queued: "Na fila",
	running: "Trabalhando",
	paused: "Em pausa",
	done: "Concluído",
	failed: "Falhou",
	interrupted: "Interrompido",
	cancelled: "Cancelado",
};

/** Em aberto ou em pausa: ainda não terminou. */
export const isTaskPending = (task: Pick<TeamTask, "state">): boolean =>
	isTaskOpen(task) || task.state === "paused";

/** O começo do pedido, sem a apresentação que `orquestra delegate` põe antes dele. */
export function describePrompt(prompt: string): string {
	const text = prompt.trim();
	const end = /^(Sua responsabilidade: |Seus arquivos: |Outros agentes trabalham na mesma pasta)/.test(text) ? text.indexOf("\n\n") : -1;
	return text.slice(end + 1).trim().slice(0, 300);
}

/** O instante que importa em cada estado: quando pediram, quando começou ou quando terminou. */
export const taskSince = (task: TeamTask): number =>
	task.state === "running"
		? (task.startedAt ?? task.createdAt)
		: isTaskPending(task)
			? task.createdAt
			: (task.endedAt ?? task.createdAt);

export function describeWait(wait: TeamWait): string {
	if (wait.kind === "command") {
		return `Espera a vez de rodar ${wait.target}${wait.ownerName ? `, depois de ${wait.ownerName}` : ""}`;
	}
	return `Espera ${wait.target}${wait.ownerName ? `, com ${wait.ownerName}` : ""}`;
}

/** Versão curta para o cabeçalho do card. */
export const describeWaitShort = (wait: TeamWait): string =>
	wait.kind === "command"
		? "Espera a vez"
		: `Espera ${wait.target.split("/").filter(Boolean).at(-1) ?? wait.target}`;

export interface TeamGroup {
	readonly key: string;
	readonly fromId?: string;
	readonly fromName: string;
	readonly tasks: readonly TeamTask[];
}

export interface TeamAgent extends NodeTeamInfo {
	readonly nodeId: string;
	readonly name: string;
}

export interface TeamView {
	readonly groups: readonly TeamGroup[];
	/** Quem reservou arquivos e quem espera; quem espera vem primeiro. */
	readonly agents: readonly TeamAgent[];
	readonly finished: readonly TeamTask[];
	readonly pending: number;
}

/** Em pausa primeiro: só anda se o usuário mandar. */
const PENDING_ORDER: readonly AgentTaskState[] = ["paused", "running", "queued"];

/** A equipe de um workspace, na ordem em que a Central mostra. */
export function viewTeam(snapshot: TeamSnapshot, workspaceId: string): TeamView {
	const here = <T extends { workspaceId: string }>(items: readonly T[]) =>
		items.filter((item) => item.workspaceId === workspaceId);
	const tasks = here(snapshot.tasks);
	const pending = tasks
		.filter(isTaskPending)
		.sort(
			(a, b) =>
				PENDING_ORDER.indexOf(a.state) - PENDING_ORDER.indexOf(b.state) || a.createdAt - b.createdAt,
		);

	const groups = new Map<string, TeamGroup & { tasks: TeamTask[] }>();
	for (const task of pending) {
		const key = task.fromId ?? `nome:${task.fromName}`;
		const group = groups.get(key) ?? { key, fromId: task.fromId, fromName: task.fromName, tasks: [] };
		group.tasks.push(task);
		groups.set(key, group);
	}

	const agents = new Map<string, { nodeId: string; name: string; waits: TeamWait[]; reservations: TeamReservation[] }>();
	const agent = (nodeId: string, name: string) => {
		const found = agents.get(nodeId) ?? { nodeId, name, waits: [], reservations: [] };
		agents.set(nodeId, found);
		return found;
	};
	for (const wait of here(snapshot.waits)) agent(wait.nodeId, wait.name).waits.push(wait);
	for (const item of here(snapshot.reservations)) agent(item.ownerId, item.ownerName).reservations.push(item);

	return {
		groups: [...groups.values()],
		agents: [...agents.values()],
		finished: tasks
			.filter((task) => !isTaskPending(task))
			.sort((a, b) => taskSince(b) - taskSince(a)),
		pending: pending.length,
	};
}

export interface TeamElsewhere {
	readonly workspaceId: string;
	/** Card que abre o outro workspace. */
	readonly nodeId: string;
	readonly pending: number;
	readonly waiting: number;
}

/** Outros workspaces com pedidos em aberto ou alguém esperando. */
export function teamElsewhere(snapshot: TeamSnapshot, workspaceId: string): TeamElsewhere[] {
	const found = new Map<string, { workspaceId: string; nodeId: string; pending: number; waiting: number }>();
	const at = (id: string, nodeId: string) => {
		const item = found.get(id) ?? { workspaceId: id, nodeId, pending: 0, waiting: 0 };
		found.set(id, item);
		return item;
	};
	for (const task of snapshot.tasks) {
		if (task.workspaceId !== workspaceId && isTaskPending(task)) at(task.workspaceId, task.targetId).pending++;
	}
	for (const wait of snapshot.waits) {
		if (wait.workspaceId !== workspaceId) at(wait.workspaceId, wait.nodeId).waiting++;
	}
	return [...found.values()];
}

export const isTeamEmpty = ({ tasks, reservations, waits }: TeamSnapshot): boolean =>
	tasks.length === 0 && reservations.length === 0 && waits.length === 0;
