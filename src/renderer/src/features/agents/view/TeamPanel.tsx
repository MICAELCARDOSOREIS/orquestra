import { type ReactNode, useEffect, useRef, useState } from "react";
import type { AgentTaskState, TeamSnapshot, TeamWait } from "../../../../../shared/agent-tasks.ts";
import type { Workspace } from "../../../../../shared/types.ts";
import { plural } from "../../../shared/ui-format.ts";
import { formatElapsed } from "../model/AgentActivityStore.ts";
import {
	describePrompt,
	describeWait,
	taskSince,
	TEAM_STATE_LABELS,
	type TeamAgent,
	teamElsewhere,
	type TeamTask,
	viewTeam,
} from "../model/TeamStore.ts";
import { cancelTeamTask, resumeTeamTask } from "../viewmodel/useTeam.ts";
import "./TeamPanel.css";

/** Acima disso, o resto da lista de arquivos fica recolhido. */
const VISIBLE_PATHS = 5;

const DOT_STATE: Record<AgentTaskState, string> = {
	queued: "idle",
	running: "working",
	paused: "waiting",
	done: "done",
	failed: "failed",
	interrupted: "failed",
	cancelled: "none",
};

interface TeamPanelProps {
	snapshot: TeamSnapshot;
	workspaces: readonly Workspace[];
	activeWorkspaceId: string;
	now: number;
	onGoToNode: (workspaceId: string, nodeId: string) => void;
}

/** Quem pediu o quê a quem, quem espera e que arquivos estão reservados, no workspace atual. */
export function TeamPanel({ snapshot, workspaces, activeWorkspaceId, now, onGoToNode }: TeamPanelProps) {
	const panelRef = useRef<HTMLDivElement>(null);
	const [notice, setNotice] = useState("");
	const { groups, agents, finished } = viewTeam(snapshot, activeWorkspaceId);
	const elsewhere = teamElsewhere(snapshot, activeWorkspaceId).flatMap((item) => {
		const name = workspaces.find((w) => w.id === item.workspaceId)?.name;
		return name === undefined ? [] : [{ ...item, name }];
	});
	const nodes = new Map(
		workspaces.find((w) => w.id === activeWorkspaceId)?.nodes.map((n) => [n.id, n.name]),
	);
	const goTo = (nodeId: string) =>
		nodes.has(nodeId) ? () => onGoToNode(activeWorkspaceId, nodeId) : undefined;
	const waitsOf = (nodeId: string) => agents.find((a) => a.nodeId === nodeId)?.waits ?? [];
	// A espera aparece junto do pedido em andamento; sem um, junto dos arquivos do agente.
	const working = new Set(
		groups.flatMap((g) => g.tasks.filter((t) => t.state === "running").map((t) => t.targetId)),
	);
	const listed = agents
		.map((agent) => (working.has(agent.nodeId) ? { ...agent, waits: [] } : agent))
		.filter((agent) => agent.waits.length > 0 || agent.reservations.length > 0);
	// A linha some ou muda de lugar; o foco volta ao painel em vez de se perder.
	const settle = (text: string) => {
		setNotice(text);
		panelRef.current?.focus({ preventScroll: true });
	};

	return (
		<div ref={panelRef} className="team-panel" tabIndex={-1} role="group" aria-label="Equipe">
			<p className="team-notice" role="status">
				{notice}
			</p>
			{groups.length + listed.length + finished.length === 0 && (
				<p className="agent-hub-empty">Nenhum pedido entre agentes neste workspace.</p>
			)}
			{groups.map((group) => (
				<section key={group.key} aria-label={`Pedidos de ${nodes.get(group.key) ?? group.fromName}`}>
					<h3>Pedidos de {nodes.get(group.key) ?? group.fromName}</h3>
					<ul>
						{group.tasks.map((task) => (
							<PendingTask
								key={task.id}
								task={task}
								name={nodes.get(task.targetId) ?? task.targetName}
								waits={task.state === "running" ? waitsOf(task.targetId) : []}
								now={now}
								onGo={goTo(task.targetId)}
								onSettled={settle}
							/>
						))}
					</ul>
				</section>
			))}
			{listed.length > 0 && (
				<section aria-label="Arquivos por agente">
					<h3>Arquivos por agente</h3>
					<ul>
						{listed.map((agent) => (
							<AgentFiles
								key={agent.nodeId}
								agent={agent}
								name={nodes.get(agent.nodeId) ?? agent.name}
								onGo={goTo(agent.nodeId)}
							/>
						))}
					</ul>
				</section>
			)}
			{finished.length > 0 && (
				<details className="team-finished">
					<summary>Terminados há pouco ({finished.length})</summary>
					<ul>
						{finished.map((task) => (
							<li key={task.id}>
								<TaskSummary
									task={task}
									name={nodes.get(task.targetId) ?? task.targetName}
									now={now}
									onGo={goTo(task.targetId)}
								/>
								{task.detail && <p className="team-detail">{task.detail}</p>}
							</li>
						))}
					</ul>
				</details>
			)}
			{elsewhere.length > 0 && (
				<section aria-label="Em outros workspaces">
					<h3>Em outros workspaces</h3>
					<ul>
						{elsewhere.map((item) => (
							<li key={item.workspaceId}>
								<button
									type="button"
									className="agent-hub-item"
									title="Ir até este workspace"
									onClick={() => onGoToNode(item.workspaceId, item.nodeId)}
								>
									<span className="agent-hub-text">
										<strong>{item.name}</strong>
									</span>
									<span className="agent-hub-state">
										{item.pending > 0
											? plural(item.pending, "pedido", "pedidos")
											: plural(item.waiting, "agente esperando", "agentes esperando")}
									</span>
								</button>
							</li>
						))}
					</ul>
				</section>
			)}
		</div>
	);
}

/** Linha que leva ao card do agente; sem botão se o card foi fechado. */
function GoToCard({ onGo, children }: { onGo?: () => void; children: ReactNode }) {
	if (!onGo) {
		return (
			<div className="agent-hub-item team-closed" title="O card deste agente foi fechado">
				{children}
			</div>
		);
	}
	return (
		<button type="button" className="agent-hub-item" title="Ir até o card" onClick={onGo}>
			{children}
		</button>
	);
}

interface TaskSummaryProps {
	task: TeamTask;
	name: string;
	now: number;
	onGo?: () => void;
}

function TaskSummary({ task, name, now, onGo }: TaskSummaryProps) {
	const tone = DOT_STATE[task.state];
	const elapsed = formatElapsed(taskSince(task), now);
	return (
		<GoToCard onGo={onGo}>
			<span className="agent-dot" data-state={tone} aria-hidden="true" />
			<span className="agent-hub-text">
				<strong>{name}</strong>
				<span className="team-prompt">{describePrompt(task.prompt)}</span>
			</span>
			<span className="agent-hub-state" data-state={tone}>
				{TEAM_STATE_LABELS[task.state]}
				<small>{task.state === "paused" || task.state === "queued" ? `pedido ${elapsed}` : elapsed}</small>
			</span>
		</GoToCard>
	);
}

interface PendingTaskProps extends TaskSummaryProps {
	waits: readonly TeamWait[];
	onSettled: (text: string) => void;
}

/** Um pedido em aberto ou em pausa, com as ações e a confirmação na própria linha. */
function PendingTask({ task, name, waits, now, onGo, onSettled }: PendingTaskProps) {
	const [confirming, setConfirming] = useState(false);
	/** Os botões seguem focáveis durante a chamada; desabilitar perderia o foco do teclado. */
	const [busy, setBusy] = useState(false);
	const [error, setError] = useState("");
	const cancelRef = useRef<HTMLButtonElement>(null);
	const returnFocus = useRef(false);

	useEffect(() => {
		if (confirming || !returnFocus.current) return;
		returnFocus.current = false;
		cancelRef.current?.focus();
	}, [confirming]);

	// Ao falhar, o motivo pode vir no próprio pedido; não repete.
	const explained = Boolean(error && task.detail?.startsWith(error.replace(/\.$/, "")));
	const back = () => {
		returnFocus.current = true;
		setConfirming(false);
	};
	const run = async (action: (id: string) => Promise<boolean>, done: string, failed: string) => {
		if (busy) return;
		setBusy(true);
		setError("");
		const ok = await action(task.id);
		setBusy(false);
		if (ok) {
			setConfirming(false);
			onSettled(done);
		} else {
			setError(failed);
			if (confirming) back();
		}
	};

	return (
		<li>
			<TaskSummary task={task} name={name} now={now} onGo={onGo} />
			<WaitLines waits={waits} />
			{task.detail && (
				<p className="team-detail" role={explained ? "alert" : undefined}>
					{task.detail}
				</p>
			)}
			{error && !explained && (
				<p className="team-detail team-error" role="alert">
					{error}
				</p>
			)}
			{confirming ? (
				<div
					className="team-confirm"
					role="group"
					aria-label={`Cancelar o pedido a ${name}`}
					onKeyDown={(e) => {
						if (e.key !== "Escape") return;
						// Fecha só a confirmação, não a Central.
						e.stopPropagation();
						back();
					}}
				>
					<p>
						Cancelar este pedido?
						{task.state === "running" && " O agente já começou e pode continuar trabalhando no card."}
					</p>
					<div className="agent-request-actions">
						<button type="button" autoFocus aria-disabled={busy} onClick={back}>
							Voltar
						</button>
						<button
							type="button"
							className="agent-request-primary"
							aria-disabled={busy}
							onClick={() =>
								void run(
									cancelTeamTask,
									`Pedido a ${name} cancelado.`,
									"Não foi possível cancelar. O pedido pode já ter terminado.",
								)
							}
						>
							Cancelar pedido
						</button>
					</div>
				</div>
			) : (
				<div className="team-actions">
					{task.state === "paused" && (
						<button
							type="button"
							className="agent-hub-link"
							aria-label={`Retomar o pedido a ${name}`}
							aria-disabled={busy}
							onClick={() =>
								void run(
									resumeTeamTask,
									`Pedido a ${name} retomado.`,
									"Não foi possível retomar.",
								)
							}
						>
							Retomar
						</button>
					)}
					<button
						ref={cancelRef}
						type="button"
						className="agent-hub-link"
						aria-label={`Cancelar o pedido a ${name}`}
						aria-disabled={busy}
						onClick={() => {
							setError("");
							setConfirming(true);
						}}
					>
						Cancelar
					</button>
				</div>
			)}
		</li>
	);
}

function WaitLines({ waits }: { waits: readonly TeamWait[] }) {
	return waits.map((wait) => (
		<p key={`${wait.kind}:${wait.target}`} className="team-wait">
			{describeWait(wait)}
		</p>
	));
}

function AgentFiles({ agent, name, onGo }: { agent: TeamAgent; name: string; onGo?: () => void }) {
	const { reservations, waits } = agent;
	const paths = (items: typeof reservations) => (
		<ul className="team-paths">
			{items.map((item) => (
				<li
					key={`${item.kind}:${item.path}`}
					title={item.kind === "area" ? "Reservado até o fim do pedido" : "Reservado até o agente parar"}
				>
					{item.path}
				</li>
			))}
		</ul>
	);
	return (
		<li>
			<GoToCard onGo={onGo}>
				<span className="agent-hub-text">
					<strong>{name}</strong>
				</span>
				{reservations.length > 0 && (
					<span className="agent-hub-state">{plural(reservations.length, "reservado", "reservados")}</span>
				)}
			</GoToCard>
			<WaitLines waits={waits} />
			{reservations.length > 0 && paths(reservations.slice(0, VISIBLE_PATHS))}
			{reservations.length > VISIBLE_PATHS && (
				<details className="team-more">
					<summary>Mais {reservations.length - VISIBLE_PATHS}</summary>
					{paths(reservations.slice(VISIBLE_PATHS))}
				</details>
			)}
		</li>
	);
}
