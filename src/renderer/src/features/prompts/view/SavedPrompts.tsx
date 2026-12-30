import { MessageSquareText, Pencil, Plus, Trash2 } from "lucide-react";
import { createContext, useContext, useEffect, useMemo, useState } from "react";
import type { SavedPrompt } from "../../../../../shared/types.ts";
import { ModalDialog } from "../../../components/ModalDialog.tsx";
import { upsertPrompt } from "../model/saved-prompts.ts";

const EMPTY: readonly SavedPrompt[] = [];

/** Contexto, e não props: o campo de mensagem fica muitos níveis abaixo do estado. */
export const SavedPromptsContext = createContext<{
	prompts: readonly SavedPrompt[];
	/** Abre a janela; com texto, já começa um prompt novo com ele. */
	open: (draftText?: string) => void;
}>({ prompts: EMPTY, open: () => {} });

export const useSavedPrompts = () => useContext(SavedPromptsContext);

export interface SavedPromptsProviderProps {
	prompts: readonly SavedPrompt[] | undefined;
	onChange: (prompts: SavedPrompt[]) => void;
	children: React.ReactNode;
}

export function SavedPromptsProvider({ prompts = EMPTY, onChange, children }: SavedPromptsProviderProps) {
	const [opened, setOpened] = useState<{ text?: string } | null>(null);
	const value = useMemo(() => ({ prompts, open: (text?: string) => setOpened({ text }) }), [prompts]);
	return (
		<SavedPromptsContext.Provider value={value}>
			{children}
			{opened && (
				<SavedPromptsDialog prompts={prompts} draftText={opened.text} onChange={onChange} onClose={() => setOpened(null)} />
			)}
		</SavedPromptsContext.Provider>
	);
}

function blank(text = ""): SavedPrompt {
	return { id: `prompt-${crypto.randomUUID()}`, name: "", text };
}

function SavedPromptsDialog({
	prompts,
	draftText,
	onChange,
	onClose,
}: {
	prompts: readonly SavedPrompt[];
	draftText?: string;
	onChange: (prompts: SavedPrompt[]) => void;
	onClose: () => void;
}) {
	const [draft, setDraft] = useState<SavedPrompt | null>(() =>
		draftText || prompts.length === 0 ? blank(draftText) : null,
	);
	const [error, setError] = useState("");
	const [confirmId, setConfirmId] = useState<string | null>(null);

	useEffect(() => setError(""), [draft?.id]);

	return (
		<ModalDialog
			open
			size="md"
			title="Prompts salvos"
			subtitle="No campo de mensagem, digite $ para inserir"
			icon={<MessageSquareText size={17} />}
			onRequestClose={() => (draft && prompts.length > 0 ? setDraft(null) : onClose())}
			onClose={onClose}
			autoFocusSelector={draft ? "#saved-prompt-name" : undefined}
			headerActions={
				!draft && (
					<button type="button" className="btn accent btn-sm" onClick={() => setDraft(blank())}>
						<Plus size={14} aria-hidden="true" /> Novo prompt
					</button>
				)
			}
		>
			{draft ? (
				<form
					className="orq-form-card"
					noValidate
					onSubmit={(e) => {
						e.preventDefault();
						try {
							onChange(upsertPrompt(prompts, draft));
							setDraft(null);
						} catch (err) {
							setError(err instanceof Error ? err.message : "Não foi possível salvar.");
						}
					}}
				>
					<div className="orq-field">
						<label className="orq-field-label" htmlFor="saved-prompt-name">Nome</label>
						<input
							id="saved-prompt-name"
							className="orq-input"
							placeholder="ex.: revisar-pr"
							value={draft.name}
							onChange={(e) => setDraft({ ...draft, name: e.target.value })}
						/>
					</div>
					<div className="orq-field">
						<label className="orq-field-label" htmlFor="saved-prompt-text">Texto</label>
						<textarea
							id="saved-prompt-text"
							className="orq-input"
							rows={7}
							value={draft.text}
							onChange={(e) => setDraft({ ...draft, text: e.target.value })}
						/>
					</div>
					{error && <span role="alert" className="orq-field-error">{error}</span>}
					<div className="orq-form-actions">
						<button type="button" className="btn" onClick={() => (prompts.length > 0 ? setDraft(null) : onClose())}>
							Cancelar
						</button>
						<button type="submit" className="btn accent">Salvar prompt</button>
					</div>
				</form>
			) : (
				<div className="orq-item-list" aria-label="Lista de prompts salvos">
					{prompts.map((p) => (
						<article key={p.id} className="orq-item-card">
							<div className="orq-item-row">
								<div className="orq-item-main">
									<strong>${p.name}</strong>
									<div className="orq-item-meta">
										<span>{p.text.length > 140 ? `${p.text.slice(0, 140)}…` : p.text}</span>
									</div>
								</div>
								<div className="orq-item-actions">
									<button type="button" className="icon-btn" aria-label={`Editar ${p.name}`} onClick={() => setDraft(p)}>
										<Pencil size={15} aria-hidden="true" />
									</button>
									<button
										type="button"
										className="icon-btn danger"
										aria-label={`Excluir ${p.name}`}
										onClick={() => setConfirmId(confirmId === p.id ? null : p.id)}
									>
										<Trash2 size={15} aria-hidden="true" />
									</button>
								</div>
							</div>
							{confirmId === p.id && (
								<div className="orq-confirm-bar" role="region" aria-label={`Confirmar exclusão de ${p.name}`}>
									<span>Excluir este prompt?</span>
									<div className="orq-confirm-actions">
										<button type="button" className="btn btn-sm" autoFocus onClick={() => setConfirmId(null)}>
											Cancelar
										</button>
										<button
											type="button"
											className="btn btn-sm danger"
											onClick={() => onChange(prompts.filter((x) => x.id !== p.id))}
										>
											Excluir
										</button>
									</div>
								</div>
							)}
						</article>
					))}
					{prompts.length === 0 && <p className="orq-field-hint">Nenhum prompt salvo.</p>}
				</div>
			)}
		</ModalDialog>
	);
}
