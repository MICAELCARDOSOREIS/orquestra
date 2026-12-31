import { MemoryStick } from "lucide-react";
import { useEffect, useState } from "react";
import { AGENT_STATE_LABELS } from "../../../../../shared/agent-activity.ts";
import type { Workspace } from "../../../../../shared/types.ts";
import { plural } from "../../../shared/ui-format.ts";
import {
	canReply,
	formatElapsed,
	sortByAttention,
	summarizeActivity,
} from "../model/AgentActivityStore.ts";
import { isTeamEmpty, viewTeam } from "../model/TeamStore.ts";
import { AgentHistoryList } from "./AgentHistoryList.tsx";
import { AgentUsageMeters } from "./AgentUsageMeters.tsx";
import { AgentReplyForm, AgentRequestForm } from "./AgentRequestForm.tsx";
import { TeamPanel } from "./TeamPanel.tsx";
import { useAgentActivityList } from "../viewmodel/useAgentActivity.ts";
import { useTeamSnapshot } from "../viewmodel/useTeam.ts";
import "./AgentHub.css";

interface AgentHubProps {
	workspaces: readonly Workspace[];
	activeWorkspaceId: string;
	open: boolean;
	onToggle: () => void;
	onClose: () => void;
	onGoToNode: (workspaceId: string, nodeId: string) => void;
	onReleaseInactive: () => void;
}

/** Central de agentes: quem precisa de você, quem terminou e quem ainda trabalha, em todos os workspaces. */
export function AgentHub({
	workspaces,
	activeWorkspaceId,
	open,
	onToggle,
	onClose,
	onGoToNode,
	onReleaseInactive,
}: AgentHubProps) {
	const items = useAgentActivityList();
	const summary = summarizeActivity(items);
	const [tab, setTab] = useState<"now" | "team" | "history">("now");
	const team = useTeamSnapshot();
	const pending = viewTeam(team, activeWorkspaceId).pending;
	// Quem não usa equipe não vê a aba; quem está nela não a perde quando o trabalho acaba.
	const showTeam =
		tab === "team" ||
		!isTeamEmpty(team) ||
		workspaces.some(
			(w) => w.id === activeWorkspaceId && w.nodes.some((n) => n.kind === "terminal" && (n.maestro || n.leaderId)),
		);
	const [replyTo, setReplyTo] = useState<string | null>(null);
	const goTo = (workspaceId: string, nodeId: string) => {
		onClose();
		onGoToNode(workspaceId, nodeId);
	};
	const [now, setNow] = useState(() => Date.now());
	useEffect(() => {
		if (!open) return;
		setNow(Date.now());
		const timer = window.setInterval(() => setNow(Date.now()), 30_000);
		return () => window.clearInterval(timer);
	}, [open, items]);

	return (
		<div
			className="hud-menu-anchor sidebar-sessions-anchor"
			onKeyDown={(e) => {
				if (!open || e.key !== "Escape") return;
				e.stopPropagation();
				onClose();
			}}
		>
			<button
				type="button"
				className={`icon-btn sidebar-sessions-btn ${open ? "active" : ""}`}
				title="Central de agentes"
				aria-label={`Central de agentes: ${summary.text}`}
				aria-expanded={open}
				onClick={onToggle}
			>
				<span className="agent-dot" data-state={summary.tone} aria-hidden="true" />
				<span className="agent-hub-summary">{summary.text}</span>
			</button>
			{open && (
				<div
					className="hud-submenu drop-up agent-hub"
					role="dialog"
					aria-label="Central de agentes"
				>
					<div className="agent-hub-tabs" role="group" aria-label="Ver">
						<button type="button" aria-pressed={tab === "now"} onClick={() => setTab("now")}>
							Agora
						</button>
						{showTeam && (
							<button type="button" aria-pressed={tab === "team"} onClick={() => setTab("team")}>
								Equipe
								{pending > 0 && (
									<span
										className="agent-hub-count"
										role="img"
										aria-label={plural(pending, "pedido em aberto", "pedidos em aberto")}
									>
										{pending}
									</span>
								)}
							</button>
						)}
						<button type="button" aria-pressed={tab === "history"} onClick={() => setTab("history")}>
							Histórico
						</button>
					</div>
					{tab === "history" ? (
						<AgentHistoryList workspaces={workspaces} now={now} onGoToNode={goTo} />
					) : tab === "team" ? (
						<TeamPanel
							snapshot={team}
							workspaces={workspaces}
							activeWorkspaceId={activeWorkspaceId}
							now={now}
							onGoToNode={goTo}
						/>
					) : items.length === 0 ? (
						<p className="agent-hub-empty">
							Nenhum terminal aberto. Inicie um agente pela barra inferior do canvas.
						</p>
					) : (
						<ul className="agent-hub-list">
							{sortByAttention(items).map((item) => {
								const ws = workspaces.find((w) => w.id === item.workspaceId);
								const node = ws?.nodes.find((n) => n.id === item.nodeId);
								if (!ws || !node) return null;
								return (
									<li key={item.nodeId}>
										<button
											type="button"
											className="agent-hub-item"
											title="Ir até o card"
											onClick={() => goTo(ws.id, node.id)}
										>
											<span className="agent-dot" data-state={item.state} aria-hidden="true" />
											<span className="agent-hub-text">
												<strong>{node.name}</strong>
												<span title={"responsibility" in node ? node.responsibility : undefined}>
													{"responsibility" in node && node.responsibility
														? `${ws.name} · ${node.responsibility}`
														: ws.name}
												</span>
											</span>
											<span
												className="agent-hub-state"
												data-state={item.state}
												title={
													item.source === "hook"
														? "Informado pelo agente"
														: "Estimado pela saída do terminal"
												}
											>
												{item.sleeping && item.state === "idle" ? "Em repouso" : AGENT_STATE_LABELS[item.state]}
												<small>
													{item.sleeping && item.state !== "idle" ? "em repouso, " : ""}
													{formatElapsed(item.since, now)}
												</small>
											</span>
										</button>
										{item.request ? (
											<AgentRequestForm key={item.request.id} request={item.request} agent={node.name} />
										) : canReply(item) && replyTo !== item.nodeId ? (
											<button
												type="button"
												className="agent-hub-link"
												aria-label={`Responder a ${node.name}`}
												onClick={() => setReplyTo(item.nodeId)}
											>
												Responder
											</button>
										) : (
											canReply(item) && (
												<AgentReplyForm
													nodeId={item.nodeId}
													agent={node.name}
													onDone={() => setReplyTo(null)}
												/>
											)
										)}
									</li>
								);
							})}
						</ul>
					)}
					<AgentUsageMeters now={now} />
					<div className="hud-submenu-divider" role="separator" />
					<button
						type="button"
						className="hud-submenu-item"
						title="Descarrega andares inativos; terminais com trabalho em andamento continuam abertos"
						onClick={() => {
							onClose();
							onReleaseInactive();
						}}
					>
						<MemoryStick size={14} aria-hidden="true" />
						<span>Liberar RAM dos inativos</span>
					</button>
				</div>
			)}
		</div>
	);
}
