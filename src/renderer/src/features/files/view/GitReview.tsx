import { ArrowDownToLine, ArrowUpFromLine, GitBranch, GitPullRequest, History, Send, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import type { GitFileChange } from "../../../../../shared/git.ts";
import type { IFileExplorerUseCases } from "../usecase/IFileExplorerUseCases.ts";
import { useGitReview } from "../viewmodel/useGitReview.ts";
import "./GitReview.css";

const KIND_MARK: Record<GitFileChange["kind"], string> = {
	novo: "N",
	alterado: "A",
	removido: "R",
	renomeado: "→",
	conflito: "!",
};

export interface ReviewAgent {
	readonly id: string;
	readonly name: string;
}

export interface GitReviewProps {
	dir: string;
	agents: readonly ReviewAgent[];
	useCases?: IFileExplorerUseCases;
}

type Panel = "review" | "log" | "pr";

export function GitReview({ dir, agents, useCases }: GitReviewProps) {
	const vm = useGitReview(dir, true, useCases);
	const [panel, setPanel] = useState<Panel>("review");
	const [message, setMessage] = useState("");
	const [comment, setComment] = useState("");
	const [agentId, setAgentId] = useState("");
	const [pr, setPr] = useState({ title: "", body: "", base: "" });
	const linesRef = useRef<HTMLDivElement>(null);
	const dragging = useRef(false);
	const agent = agents.find((a) => a.id === agentId) ?? agents[0];

	useEffect(() => {
		const stop = () => {
			dragging.current = false;
		};
		window.addEventListener("pointerup", stop);
		return () => window.removeEventListener("pointerup", stop);
	}, []);

	useEffect(() => {
		linesRef.current?.querySelector(`[data-row="${vm.focusRow}"]`)?.scrollIntoView({ block: "nearest" });
	}, [vm.focusRow]);

	if (!vm.status) return <div className="file-tree-msg">{vm.feedback?.text ?? "Consultando o Git…"}</div>;
	if (!vm.status.repo) return <div className="file-tree-msg">Esta pasta não é um repositório Git.</div>;

	const { status } = vm;
	const selecting = vm.from >= 0;

	const moveRow = (delta: number, extend: boolean) => {
		const next = vm.focusRow < 0 ? 0 : Math.max(0, Math.min(vm.rows.length - 1, vm.focusRow + delta));
		if (vm.rows.length > 0) vm.pickRow(next, extend);
	};

	return (
		<div className="git-review">
			<div className="git-review-bar">
				<span className="file-tree-branch">
					<GitBranch size={12} aria-hidden="true" />
					{status.branch || "sem branch"}
				</span>
				{(status.ahead > 0 || status.behind > 0) && (
					<span className="git-review-sync">
						{status.ahead > 0 && `${status.ahead} para enviar`}
						{status.ahead > 0 && status.behind > 0 && " · "}
						{status.behind > 0 && `${status.behind} para baixar`}
					</span>
				)}
				<span className="git-review-spacer" />
				{status.files.length > 0 && (
					<button type="button" className="git-review-btn" disabled={!!vm.busy} onClick={() => void vm.simple("stash")}>
						Guardar
					</button>
				)}
				{status.stashes > 0 && (
					<button type="button" className="git-review-btn" disabled={!!vm.busy} onClick={() => void vm.simple("stash-pop")}>
						Recuperar ({status.stashes})
					</button>
				)}
				{status.upstream && (
					<button type="button" className="git-review-btn" disabled={!!vm.busy} onClick={() => void vm.simple("pull")}>
						<ArrowDownToLine size={12} aria-hidden="true" /> {vm.busy === "pull" ? "Baixando…" : "Baixar"}
					</button>
				)}
				<button type="button" className="git-review-btn" disabled={!!vm.busy} onClick={() => void vm.simple("push")}>
					<ArrowUpFromLine size={12} aria-hidden="true" /> {vm.busy === "push" ? "Enviando…" : "Enviar"}
				</button>
				<button
					type="button"
					className="git-review-btn"
					aria-pressed={panel === "pr"}
					onClick={() => setPanel((p) => (p === "pr" ? "review" : "pr"))}
				>
					<GitPullRequest size={12} aria-hidden="true" /> Abrir PR
				</button>
				<button
					type="button"
					className="git-review-btn"
					aria-pressed={panel === "log"}
					onClick={() => {
						if (panel !== "log") void vm.loadLog();
						setPanel((p) => (p === "log" ? "review" : "log"));
					}}
				>
					<History size={12} aria-hidden="true" /> Histórico
				</button>
			</div>

			{vm.feedback && (
				<div className={`git-review-feedback is-${vm.feedback.kind}`} role={vm.feedback.kind === "error" ? "alert" : "status"}>
					<span>{vm.feedback.text}</span>
					<button type="button" className="card-mini-btn" aria-label="Dispensar aviso" onClick={vm.dismiss}>
						<X size={12} />
					</button>
				</div>
			)}

			{panel === "log" ? (
				<div className="git-review-log" tabIndex={0} aria-label="Histórico de commits">
					{vm.log.map((entry, index) => (
						<div key={index} className="git-review-commit">
							<span className="git-review-graph" aria-hidden="true">{entry.graph}</span>
							{entry.hash && (
								<>
									<code>{entry.hash}</code>
									<span className="git-review-subject">
										{entry.refs && <b>{entry.refs} </b>}
										{entry.subject}
									</span>
									<span className="git-review-when">{entry.author} · {entry.when}</span>
								</>
							)}
						</div>
					))}
				</div>
			) : panel === "pr" ? (
				<form
					className="git-review-pr"
					onSubmit={(e) => {
						e.preventDefault();
						void vm.openPr(pr.title, pr.body, pr.base).then((res) => {
							if (!res.ok) return;
							setPr({ title: "", body: "", base: "" });
							setPanel("review");
						});
					}}
				>
					<label>
						Título
						<input className="orq-input" required value={pr.title} onChange={(e) => setPr({ ...pr, title: e.target.value })} />
					</label>
					<label>
						Descrição
						<textarea className="orq-input" rows={4} value={pr.body} onChange={(e) => setPr({ ...pr, body: e.target.value })} />
					</label>
					<label>
						Branch de destino
						<input
							className="orq-input orq-input-mono"
							placeholder={status.base ?? "padrão do repositório"}
							value={pr.base}
							onChange={(e) => setPr({ ...pr, base: e.target.value })}
						/>
					</label>
					<p className="orq-field-hint">
						Envia a branch {status.branch} e abre o PR com sua conta do gh ou glab. Alterações sem commit ficam de fora.
					</p>
					<div className="orq-form-actions">
						<button type="button" className="btn" onClick={() => setPanel("review")}>Cancelar</button>
						<button type="submit" className="btn accent" disabled={!!vm.busy || !pr.title.trim()}>
							{vm.busy === "pr" ? "Abrindo…" : "Enviar e abrir PR"}
						</button>
					</div>
				</form>
			) : status.files.length === 0 ? (
				<div className="file-tree-msg">Nenhuma alteração pendente.</div>
			) : (
				<div className="git-review-split">
					<div className="git-review-side">
						<ul className="git-review-files" aria-label="Arquivos alterados">
							{status.files.map((f) => (
								<li key={f.path} className={f.path === vm.file?.path ? "is-selected" : ""}>
									<input
										type="checkbox"
										aria-label={`Incluir ${f.path} no commit`}
										checked={vm.isIncluded(f)}
										onChange={() => vm.toggle(f)}
									/>
									<button
										type="button"
										aria-current={f.path === vm.file?.path}
										title={f.oldPath ? `${f.oldPath} → ${f.path}` : f.path}
										onClick={() => vm.selectFile(f.path)}
									>
										<span className={`git-review-kind is-${f.kind}`} title={f.kind}>{KIND_MARK[f.kind]}</span>
										<bdi>{f.path}</bdi>
									</button>
								</li>
							))}
						</ul>
						<form
							className="git-review-commit-form"
							onSubmit={(e) => {
								e.preventDefault();
								void vm.commit(message).then((res) => res.ok && setMessage(""));
							}}
						>
							<textarea
								rows={2}
								className="orq-input"
								aria-label="Mensagem do commit"
								placeholder="Mensagem do commit"
								value={message}
								onChange={(e) => setMessage(e.target.value)}
							/>
							<button type="submit" className="btn accent" disabled={!!vm.busy || !message.trim() || vm.included.length === 0}>
								{vm.busy === "commit" ? "Gravando…" : `Commit (${vm.included.length})`}
							</button>
						</form>
					</div>

					<div className="git-review-main">
						<div
							ref={linesRef}
							className="git-review-lines"
							role="listbox"
							aria-multiselectable="true"
							aria-label={`Alterações de ${vm.file?.path ?? "arquivo"}. Use as setas para escolher e Shift para ampliar.`}
							aria-activedescendant={vm.focusRow >= 0 ? `git-row-${vm.focusRow}` : undefined}
							tabIndex={0}
							onKeyDown={(e) => {
								if (e.key === "ArrowDown" || e.key === "ArrowUp") {
									e.preventDefault();
									moveRow(e.key === "ArrowDown" ? 1 : -1, e.shiftKey);
								} else if (e.key === "Escape" && selecting) {
									e.stopPropagation();
									vm.clearRange();
								}
							}}
						>
							{vm.diffNote && <div className="file-tree-trunc">{vm.diffNote}</div>}
							{vm.rows.length === 0 && !vm.diffNote && (
								<div className="file-tree-msg">Sem linhas para mostrar (arquivo binário, vazio ou só renomeado).</div>
							)}
							{vm.rows.map((row, index) => {
								const picked = index >= vm.from && index <= vm.to;
								return (
									<div
										key={index}
										id={`git-row-${index}`}
										data-row={index}
										role="option"
										aria-selected={picked}
										className={`git-review-row is-${row.kind} ${picked ? "is-picked" : ""}`}
										onPointerDown={(e) => {
											if (e.button !== 0) return;
											dragging.current = true;
											vm.pickRow(index, e.shiftKey);
										}}
										onPointerEnter={() => dragging.current && vm.pickRow(index, true)}
									>
										<span className="git-review-num">{row.newLine ?? row.oldLine ?? ""}</span>
										<span className="git-review-sign">{row.kind === "add" ? "+" : row.kind === "del" ? "−" : ""}</span>
										<span className="git-review-text">{row.text || " "}</span>
									</div>
								);
							})}
							{vm.truncated && <div className="file-tree-trunc">Alteração longa: exibindo as primeiras linhas.</div>}
						</div>

						{selecting && (
							<form
								className="git-review-ask"
								onSubmit={(e) => {
									e.preventDefault();
									if (agent) void vm.ask(agent.id, agent.name, comment).then((ok) => ok && setComment(""));
								}}
							>
								{agents.length === 0 ? (
									<span className="orq-field-hint">Abra um agente neste andar para pedir um ajuste.</span>
								) : (
									<>
										<textarea
											rows={2}
											className="orq-input"
											aria-label="O que fazer com o trecho selecionado"
											placeholder="O que o agente deve fazer com este trecho?"
											value={comment}
											onChange={(e) => setComment(e.target.value)}
											onKeyDown={(e) => {
												if (e.key === "Enter" && !e.shiftKey) {
													e.preventDefault();
													e.currentTarget.form?.requestSubmit();
												}
											}}
										/>
										<select className="orq-input" aria-label="Agente" value={agent?.id} onChange={(e) => setAgentId(e.target.value)}>
											{agents.map((a) => (
												<option key={a.id} value={a.id}>{a.name}</option>
											))}
										</select>
										<button type="submit" className="btn accent" disabled={!!vm.busy || !comment.trim()}>
											<Send size={12} aria-hidden="true" /> {vm.busy === "ask" ? "Enviando…" : "Pedir ajuste"}
										</button>
									</>
								)}
								<button type="button" className="card-mini-btn" aria-label="Limpar seleção" onClick={vm.clearRange}>
									<X size={12} />
								</button>
							</form>
						)}
					</div>
				</div>
			)}
		</div>
	);
}
