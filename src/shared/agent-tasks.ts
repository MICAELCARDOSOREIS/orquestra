/** Pedidos que um terminal faz a outro por `orquestra ask`. */

export type AgentTaskState =
	| "queued"
	| "running"
	/** O app fechou antes do fim; só volta a andar quando o usuário ou o Maestro mandar. */
	| "paused"
	| "done"
	| "failed"
	| "interrupted"
	| "cancelled";

export interface AgentTask {
	id: string;
	/** Ausente quando o pedido vem de fora de um card. */
	fromId?: string;
	fromName: string;
	targetId: string;
	targetName: string;
	workspaceId: string;
	prompt: string;
	state: AgentTaskState;
	/** Mensagem final do agente ou, em terminais comuns, a saída do comando. */
	output: string;
	/** Arquivos que o agente alterou ao atender o pedido. */
	files: string[];
	/** Parte do trabalho de uma equipe, criada por `orquestra delegate`. */
	team?: boolean;
	/** Por que ainda não começou, não terminou ou falhou. */
	detail?: string;
	/** A resposta foi uma pergunta ou mensagem enviada de volta, não o fim do trabalho. */
	answeredByAsk?: boolean;
	createdAt: number;
	startedAt: number | null;
	endedAt: number | null;
}

export const isTaskOpen = (task: Pick<AgentTask, "state">): boolean =>
	task.state === "queued" || task.state === "running";

/** Arquivo ou pasta que só um agente da equipe pode alterar por enquanto. */
export interface TeamReservation {
	workspaceId: string;
	/** Relativo à pasta do projeto. */
	path: string;
	ownerId: string;
	ownerName: string;
	/** `area` vale até o fim do pedido; `file`, até o fim do turno. */
	kind: "area" | "file";
}

/** Um agente parado até outro terminar. */
export interface TeamWait {
	workspaceId: string;
	nodeId: string;
	name: string;
	kind: "file" | "command";
	/** Arquivo esperado ou comando que aguarda a vez. */
	target: string;
	ownerId?: string;
	ownerName?: string;
}

/** O que a Central mostra das equipes, de todos os workspaces. */
export interface TeamSnapshot {
	/** Em aberto, em pausa e os que terminaram há pouco; do mais novo ao mais antigo, sem `output`. */
	tasks: Array<Omit<AgentTask, "output">>;
	reservations: TeamReservation[];
	waits: TeamWait[];
}
