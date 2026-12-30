import { ChoiceField } from "../../../components/ChoiceField.tsx";
import { LayoutFiles } from "./LayoutFiles.tsx";
import "./Partituras.css";
import {
	AlertTriangle,
	BookMarked,
	CheckCircle2,
	Copy,
	Globe,
	Layers,
	Pencil,
	Play,
	Plus,
	RefreshCw,
	Trash2,
	X,
} from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { AppState, CanvasNode, Partitura } from "../../../../../shared/types.ts";
import { ModalDialog } from "../../../components/ModalDialog.tsx";
import { handleRovingKeyDown, plural } from "../../../shared/ui-format.ts";
import type { PartituraScope } from "../model/partitura-model.ts";
import {
	applyBuiltinPartituraToState,
	BUILTIN_LINUX_PARTITURAS,
} from "../model/partitura-presets.ts";
import type { IPartituraUseCases } from "../usecase/IPartituraUseCases.ts";
import { PartituraUseCases } from "../usecase/PartituraUseCases.ts";
import {
	type PartituraScopeFilter,
	usePartiturasViewModel,
} from "../viewmodel/usePartiturasViewModel.ts";

export interface PartituraAppliedInfo {
	readonly partituraName: string;
	readonly addedNodes: CanvasNode[];
	readonly addedEdgesCount: number;
	readonly addedBandsCount: number;
}

export interface PartiturasModalProps {
	open: boolean;
	state: AppState;
	workspaceId: string;
	onClose: () => void;
	onStateChange: (nextState: AppState) => void;
	onApplied?: (info: PartituraAppliedInfo) => void;
	useCases?: IPartituraUseCases;
}

function detectContentOptions(partitura: Partitura): {
	includeCommands: boolean;
	includeNoteText: boolean;
} {
	const rawNodes = partitura.nodes as ReadonlyArray<Record<string, unknown>>;
	const terminals = rawNodes.filter((n) => n.kind === "terminal");
	const notes = rawNodes.filter((n) => n.kind === "note");
	return {
		includeCommands:
			terminals.length === 0
				? true
				: terminals.some((n) => typeof n.command === "string" && n.command.trim().length > 0),
		includeNoteText:
			notes.length === 0
				? true
				: notes.some((n) => typeof n.content === "string" && n.content.trim().length > 0),
	};
}

export function PartiturasModal({
	open,
	state,
	workspaceId,
	onClose,
	onStateChange,
	onApplied,
	useCases,
}: PartiturasModalProps) {
	const pendingApplyRef = useRef<{
		partituraName: string;
		prevNodeIds: Set<string>;
		prevEdgesCount: number;
		prevBandsCount: number;
	} | null>(null);

	const handleStateChange = useCallback(
		(nextState: AppState) => {
			onStateChange(nextState);
			const pending = pendingApplyRef.current;
			if (!pending) return;
			pendingApplyRef.current = null;
			const nextWs = nextState.workspaces.find((w) => w.id === workspaceId);
			if (nextWs && onApplied) {
				const addedNodes = nextWs.nodes.filter((n) => !pending.prevNodeIds.has(n.id));
				const addedEdgesCount = Math.max(0, nextWs.edges.length - pending.prevEdgesCount);
				const addedBandsCount = Math.max(
					0,
					(nextWs.bands?.length ?? 0) - pending.prevBandsCount,
				);
				onApplied({
					partituraName: pending.partituraName,
					addedNodes,
					addedEdgesCount,
					addedBandsCount,
				});
			}
		},
		[onApplied, onStateChange, workspaceId],
	);

	const vm = usePartiturasViewModel(
		{ state, workspaceId, onStateChange: handleStateChange },
		useCases,
	);
	const extendedUseCases = useMemo(
		() => (useCases instanceof PartituraUseCases ? useCases : new PartituraUseCases()),
		[useCases],
	);
	const [query, setQuery] = useState("");
	const [importScope, setImportScope] = useState<PartituraScope>("workspace");
	const [localNotice, setLocalNotice] = useState<string | null>(null);
	const [localError, setLocalError] = useState<string | null>(null);
	const matches = vm.partituras.filter((item) =>
		[item.name, item.description, ...item.nodes.map((n) => n.name)].some((value) =>
			value?.toLocaleLowerCase("pt-BR").includes(query.trim().toLocaleLowerCase("pt-BR")),
		),
	);
	const [showSaveForm, setShowSaveForm] = useState(false);
	const [editingId, setEditingId] = useState<string | null>(null);
	const [name, setName] = useState("");
	const [nameError, setNameError] = useState("");
	const [description, setDescription] = useState("");
	const [scope, setScope] = useState<PartituraScope>("global");
	const [includeCommands, setIncludeCommands] = useState(true);
	const [includeNoteText, setIncludeNoteText] = useState(true);
	const [refreshLayoutOnEdit, setRefreshLayoutOnEdit] = useState(false);
	const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
	const [confirmOverwriteId, setConfirmOverwriteId] = useState<string | null>(null);
	const [overwriteIncludeCommands, setOverwriteIncludeCommands] = useState(true);
	const [overwriteIncludeNoteText, setOverwriteIncludeNoteText] = useState(true);

	const nameInputRef = useRef<HTMLInputElement>(null);

	useEffect(() => {
		if (!open) {
			setQuery("");
			setConfirmDeleteId(null);
			setConfirmOverwriteId(null);
			setNameError("");
			setLocalNotice(null);
			setLocalError(null);
		}
	}, [open]);

	const clearAllFeedback = () => {
		vm.clearFeedback();
		setLocalNotice(null);
		setLocalError(null);
	};

	const resetForm = () => {
		setEditingId(null);
		setName("");
		setNameError("");
		setDescription("");
		setScope("global");
		setIncludeCommands(true);
		setIncludeNoteText(true);
		setRefreshLayoutOnEdit(false);
	};

	const openCreateForm = () => {
		clearAllFeedback();
		setConfirmDeleteId(null);
		setConfirmOverwriteId(null);
		resetForm();
		setShowSaveForm(true);
	};

	const openEditForm = (partitura: Partitura) => {
		clearAllFeedback();
		setConfirmDeleteId(null);
		setConfirmOverwriteId(null);
		setNameError("");
		const detected = detectContentOptions(partitura);
		setEditingId(partitura.id);
		setName(partitura.name);
		setDescription(partitura.description);
		setScope(partitura.scope);
		setIncludeCommands(detected.includeCommands);
		setIncludeNoteText(detected.includeNoteText);
		setRefreshLayoutOnEdit(false);
		setShowSaveForm(true);
	};

	const handleRequestClose = () => {
		if (confirmOverwriteId) {
			setConfirmOverwriteId(null);
			return;
		}
		if (confirmDeleteId) {
			setConfirmDeleteId(null);
			return;
		}
		if (showSaveForm) {
			resetForm();
			setShowSaveForm(false);
			return;
		}
		onClose();
	};

	const handleImportLayouts = (text: string): boolean => {
		clearAllFeedback();
		if (importScope === "workspace") {
			const ok = vm.importLayouts(text);
			if (ok) {
				setQuery("");
				setConfirmDeleteId(null);
				setConfirmOverwriteId(null);
			}
			return ok;
		}
		try {
			const next = extendedUseCases.importLayouts(state, workspaceId, text, "global");
			onStateChange(next);
			vm.setScopeFilter("global");
			setQuery("");
			setConfirmDeleteId(null);
			setConfirmOverwriteId(null);
			const added = next.partituras.length - state.partituras.length;
			setLocalNotice(
				`Importação concluída como global: ${plural(added, "partitura", "partituras")}.`,
			);
			return true;
		} catch (err) {
			setLocalError(
				err instanceof Error ? err.message : "Não foi possível importar o arquivo.",
			);
			return false;
		}
	};

	const handleDuplicate = (partituraId: string) => {
		clearAllFeedback();
		setConfirmDeleteId(null);
		setConfirmOverwriteId(null);
		try {
			const { state: next, created } = extendedUseCases.duplicatePartitura(
				state,
				workspaceId,
				partituraId,
			);
			onStateChange(next);
			setLocalNotice(`Partitura “${created.name}” duplicada.`);
		} catch (err) {
			setLocalError(
				err instanceof Error ? err.message : "Não foi possível duplicar a partitura.",
			);
		}
	};

	const handleApply = (partitura: Partitura) => {
		clearAllFeedback();
		const ws = state.workspaces.find((w) => w.id === workspaceId);
		pendingApplyRef.current = ws
			? {
					partituraName: partitura.name,
					prevNodeIds: new Set(ws.nodes.map((n) => n.id)),
					prevEdgesCount: ws.edges.length,
					prevBandsCount: ws.bands?.length ?? 0,
				}
			: null;
		const ok = vm.applyPartitura(partitura.id);
		if (!ok) {
			pendingApplyRef.current = null;
			return;
		}
		onClose();
	};

	const handleApplyBuiltin = (preset: Partitura) => {
		clearAllFeedback();
		const ws = state.workspaces.find((w) => w.id === workspaceId);
		if (!ws) return;
		pendingApplyRef.current = {
			partituraName: preset.name,
			prevNodeIds: new Set(ws.nodes.map((n) => n.id)),
			prevEdgesCount: ws.edges.length,
			prevBandsCount: ws.bands?.length ?? 0,
		};
		const next = applyBuiltinPartituraToState(state, workspaceId, preset);
		handleStateChange(next);
		onClose();
	};

	const handleSave = (e: React.FormEvent) => {
		e.preventDefault();
		const cleanName = name.trim();
		if (!cleanName) {
			setNameError("Informe um nome para a partitura.");
			nameInputRef.current?.focus();
			return;
		}
		setNameError("");

		if (editingId) {
			const ok = vm.updatePartitura(editingId, {
				name: cleanName,
				description: description.trim(),
				scope,
				refreshFromWorkspace: refreshLayoutOnEdit,
				includeCommands,
				includeNoteText,
			});
			if (ok) {
				resetForm();
				setShowSaveForm(false);
			}
			return;
		}
		setQuery("");
		const created = vm.saveFromCurrentWorkspace({
			name: cleanName,
			description: description.trim(),
			scope,
			includeCommands,
			includeNoteText,
		});
		if (created) {
			resetForm();
			setShowSaveForm(false);
		}
	};

	const filterTabs: Array<{ id: PartituraScopeFilter; label: string }> = [
		{ id: "all", label: "Todas" },
		{ id: "global", label: "Globais" },
		{ id: "workspace", label: "Deste workspace" },
	];

	return (
		<ModalDialog
			open={open}
			size="md"
			title="Partituras"
			ariaLabel="Partituras de equipes e layouts"
			closeLabel="Fechar modal de partituras"
			icon={<BookMarked size={17} />}
			onRequestClose={handleRequestClose}
			onClose={onClose}
			autoFocusSelector={showSaveForm ? "#partitura-name-input" : "#score-search"}
			headerActions={<>
				{!showSaveForm && (
					<LayoutFiles
						items={matches}
						importScope={importScope}
						onImportScopeChange={setImportScope}
						onImport={handleImportLayouts}
					/>
				)}
				<button
					type="button"
					className={showSaveForm && !editingId ? "btn btn-sm" : "btn accent btn-sm"}
					aria-expanded={showSaveForm}
					onClick={() => {
						if (showSaveForm && !editingId) {
							setShowSaveForm(false);
							resetForm();
						} else {
							openCreateForm();
						}
					}}
				>
					{showSaveForm && !editingId ? (
						<>
							<X size={14} aria-hidden="true" />
							Fechar formulário
						</>
					) : (
						<>
							<Plus size={14} aria-hidden="true" />
							Salvar canvas atual
						</>
					)}
				</button>
			</>}
		>
			<input id="score-search" type="search" className="text-input" placeholder="Buscar partituras" aria-label="Buscar partituras"
				value={query} onChange={e => setQuery(e.target.value)} />
			<div
				className="orq-tabs"
				role="tablist"
				aria-label="Filtrar partituras"
				onKeyDown={(e) =>
					handleRovingKeyDown(e, '[role="tab"]', {
						onSelect: (el) => {
							const id = el.dataset.tabId as PartituraScopeFilter | undefined;
							if (id) vm.setScopeFilter(id);
						},
					})
				}
			>
				{filterTabs.map((tab) => {
					const active = vm.scopeFilter === tab.id;
					return (
						<button
							key={tab.id}
							id={`partituras-tab-${tab.id}`}
							data-tab-id={tab.id}
							type="button"
							role="tab"
							tabIndex={active ? 0 : -1}
							aria-selected={active}
							aria-controls="partituras-tabpanel"
							className="orq-tab"
							onClick={() => vm.setScopeFilter(tab.id)}
						>
							{tab.label}
						</button>
					);
				})}
			</div>

			{(localError ?? vm.error) && (
				<div role="alert" className="orq-alert orq-alert-error">
					<AlertTriangle size={15} aria-hidden="true" />
					<span className="orq-alert-text">{localError ?? vm.error}</span>
					<button
						type="button"
						className="orq-alert-dismiss"
						aria-label="Dispensar erro"
						onClick={clearAllFeedback}
					>
						<X size={14} aria-hidden="true" />
					</button>
				</div>
			)}

			{(localNotice ?? vm.notice) && (
				<div role="status" className="orq-alert orq-alert-info">
					<CheckCircle2 size={15} aria-hidden="true" />
					<span className="orq-alert-text">{localNotice ?? vm.notice}</span>
					<button
						type="button"
						className="orq-alert-dismiss"
						aria-label="Dispensar aviso"
						onClick={clearAllFeedback}
					>
						<X size={14} aria-hidden="true" />
					</button>
				</div>
			)}

			{showSaveForm && (
				<form className="orq-form-card" noValidate onSubmit={handleSave}>
					<h3 className="orq-form-title">
						{editingId ? "Editar / Atualizar partitura" : "Salvar canvas atual como partitura"}
					</h3>

					<div className="orq-field">
						<label className="orq-field-label" htmlFor="partitura-name-input">
							Nome da partitura
						</label>
						<input
							ref={nameInputRef}
							id="partitura-name-input"
							name="partituraName"
							type="text"
							className="orq-input"
							placeholder="ex.: Squad Full-Stack, Revisão + QA"
							value={name}
							data-autofocus
							aria-invalid={nameError ? "true" : undefined}
							aria-describedby={nameError ? "partitura-name-error" : undefined}
							onChange={(e) => {
								setName(e.target.value);
								if (nameError) setNameError("");
							}}
						/>
						{nameError && (
							<span id="partitura-name-error" className="orq-field-error">
								<AlertTriangle size={12} aria-hidden="true" />
								{nameError}
							</span>
						)}
					</div>

					<div className="orq-field">
						<label className="orq-field-label" htmlFor="partitura-desc-input">
							Descrição (opcional)
						</label>
						<input
							id="partitura-desc-input"
							name="partituraDescription"
							type="text"
							className="orq-input"
							placeholder="Quando usar este arranjo de agentes e notas"
							value={description}
							onChange={(e) => setDescription(e.target.value)}
						/>
					</div>

					<div className="orq-field">
						<label className="orq-field-label" htmlFor="partitura-scope-select">
							Escopo
						</label>
						<ChoiceField
							id="partitura-scope-select"
							className="orq-select"
							value={scope}
							onChange={(e) => setScope(e.target.value as PartituraScope)}
						>
							<option value="global">Global (disponível em todos os workspaces)</option>
							<option value="workspace">Apenas neste workspace</option>
						</ChoiceField>
					</div>

					<div className="orq-checkbox-list">
						{editingId && (
							<label className="orq-checkbox-label">
								<input
									type="checkbox"
									checked={refreshLayoutOnEdit}
									onChange={(e) => setRefreshLayoutOnEdit(e.target.checked)}
								/>
								Sobrescrever layout salvo com os cards atuais do canvas
							</label>
						)}
						{(!editingId || refreshLayoutOnEdit) && (
							<>
								<label className="orq-checkbox-label">
									<input
										type="checkbox"
										checked={includeCommands}
										onChange={(e) => setIncludeCommands(e.target.checked)}
									/>
									Incluir comandos CLI dos terminais
								</label>
								<label className="orq-checkbox-label">
									<input
										type="checkbox"
										checked={includeNoteText}
										onChange={(e) => setIncludeNoteText(e.target.checked)}
									/>
									Incluir texto das notas
								</label>
							</>
						)}
					</div>

					<div className="orq-form-actions">
						<button
							type="button"
							className="btn"
							onClick={() => {
								resetForm();
								setShowSaveForm(false);
							}}
						>
							Cancelar
						</button>
						<button type="submit" className="btn accent">
							{editingId ? "Atualizar partitura" : "Salvar partitura"}
						</button>
					</div>
				</form>
			)}

			<div
				id="partituras-tabpanel"
				role="tabpanel"
				aria-labelledby={`partituras-tab-${vm.scopeFilter}`}
				className="orq-item-list"
			>
				{matches.length === 0 && query.trim() ? <div role="status" className="orq-empty">Nenhuma partitura encontrada.</div> : matches.length === 0 ? (
					<div className="orq-empty">
						Nenhuma partitura salva neste filtro. Monte seu time no canvas e clique em “Salvar
						canvas atual”.
					</div>
				) : (
					matches.map((partitura) => (
						<article key={partitura.id} className="orq-item-card">
							<LayoutPreview item={partitura} />
							<div className="orq-item-row">
								<div className="orq-item-main">
									<div className="orq-item-title-row">
										{partitura.scope === "global" ? (
											<Globe size={14} style={{ color: "#60a5fa", flexShrink: 0 }} aria-hidden="true" />
										) : (
											<Layers size={14} style={{ color: "var(--text-secondary)", flexShrink: 0 }} aria-hidden="true" />
										)}
										<strong className="orq-item-title">{partitura.name}</strong>
										<span className="orq-badge">
											{plural(partitura.nodes.length, "card", "cards")} ·{" "}
											{plural(partitura.edges.length, "cabo", "cabos")}
										</span>
									</div>
									{partitura.description && (
										<div className="orq-item-meta">{partitura.description}</div>
									)}
								</div>

								<div className="orq-item-actions">
									<button
										type="button"
										className="btn accent btn-sm"
										onClick={() => handleApply(partitura)}
									>
										<Play size={12} aria-hidden="true" />
										Aplicar
									</button>
									<button
										type="button"
										className="btn btn-sm"
										title="Atualizar partitura com o layout atual do canvas"
										onClick={() => {
											setConfirmDeleteId(null);
											if (confirmOverwriteId === partitura.id) {
												setConfirmOverwriteId(null);
												return;
											}
											const detected = detectContentOptions(partitura);
											setOverwriteIncludeCommands(detected.includeCommands);
											setOverwriteIncludeNoteText(detected.includeNoteText);
											setConfirmOverwriteId(partitura.id);
										}}
									>
										<RefreshCw size={12} aria-hidden="true" />
										Atualizar
									</button>
									<button
										type="button"
										className="icon-btn"
										title="Duplicar partitura"
										aria-label={`Duplicar partitura ${partitura.name}`}
										onClick={() => handleDuplicate(partitura.id)}
									>
										<Copy size={14} aria-hidden="true" />
									</button>
									<button
										type="button"
										className="icon-btn"
										title="Editar partitura"
										aria-label={`Editar partitura ${partitura.name}`}
										onClick={() => openEditForm(partitura)}
									>
										<Pencil size={14} aria-hidden="true" />
									</button>
									<span className="orq-action-divider" aria-hidden="true" />
									<button
										type="button"
										className="icon-btn danger"
										title="Excluir partitura"
										aria-label={`Excluir partitura ${partitura.name}`}
										onClick={() => {
											setConfirmOverwriteId(null);
											setConfirmDeleteId(
												confirmDeleteId === partitura.id ? null : partitura.id,
											);
										}}
									>
										<Trash2 size={14} aria-hidden="true" />
									</button>
								</div>
							</div>

							{confirmOverwriteId === partitura.id && (
								<div
									className="orq-confirm-bar is-warn"
									style={{ flexDirection: "column", alignItems: "stretch", gap: 8 }}
									role="region"
									aria-label={`Confirmar atualização de ${partitura.name}`}
								>
									<span>
										Sobrescrever o layout salvo de <strong>{partitura.name}</strong> com os cards atuais do canvas?
									</span>
									<div className="orq-checkbox-row-wrap">
										<label className="orq-checkbox-label">
											<input
												type="checkbox"
												checked={overwriteIncludeCommands}
												onChange={(e) => setOverwriteIncludeCommands(e.target.checked)}
											/>
											Incluir comandos CLI dos terminais
										</label>
										<label className="orq-checkbox-label">
											<input
												type="checkbox"
												checked={overwriteIncludeNoteText}
												onChange={(e) => setOverwriteIncludeNoteText(e.target.checked)}
											/>
											Incluir texto das notas
										</label>
									</div>
									<div className="orq-confirm-actions">
										<button
											type="button"
											className="btn btn-sm"
											autoFocus
											onClick={() => setConfirmOverwriteId(null)}
										>
											Cancelar
										</button>
										<button
											type="button"
											className="btn btn-sm accent"
											onClick={() => {
												clearAllFeedback();
												const ok = vm.updatePartitura(partitura.id, {
													refreshFromWorkspace: true,
													includeCommands: overwriteIncludeCommands,
													includeNoteText: overwriteIncludeNoteText,
												});
												if (ok) setConfirmOverwriteId(null);
											}}
										>
											Confirmar atualização
										</button>
									</div>
								</div>
							)}

							{confirmDeleteId === partitura.id && (
								<div
									className="orq-confirm-bar"
									role="region"
									aria-label={`Confirmar exclusão de ${partitura.name}`}
								>
									<span>
										Excluir a partitura <strong>{partitura.name}</strong>?
									</span>
									<div className="orq-confirm-actions">
										<button
											type="button"
											className="btn btn-sm"
											autoFocus
											onClick={() => setConfirmDeleteId(null)}
										>
											Cancelar
										</button>
										<button
											type="button"
											className="btn btn-sm danger"
											onClick={() => {
												vm.deletePartitura(partitura.id);
												setConfirmDeleteId(null);
											}}
										>
											Excluir
										</button>
									</div>
								</div>
							)}
						</article>
					))
				)}
			</div>

			<section className="orq-item-list" aria-label="Modelos prontos com Apps Linux" style={{ marginTop: 14 }}>
				<div className="orq-field-label" style={{ marginBottom: 4 }}>
					Modelos prontos (1 clique)
				</div>
				{BUILTIN_LINUX_PARTITURAS.map((preset) => (
					<article key={preset.id} className="orq-item-card">
						<LayoutPreview item={preset} />
						<div className="orq-item-row">
							<div className="orq-item-main">
								<div className="orq-item-title-row">
									<Globe size={14} style={{ color: "#34d399", flexShrink: 0 }} aria-hidden="true" />
									<strong className="orq-item-title">{preset.name}</strong>
									<span className="orq-badge">
										{plural(preset.nodes.length, "card", "cards")} ·{" "}
										{plural(preset.edges.length, "cabo", "cabos")}
									</span>
								</div>
								<div className="orq-item-meta">{preset.description}</div>
							</div>
							<div className="orq-item-actions">
								<button
									type="button"
									className="btn accent btn-sm"
									onClick={() => handleApplyBuiltin(preset)}
								>
									<Play size={12} aria-hidden="true" />
									Aplicar
								</button>
							</div>
						</div>
					</article>
				))}
			</section>
		</ModalDialog>
	);
}

function LayoutPreview({ item }: { item: Partitura }) {
	if (!item.nodes.length) return null;
	const left = Math.min(...item.nodes.map(n => n.x)) - 16;
	const top = Math.min(...item.nodes.map(n => n.y)) - 16;
	const width = Math.max(...item.nodes.map(n => n.x + n.width)) - left + 16;
	const height = Math.max(...item.nodes.map(n => n.y + n.height)) - top + 16;
	const nodes = new Map(item.nodes.map(n => [n.templateKey, n]));
	return <svg role="img" aria-label={`Prévia de ${item.name}`} viewBox={`${left} ${top} ${width} ${height}`}
		style={{width:"100%",height:128,background:"#1a1a1b",borderRadius:9}}>
		{item.edges.map((edge,i) => {
			const a = nodes.get(edge.fromKey), b = nodes.get(edge.toKey);
			return a && b ? <line key={i} x1={a.x+a.width/2} y1={a.y+a.height/2} x2={b.x+b.width/2} y2={b.y+b.height/2}
				stroke="#999" vectorEffect="non-scaling-stroke" strokeDasharray="4 3"/> : null;
		})}
		{item.nodes.map(n => <rect key={n.templateKey} x={n.x} y={n.y} width={n.width} height={n.height} rx={12}
			fill={n.kind === "note" ? "#fff4b9" : "#22252d"} stroke={n.accent} vectorEffect="non-scaling-stroke"><title>{n.name}</title></rect>)}
	</svg>;
}
