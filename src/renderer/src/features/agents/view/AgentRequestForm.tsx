import { type FormEvent, useEffect, useRef, useState } from "react";
import type { AgentDecision, AgentRequest } from "../../../../../shared/agent-activity.ts";
import { decideAgentRequest, replyToAgent } from "../viewmodel/useAgentActivity.ts";

/** Um segundo pedido pode surgir no lugar do primeiro: evita aprová-lo com um clique duplo. */
const ARM_DELAY_MS = 600;

interface AgentRequestFormProps {
	request: AgentRequest;
	agent: string;
}

/** Pedido do agente com a resposta ali mesmo. */
export function AgentRequestForm({ request, agent }: AgentRequestFormProps) {
	const [armed, setArmed] = useState(false);
	const [sending, setSending] = useState(false);
	const [error, setError] = useState("");
	const [feedback, setFeedback] = useState("");
	const [picked, setPicked] = useState<Record<string, string[]>>({});
	useEffect(() => {
		const timer = window.setTimeout(() => setArmed(true), ARM_DELAY_MS);
		return () => window.clearTimeout(timer);
	}, []);

	const decide = async (decision: AgentDecision) => {
		setSending(true);
		setError("");
		const ok = await decideAgentRequest(request.id, decision).catch(() => false);
		if (!ok) {
			setSending(false);
			setError("Este pedido já foi respondido ou expirou. Confira no card.");
		}
	};
	const disabled = !armed || sending;

	const isPlan = request.kind === "plan";
	if (request.kind === "question") {
		const complete = request.questions.every((q) => (picked[q.question]?.length ?? 0) > 0);
		return (
			<form
				className="agent-request"
				aria-label={`Pergunta de ${agent}`}
				onSubmit={(e) => {
					e.preventDefault();
					void decide({
						behavior: "answer",
						answers: Object.fromEntries(
							request.questions.map((q) => [q.question, (picked[q.question] ?? []).join(", ")]),
						),
					});
				}}
			>
				{request.questions.map((q) => (
					<fieldset key={q.question} disabled={sending}>
						<legend>{q.question}</legend>
						{q.options.map((option) => {
							const current = picked[q.question] ?? [];
							const checked = current.includes(option.label);
							return (
								<label key={option.label}>
									<input
										type={q.multiSelect ? "checkbox" : "radio"}
										name={`${request.id}-${q.question}`}
										checked={checked}
										onChange={() =>
											setPicked({
												...picked,
												[q.question]: !q.multiSelect
													? [option.label]
													: checked
														? current.filter((label) => label !== option.label)
														: [...current, option.label],
											})
										}
									/>
									<span>
										{option.label}
										{option.description && <small>{option.description}</small>}
									</span>
								</label>
							);
						})}
					</fieldset>
				))}
				<div className="agent-request-actions">
					<button type="submit" className="agent-request-primary" disabled={disabled || !complete}>
						Enviar resposta
					</button>
				</div>
				{error && <p role="alert">{error}</p>}
			</form>
		);
	}

	return (
		<div className="agent-request" role="group" aria-label={`Pedido de ${agent}`}>
			<p>{request.title}</p>
			<pre tabIndex={0} aria-label={isPlan ? "Plano" : "Conteúdo do pedido"}>
				{request.detail}
			</pre>
			{request.truncated && (
				<p>O pedido é longo demais para caber aqui. Leia e aprove no card, ou negue por aqui.</p>
			)}
			{isPlan && (
				<textarea
					rows={2}
					value={feedback}
					aria-label="O que mudar no plano"
					placeholder="O que mudar no plano (opcional)"
					onChange={(e) => setFeedback(e.target.value)}
				/>
			)}
			<div className="agent-request-actions">
				<button
					type="button"
					disabled={disabled}
					onClick={() => void decide({ behavior: "deny", message: feedback })}
				>
					{isPlan ? "Pedir mudanças" : "Negar"}
				</button>
				{!request.truncated && (
					<button
						type="button"
						className="agent-request-primary"
						disabled={disabled || Boolean(feedback.trim())}
						onClick={() => void decide({ behavior: "allow" })}
					>
						{isPlan ? "Aprovar plano" : "Permitir uma vez"}
					</button>
				)}
			</div>
			{error && <p role="alert">{error}</p>}
		</div>
	);
}

interface AgentReplyFormProps {
	nodeId: string;
	agent: string;
	onDone: () => void;
}

/** Nova mensagem para um agente parado. */
export function AgentReplyForm({ nodeId, agent, onDone }: AgentReplyFormProps) {
	const [text, setText] = useState("");
	const [error, setError] = useState("");
	const inputRef = useRef<HTMLTextAreaElement>(null);
	useEffect(() => inputRef.current?.focus(), []);
	const submit = async (e?: FormEvent) => {
		e?.preventDefault();
		if (!text.trim()) return;
		if (await replyToAgent(nodeId, text).catch(() => false)) onDone();
		else setError("O agente não pode receber mensagens agora. Confira no card.");
	};
	return (
		<form className="agent-request" onSubmit={submit}>
			<textarea
				ref={inputRef}
				rows={2}
				value={text}
				aria-label={`Mensagem para ${agent}`}
				placeholder="Escreva a próxima instrução"
				onChange={(e) => setText(e.target.value)}
				onKeyDown={(e) => {
					if (e.key === "Escape") {
						e.stopPropagation();
						onDone();
					} else if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
						void submit(e);
					}
				}}
			/>
			<div className="agent-request-actions">
				<button type="button" onClick={onDone}>
					Cancelar
				</button>
				<button type="submit" className="agent-request-primary" disabled={!text.trim()}>
					Enviar
				</button>
			</div>
			{error && <p role="alert">{error}</p>}
		</form>
	);
}
