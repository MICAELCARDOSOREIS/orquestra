import { FileText } from "lucide-react";
import { type ReactNode, useEffect, useRef, useState } from "react";
import {
	CHAT_THREAD_COLORS,
	type ChatMessage,
	type ChatThreadColor,
	type TerminalNode,
} from "../../../../shared/types.ts";
import {
	classifyAttachment,
	formatLatexExpression,
	parseRichChatSegments,
} from "../../features/terminals/model/chat-rich-format.ts";
import { handleRovingKeyDown, plural } from "../../shared/ui-format.ts";
import { MermaidDiagram } from "./MermaidDiagram.tsx";
import { isReducedMotionPreferred } from "./terminal-helpers.ts";

function renderChatInline(text: string): ReactNode[] {
	const segments = parseRichChatSegments(text);
	return segments.map((seg, idx) => {
		switch (seg.type) {
			case "math-block":
				return (
					<div key={idx} className="chat-math-block" title={seg.content}>
						{formatLatexExpression(seg.content)}
					</div>
				);
			case "math-inline":
				return (
					<span key={idx} className="chat-math-inline" title={seg.content}>
						{formatLatexExpression(seg.content)}
					</span>
				);
			case "code-block":
				if (seg.label === "mermaid") return <MermaidDiagram key={idx} source={seg.content} />;
				return (
					<pre key={idx} className="md-code-block">
						<code>{seg.content}</code>
					</pre>
				);
			case "code-inline":
				return (
					<code key={idx} className="md-inline-code">
						{seg.content}
					</code>
				);
			case "bold":
				return <strong key={idx}>{seg.content}</strong>;
			case "link":
				return (
					<a
						key={idx}
						href={seg.content}
						target="_blank"
						rel="noreferrer"
						className="chat-link"
					>
						{seg.label ?? seg.content}
					</a>
				);
			default:
				return <span key={idx}>{seg.content}</span>;
		}
	});
}

export interface TerminalChatViewProps {
	activeThread: ChatThreadColor;
	threads: TerminalNode["threads"];
	threadMessages: readonly ChatMessage[];
	onSelectThread: (threadId: ChatThreadColor) => void;
	onAnswerQuestion: (messageId: string, selectedLabel: string) => void;
}

/** Visualização do Modo Chat com 7 threads coloridas, prévias de anexos e opções interativas. */
export function TerminalChatView({
	activeThread,
	threads,
	threadMessages,
	onSelectThread,
	onAnswerQuestion,
}: TerminalChatViewProps) {
	const chatEndRef = useRef<HTMLDivElement | null>(null);
	const [openPreviews, setOpenPreviews] = useState<Record<string, boolean>>({});

	useEffect(() => {
		chatEndRef.current?.scrollIntoView({
			behavior: isReducedMotionPreferred() ? "instant" : "smooth",
		});
	}, [activeThread, threadMessages.length]);

	return (
		<div className="chat-mode-wrap" onPointerDown={(e) => e.stopPropagation()}>
			<div
				className="chat-threads-bar"
				role="tablist"
				aria-label="Threads de chat"
				onKeyDown={(e) =>
					handleRovingKeyDown(e, '[role="tab"]', {
						onSelect: (el) => {
							const id = el.dataset.threadId as ChatThreadColor | undefined;
							if (id) onSelectThread(id);
						},
					})
				}
			>
				{CHAT_THREAD_COLORS.map((th) => {
					const count = threads?.[th.id]?.length ?? 0;
					const active = activeThread === th.id;
					return (
						<button
							key={th.id}
							data-thread-id={th.id}
							type="button"
							role="tab"
							tabIndex={active ? 0 : -1}
							aria-selected={active}
							aria-label={`Thread ${th.label} (${plural(count, "mensagem", "mensagens")})`}
							className={`thread-pill-btn ${active ? "active" : ""}`}
							title={`Thread ${th.label} (${plural(count, "mensagem", "mensagens")})`}
							onClick={() => onSelectThread(th.id)}
						>
							<span
								aria-hidden="true"
								style={{
									width: 8,
									height: 8,
									borderRadius: "50%",
									background: th.hex,
								}}
							/>
							{count > 0 && <span>{count}</span>}
						</button>
					);
				})}
			</div>

			<div className="chat-messages-scroll">
				{threadMessages.length === 0 ? (
					<div style={{ color: "var(--text-muted)", fontSize: 12.5, padding: 12 }}>
						Nenhuma mensagem nesta thread ({activeThread}). Envie uma mensagem abaixo ou use{" "}
						<code>orquestra say --thread {activeThread}</code> no agente.
					</div>
				) : (
					threadMessages.map((msg) => (
						<div
							key={msg.id}
							className={`chat-bubble ${msg.role} ${msg.progress ? "progress" : ""}`}
						>
							<div>{renderChatInline(msg.text)}</div>
							{msg.attachments && msg.attachments.length > 0 && (
								<div className="chat-attachments">
									{msg.attachments.map((att, idx) => {
										const info = classifyAttachment(att);
										if (info.kind === "image" && info.previewUrl) {
											return (
												<div key={idx} style={{ width: "100%" }}>
													<img
														src={info.previewUrl}
														alt={info.name}
														className="chat-img-preview"
													/>
													<span className="chat-attachment-chip" style={{ marginTop: 4 }}>
														<FileText size={10} /> {info.name}
													</span>
												</div>
											);
										}
										const previewKey = `${msg.id}:${idx}`;
										const isRichPreview =
											(info.kind === "pdf" || info.kind === "html") &&
											Boolean(info.previewUrl);
										const previewExpanded = Boolean(openPreviews[previewKey]);
										return (
											<div
												key={idx}
												style={{ width: previewExpanded ? "100%" : "auto" }}
											>
												{isRichPreview ? (
													<button
														type="button"
														className="chat-attachment-btn"
														title={info.previewUrl ?? att}
														aria-expanded={previewExpanded}
														onClick={() =>
															setOpenPreviews((prev) => ({
																...prev,
																[previewKey]: !prev[previewKey],
															}))
														}
													>
														<FileText size={10} aria-hidden="true" /> {info.name} (
														{info.kind.toUpperCase()} ·{" "}
														{previewExpanded ? "fechar" : "visualizar"})
													</button>
												) : (
													<span className="chat-attachment-chip" title={info.previewUrl ?? att}>
														<FileText size={10} aria-hidden="true" /> {info.name}
													</span>
												)}
												{isRichPreview && previewExpanded && (
													<iframe
														sandbox=""
														src={info.previewUrl}
														title={`Prévia de ${info.name}`}
														style={{
															width: "100%",
															height: 220,
															marginTop: 6,
															borderRadius: 8,
															border: "1px solid var(--border-subtle)",
															background: "#ffffff",
														}}
													/>
												)}
											</div>
										);
									})}
								</div>
							)}
							{msg.question && (
								<div className="chat-question-options">
									{msg.question.options.map((opt) => {
										const isSelected = msg.question?.selected === opt.label;
										return (
											<button
												key={opt.label}
												type="button"
												className={`chat-question-option ${isSelected ? "selected" : ""}`}
												onClick={() => onAnswerQuestion(msg.id, opt.label)}
											>
												<strong>
													{opt.label} {opt.recommended ? "★ Recomendado" : ""}
												</strong>
												{opt.detail && (
													<span style={{ fontSize: 11.5, color: "var(--text-secondary)" }}>
														{opt.detail}
													</span>
												)}
											</button>
										);
									})}
								</div>
							)}
						</div>
					))
				)}
				<div ref={chatEndRef} />
			</div>
		</div>
	);
}
