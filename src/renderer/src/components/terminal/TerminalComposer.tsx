import { ArrowUp, BookmarkPlus, FileText, Folder, MessageSquareText, Paperclip } from "lucide-react";
import { type Dispatch, type SetStateAction, useEffect, useId, useRef, useState } from "react";
import type { NoteNode, TerminalNode, Workspace } from "../../../../shared/types.ts";
import { useSavedPrompts } from "../../features/prompts/view/SavedPrompts.tsx";
import { handleRovingKeyDown } from "../../shared/ui-format.ts";
import {
	applyMentionInsert,
	buildMentionCandidates,
	filterMentionCandidates,
	hasActiveMentionQuery,
} from "./mentions.ts";
import {
	getAttachmentFileName,
	positionAttachPopover,
	positionMentionsPopover,
} from "./terminal-helpers.ts";

export interface TerminalComposerProps {
	nodeName: string;
	nodeX: number;
	nodeY: number;
	nodeWidth: number;
	nodeHeight: number;
	zoom: number;
	selected: boolean;
	showComposer: boolean;
	chatMode: boolean | undefined;
	notes: readonly NoteNode[];
	peerAgents: readonly TerminalNode[];
	workspaces: readonly Workspace[];
	prompt: string;
	onPromptChange: Dispatch<SetStateAction<string>>;
	attachedFiles: string[];
	onRemoveAttachedFile: (file: string) => void;
	onSubmitPrompt: () => void;
	onAttach: (pickFolder: boolean) => Promise<void>;
	onReleaseFocus: () => void;
	attachMenuOpen: boolean;
	onAttachMenuOpenChange: Dispatch<SetStateAction<boolean>>;
}

/** Campo de entrada flutuante do terminal com menções `@`, anexos e envio ao PTY/Chat. */
export function TerminalComposer({
	nodeName,
	nodeX,
	nodeY,
	nodeWidth,
	nodeHeight,
	zoom,
	selected,
	showComposer,
	chatMode,
	notes,
	peerAgents,
	workspaces,
	prompt,
	onPromptChange,
	attachedFiles,
	onRemoveAttachedFile,
	onSubmitPrompt,
	onAttach,
	onReleaseFocus,
	attachMenuOpen,
	onAttachMenuOpenChange,
}: TerminalComposerProps) {
	const attachAnchorRef = useRef<HTMLDivElement | null>(null);
	const attachButtonRef = useRef<HTMLButtonElement | null>(null);
	const attachMenuRef = useRef<HTMLDivElement | null>(null);
	const composerWrapRef = useRef<HTMLDivElement | null>(null);
	const mentionsPopoverRef = useRef<HTMLDivElement | null>(null);
	const composerRef = useRef<HTMLTextAreaElement | null>(null);
	const mentionsListId = useId();

	const [showMentions, setShowMentions] = useState(false);
	const [mentionIdx, setMentionIdx] = useState(0);

	const savedPrompts = useSavedPrompts();
	const mentionCandidates = buildMentionCandidates(notes, peerAgents, workspaces, savedPrompts.prompts);
	const filteredMentions = filterMentionCandidates(mentionCandidates, prompt);
	const mentionsVisible = showMentions && filteredMentions.length > 0;

	// Auto-resize do textarea do composer (Shift+Enter até 140px)
	useEffect(() => {
		const el = composerRef.current;
		if (!el) return;
		el.style.height = "auto";
		el.style.height = `${Math.min(140, Math.max(24, el.scrollHeight))}px`;
	}, [prompt, selected, showComposer, chatMode]);

	useEffect(() => {
		if (!attachMenuOpen && !showMentions) return;

		const handleOutsidePointerDown = (e: PointerEvent) => {
			const target = e.target as Node | null;
			if (
				attachMenuOpen &&
				target &&
				attachAnchorRef.current &&
				!attachAnchorRef.current.contains(target) &&
				!attachMenuRef.current?.contains(target)
			) {
				onAttachMenuOpenChange(false);
			}
			if (
				showMentions &&
				target &&
				composerWrapRef.current &&
				!composerWrapRef.current.contains(target) &&
				!mentionsPopoverRef.current?.contains(target)
			) {
				setShowMentions(false);
			}
		};

		document.addEventListener("pointerdown", handleOutsidePointerDown, true);
		return () => {
			document.removeEventListener("pointerdown", handleOutsidePointerDown, true);
		};
	}, [attachMenuOpen, showMentions, onAttachMenuOpenChange]);

	useEffect(() => {
		if (!attachMenuOpen) return;
		const menu = attachMenuRef.current;
		const trigger = attachButtonRef.current;
		if (!menu || !trigger) return;
		menu.showPopover();
		const position = () => positionAttachPopover(trigger, menu);
		position();
		window.addEventListener("resize", position);
		const frame = window.requestAnimationFrame(() => {
			menu.querySelector<HTMLButtonElement>('[role="menuitem"]:not(:disabled)')?.focus();
		});
		return () => {
			window.cancelAnimationFrame(frame);
			window.removeEventListener("resize", position);
			if (menu.matches(":popover-open")) menu.hidePopover();
		};
	}, [attachMenuOpen, zoom, nodeX, nodeY, nodeWidth, nodeHeight]);

	useEffect(() => {
		if (!mentionsVisible) return;
		const pop = mentionsPopoverRef.current;
		const wrap = composerWrapRef.current;
		if (!pop || !wrap) return;
		pop.showPopover();
		const position = () => positionMentionsPopover(wrap, pop);
		position();
		window.addEventListener("resize", position);
		return () => {
			window.removeEventListener("resize", position);
			if (pop.matches(":popover-open")) pop.hidePopover();
		};
	}, [mentionsVisible, filteredMentions.length, prompt, zoom, nodeX, nodeY, nodeWidth, nodeHeight]);

	const focusComposerEnd = () => {
		window.requestAnimationFrame(() => {
			const el = composerRef.current;
			if (!el) return;
			el.focus();
			const end = el.value.length;
			el.setSelectionRange(end, end);
		});
	};

	const visibleMentions = filteredMentions.slice(0, 12);

	return (
		<div
			ref={composerWrapRef}
			className="floating-composer-wrap"
			onPointerDown={(e) => e.stopPropagation()}
			onClick={(e) => e.stopPropagation()}
		>
			{mentionsVisible && (
				<div
					id={mentionsListId}
					ref={mentionsPopoverRef}
					popover="manual"
					className="mentions-popover composer-popover-top"
					role="listbox"
					aria-label="Mencionar contexto ou inserir prompt"
					onPointerDown={(e) => e.stopPropagation()}
				>
					{visibleMentions.map((item, idx) => {
						const active = idx === Math.min(mentionIdx, visibleMentions.length - 1);
						return (
							<button
								key={`${item.kind}:${item.label}`}
								id={`${mentionsListId}-opt-${idx}`}
								type="button"
								role="option"
								tabIndex={-1}
								aria-selected={active}
								className={`mention-item ${active ? "active" : ""}`}
								onMouseEnter={() => setMentionIdx(idx)}
								onMouseDown={(e) => e.preventDefault()}
								onClick={() => {
									onPromptChange((prev) => applyMentionInsert(prev, item.insert));
									setShowMentions(false);
									setMentionIdx(0);
									focusComposerEnd();
								}}
							>
								<span>{item.label}</span>
							</button>
						);
					})}
				</div>
			)}

			{attachedFiles.length > 0 && (
				<div className="composer-attachments">
					{attachedFiles.map((f) => {
						const fileName = getAttachmentFileName(f);
						return (
							<span key={f} className="chat-attachment-chip">
								<FileText size={10} />
								{fileName}
								<button
									type="button"
									aria-label={`Remover anexo ${fileName}`}
									style={{
										border: "none",
										background: "transparent",
										color: "inherit",
										cursor: "pointer",
										padding: "0 2px",
										minWidth: 20,
										minHeight: 20,
									}}
									onClick={() => onRemoveAttachedFile(f)}
								>
									×
								</button>
							</span>
						);
					})}
				</div>
			)}

			<form
				className="floating-composer multiline"
				onSubmit={(e) => {
					e.preventDefault();
					onAttachMenuOpenChange(false);
					setShowMentions(false);
					onSubmitPrompt();
				}}
			>
				<div className="hud-menu-anchor" ref={attachAnchorRef}>
					<button
						ref={attachButtonRef}
						type="button"
						className={`composer-attach-btn ${attachMenuOpen ? "active" : ""}`}
						title="Anexar arquivo, pasta ou menção"
						aria-label="Abrir submenu de anexos"
						aria-haspopup="menu"
						aria-expanded={attachMenuOpen}
						onClick={() => onAttachMenuOpenChange((v) => !v)}
					>
						<Paperclip size={15} aria-hidden="true" />
					</button>
					{attachMenuOpen && (
						<div
							ref={attachMenuRef}
							popover="manual"
							className="hud-submenu composer-attach-menu"
							role="menu"
							aria-label="Menu de anexos e contexto"
							onPointerDown={(e) => e.stopPropagation()}
							onKeyDown={(e) => {
								if (e.key === "Escape") {
									e.preventDefault();
									e.stopPropagation();
									onAttachMenuOpenChange(false);
									window.requestAnimationFrame(() => attachButtonRef.current?.focus());
									return;
								}
								handleRovingKeyDown(e, '[role="menuitem"]:not(:disabled)', {
									orientation: "vertical",
								});
							}}
						>
							<div className="hud-submenu-header">Anexar</div>
							<button
								type="button"
								role="menuitem"
								className="hud-submenu-item"
								onClick={() => {
									onAttachMenuOpenChange(false);
									void onAttach(false);
								}}
							>
								<FileText size={13} aria-hidden="true" />
								<span>Anexar arquivos</span>
							</button>
							<button
								type="button"
								role="menuitem"
								className="hud-submenu-item"
								onClick={() => {
									onAttachMenuOpenChange(false);
									void onAttach(true);
								}}
							>
								<Folder size={13} aria-hidden="true" />
								<span>Inserir caminho de pasta</span>
							</button>
							<div className="hud-submenu-divider" role="separator" />
							<div className="hud-submenu-header">Prompts</div>
							{prompt.trim() && (
								<button
									type="button"
									role="menuitem"
									className="hud-submenu-item"
									onClick={() => {
										onAttachMenuOpenChange(false);
										savedPrompts.open(prompt);
									}}
								>
									<BookmarkPlus size={13} aria-hidden="true" />
									<span>Salvar mensagem como prompt</span>
								</button>
							)}
							<button
								type="button"
								role="menuitem"
								className="hud-submenu-item"
								onClick={() => {
									onAttachMenuOpenChange(false);
									savedPrompts.open();
								}}
							>
								<MessageSquareText size={13} aria-hidden="true" />
								<span>Prompts salvos ({savedPrompts.prompts.length})</span>
							</button>
							<div className="hud-submenu-divider" role="separator" />
							<div className="hud-submenu-header">Mencionar</div>
							{notes.length > 0 && (
								<button
									type="button"
									role="menuitem"
									className="hud-submenu-item"
									onClick={() => {
										onAttachMenuOpenChange(false);
										onPromptChange((prev) => `${prev}@`);
										setShowMentions(true);
										setMentionIdx(0);
										focusComposerEnd();
									}}
								>
									<span>@Nota ({notes.length})</span>
								</button>
							)}
							{peerAgents.length > 0 && (
								<button
									type="button"
									role="menuitem"
									className="hud-submenu-item"
									onClick={() => {
										onAttachMenuOpenChange(false);
										onPromptChange((prev) => `${prev}@`);
										setShowMentions(true);
										setMentionIdx(0);
										focusComposerEnd();
									}}
								>
									<span>@Agente ({peerAgents.length})</span>
								</button>
							)}
							<button
								type="button"
								role="menuitem"
								className="hud-submenu-item"
								onClick={() => {
									onAttachMenuOpenChange(false);
									onPromptChange((prev) => `${prev}@Workspace:`);
									setShowMentions(true);
									setMentionIdx(0);
									focusComposerEnd();
								}}
							>
								<span>@Workspace</span>
							</button>
							<button
								type="button"
								role="menuitem"
								className="hud-submenu-item"
								onClick={() => {
									onAttachMenuOpenChange(false);
									onPromptChange((prev) =>
										prev
											? `${prev} crie um novo andar isolado com orquestra andar create`
											: "crie um novo andar isolado com orquestra andar create ",
									);
									focusComposerEnd();
								}}
							>
								<span>@NovoFloor</span>
							</button>
						</div>
					)}
				</div>
				<textarea
					ref={composerRef}
					rows={1}
					role="combobox"
					aria-autocomplete="list"
					aria-expanded={mentionsVisible}
					aria-controls={mentionsVisible ? mentionsListId : undefined}
					aria-activedescendant={
						mentionsVisible
							? `${mentionsListId}-opt-${Math.min(mentionIdx, visibleMentions.length - 1)}`
							: undefined
					}
					className="composer-textarea"
					aria-label={`Enviar mensagem para ${nodeName}`}
					placeholder={`Mensagem para ${nodeName} · @ menciona, $ insere prompt`}
					title="Shift + Enter para nova linha · Ctrl+Shift+P para ocultar"
					value={prompt}
					onChange={(e) => {
						const val = e.target.value;
						onPromptChange(val);
						const open = hasActiveMentionQuery(val);
						setShowMentions(open);
						if (open) setMentionIdx(0);
					}}
					onKeyDown={(e) => {
						if (showMentions && visibleMentions.length > 0) {
							if (e.key === "ArrowDown" || e.key === "ArrowRight") {
								e.preventDefault();
								setMentionIdx((i) => (i + 1) % visibleMentions.length);
								return;
							}
							if (e.key === "ArrowUp" || e.key === "ArrowLeft") {
								e.preventDefault();
								setMentionIdx((i) => (i - 1 + visibleMentions.length) % visibleMentions.length);
								return;
							}
							if ((e.key === "Enter" && !e.shiftKey) || e.key === "Tab") {
								const chosen = visibleMentions[Math.min(mentionIdx, visibleMentions.length - 1)];
								if (chosen) {
									e.preventDefault();
									onPromptChange((prev) => applyMentionInsert(prev, chosen.insert));
									setShowMentions(false);
									setMentionIdx(0);
									return;
								}
							}
							if (e.key === "Escape") {
								e.preventDefault();
								e.stopPropagation();
								setShowMentions(false);
								setMentionIdx(0);
								return;
							}
						}
						if (e.key === "Enter" && !e.shiftKey) {
							e.preventDefault();
							onAttachMenuOpenChange(false);
							setShowMentions(false);
							onSubmitPrompt();
						} else if (e.key === "Escape") {
							e.stopPropagation();
							setShowMentions(false);
							onAttachMenuOpenChange(false);
							onReleaseFocus();
						}
					}}
				/>
				<button
					type="submit"
					className="composer-send-btn"
					disabled={!prompt.trim() && attachedFiles.length === 0}
					title="Enviar para o terminal"
					aria-label="Enviar mensagem"
				>
					<ArrowUp size={15} />
				</button>
			</form>
		</div>
	);
}
