import { useState } from "react";
import type { AgentTurn } from "../../../../../shared/agent-activity.ts";
import type { Workspace } from "../../../../../shared/types.ts";
import {
	diffLineKind,
	formatDuration,
	formatElapsed,
	shortenPath,
	summarizeTurnWork,
	TURN_OUTCOME_LABELS,
} from "../model/AgentActivityStore.ts";
import { useAgentHistory, useTurnDiff } from "../viewmodel/useAgentActivity.ts";

/** Arquivo alterado; abre o que o agente mudou nele durante o pedido. */
function TurnFile({ turn, file }: { turn: AgentTurn; file: string }) {
	const [open, setOpen] = useState(false);
	const label = shortenPath(file, turn.cwd);
	if (!turn.diffs.includes(file)) return <li title={file}>{label}</li>;
	return (
		<li>
			<button
				type="button"
				className="agent-turn-file"
				title={file}
				aria-expanded={open}
				onClick={() => setOpen(!open)}
			>
				{label}
			</button>
			{open && <TurnDiff turnId={turn.id} file={file} />}
		</li>
	);
}

function TurnDiff({ turnId, file }: { turnId: string; file: string }) {
	const diff = useTurnDiff(turnId, file);
	if (diff === undefined) return <p>Carregando…</p>;
	if (diff === null) return <p>As alterações deste pedido não estão mais guardadas.</p>;
	return (
		<pre className="agent-diff" tabIndex={0} aria-label={`Alterações em ${file}`}>
			{diff.split("\n").map((line, i) => (
				<span key={i} data-kind={diffLineKind(line)}>
					{`${line}\n`}
				</span>
			))}
		</pre>
	);
}

interface AgentHistoryListProps {
	workspaces: readonly Workspace[];
	now: number;
	onGoToNode: (workspaceId: string, nodeId: string) => void;
}

/** O que cada agente fez, do mais recente para o mais antigo. */
export function AgentHistoryList({ workspaces, now, onGoToNode }: AgentHistoryListProps) {
	const { turns, failed, reload, clear } = useAgentHistory();
	const [nodeId, setNodeId] = useState("");
	const [confirming, setConfirming] = useState(false);

	if (failed) {
		return (
			<p className="agent-hub-empty">
				Não foi possível ler o histórico.{" "}
				<button type="button" className="agent-hub-link" onClick={reload}>
					Tentar de novo
				</button>
			</p>
		);
	}
	if (!turns) return <p className="agent-hub-empty">Carregando…</p>;
	if (turns.length === 0) {
		return (
			<p className="agent-hub-empty">
				Nada por aqui ainda. Os pedidos feitos ao Claude Code aparecem sozinhos; Codex e OpenCode
				precisam ser ativados em Configurações, Agentes.
			</p>
		);
	}
	const names = new Map([...turns].reverse().map((t) => [t.nodeId, t.name]));
	const visible = names.has(nodeId) ? turns.filter((t) => t.nodeId === nodeId) : turns;

	return (
		<>
			{names.size > 1 && (
				<select
					className="agent-history-filter"
					aria-label="Filtrar por agente"
					value={names.has(nodeId) ? nodeId : ""}
					onChange={(e) => setNodeId(e.target.value)}
				>
					<option value="">Todos os agentes</option>
					{[...names].map(([id, name]) => (
						<option key={id} value={id}>
							{name}
						</option>
					))}
				</select>
			)}
			<ul className="agent-hub-list">
				{visible.map((turn) => {
					const ws = workspaces.find((w) => w.id === turn.workspaceId);
					const exists = ws?.nodes.some((n) => n.id === turn.nodeId);
					const work = summarizeTurnWork(turn);
					return (
						<li key={turn.id}>
							<details className="agent-turn">
								<summary>
									<strong>{turn.prompt || "Pedido sem texto"}</strong>
									<span>
										{turn.name} · {TURN_OUTCOME_LABELS[turn.outcome]}{" "}
										{turn.endedAt === null
											? formatElapsed(turn.startedAt, now)
											: `em ${formatDuration(turn.endedAt - turn.startedAt)}`}
										{work && ` · ${work}`}
									</span>
								</summary>
								{turn.message && <p>{turn.message}</p>}
								{turn.files.length > 0 && (
									<ul aria-label="Arquivos alterados">
										{turn.files.map((file) => (
											<TurnFile key={file} turn={turn} file={file} />
										))}
									</ul>
								)}
								<p className="agent-turn-meta">
									{new Date(turn.startedAt).toLocaleString("pt-BR", {
										dateStyle: "short",
										timeStyle: "short",
									})}
									{ws && ` · ${ws.name}`}
								</p>
								{exists && (
									<button
										type="button"
										className="agent-hub-link"
										onClick={() => onGoToNode(turn.workspaceId, turn.nodeId)}
									>
										Ir até o card
									</button>
								)}
							</details>
						</li>
					);
				})}
			</ul>
			<div className="agent-request-actions agent-history-footer">
				{confirming ? (
					<>
						<button type="button" onClick={() => setConfirming(false)}>
							Cancelar
						</button>
						<button
							type="button"
							onClick={() => {
								setConfirming(false);
								void clear();
							}}
						>
							Apagar tudo
						</button>
					</>
				) : (
					<button type="button" onClick={() => setConfirming(true)}>
						Limpar histórico
					</button>
				)}
			</div>
		</>
	);
}
