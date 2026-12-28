import {
	BookMarked,
	Globe,
	Layers,
	Pencil,
	Play,
	Plus,
	RefreshCw,
	Trash2,
	X,
} from "lucide-react";
import { useEffect, useState } from "react";
import type { AppState, Partitura } from "../../../../../shared/types.ts";
import type { PartituraScope } from "../model/partitura-model.ts";
import type { IPartituraUseCases } from "../usecase/IPartituraUseCases.ts";
import {
	type PartituraScopeFilter,
	usePartiturasViewModel,
} from "../viewmodel/usePartiturasViewModel.ts";

export interface PartiturasModalProps {
	open: boolean;
	state: AppState;
	workspaceId: string;
	onClose: () => void;
	onStateChange: (nextState: AppState) => void;
	useCases?: IPartituraUseCases;
}

export function PartiturasModal({
	open,
	state,
	workspaceId,
	onClose,
	onStateChange,
	useCases,
}: PartiturasModalProps) {
	const vm = usePartiturasViewModel({ state, workspaceId, onStateChange }, useCases);
	const [showSaveForm, setShowSaveForm] = useState(false);
	const [editingId, setEditingId] = useState<string | null>(null);
	const [name, setName] = useState("");
	const [description, setDescription] = useState("");
	const [scope, setScope] = useState<PartituraScope>("global");
	const [includeCommands, setIncludeCommands] = useState(true);
	const [includeNoteText, setIncludeNoteText] = useState(true);
	const [refreshLayoutOnEdit, setRefreshLayoutOnEdit] = useState(false);
	const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);

	useEffect(() => {
		if (!open) return;
		const onKey = (e: KeyboardEvent) => {
			if (e.key === "Escape") onClose();
		};
		window.addEventListener("keydown", onKey);
		return () => window.removeEventListener("keydown", onKey);
	}, [open, onClose]);

	if (!open) return null;

	const resetForm = () => {
		setEditingId(null);
		setName("");
		setDescription("");
		setScope("global");
		setIncludeCommands(true);
		setIncludeNoteText(true);
		setRefreshLayoutOnEdit(false);
	};

	const openCreateForm = () => {
		vm.clearFeedback();
		resetForm();
		setShowSaveForm(true);
	};

	const openEditForm = (partitura: Partitura) => {
		vm.clearFeedback();
		setEditingId(partitura.id);
		setName(partitura.name);
		setDescription(partitura.description);
		setScope(partitura.scope);
		setIncludeCommands(true);
		setIncludeNoteText(true);
		setRefreshLayoutOnEdit(false);
		setShowSaveForm(true);
	};

	const handleSave = (e: React.FormEvent) => {
		e.preventDefault();
		if (editingId) {
			const ok = vm.updatePartitura(editingId, {
				name,
				description,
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
		const created = vm.saveFromCurrentWorkspace({
			name,
			description,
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
		<div
			className="modal-backdrop"
			role="dialog"
			aria-modal="true"
			aria-label="Partituras de equipes e layouts"
			onClick={onClose}
		>
			<div
				className="modal-card"
				style={{
					maxWidth: 680,
					background: "#1c1c1c",
					maxHeight: "84vh",
					display: "flex",
					flexDirection: "column",
					gap: 12,
				}}
				onClick={(e) => e.stopPropagation()}
			>
				<div
					style={{
						display: "flex",
						alignItems: "center",
						justifyContent: "space-between",
						gap: 10,
					}}
				>
					<div style={{ display: "flex", alignItems: "center", gap: 8 }}>
						<BookMarked size={16} style={{ color: "#3b82f6" }} />
						<div>
							<h3 style={{ margin: 0, fontSize: 15 }}>Partituras</h3>
							<div style={{ fontSize: 11.5, color: "var(--text-muted)" }}>
								Templates reutilizáveis de agentes, roles, bandas, notas, portais e conexões
							</div>
						</div>
					</div>
					<div style={{ display: "flex", alignItems: "center", gap: 6 }}>
						<button
							type="button"
							className="btn accent"
							onClick={() => {
								if (showSaveForm && !editingId) {
									setShowSaveForm(false);
									resetForm();
								} else {
									openCreateForm();
								}
							}}
						>
							<Plus size={14} />
							Salvar canvas atual
						</button>
						<button
							type="button"
							className="icon-btn"
							aria-label="Fechar modal de partituras"
							onClick={onClose}
						>
							<X size={15} />
						</button>
					</div>
				</div>

				<div role="tablist" aria-label="Filtrar partituras" style={{ display: "flex", gap: 6 }}>
					{filterTabs.map((tab) => {
						const active = vm.scopeFilter === tab.id;
						return (
							<button
								key={tab.id}
								type="button"
								role="tab"
								aria-selected={active}
								onClick={() => vm.setScopeFilter(tab.id)}
								style={{
									height: 28,
									padding: "0 12px",
									borderRadius: 999,
									border: active
										? "1px solid #3b82f6"
										: "1px solid var(--border-subtle)",
									background: active ? "rgba(59, 130, 246, 0.16)" : "#232323",
									color: active ? "#bfdbfe" : "var(--text-secondary)",
									fontSize: 12,
								}}
							>
								{tab.label}
							</button>
						);
					})}
				</div>

				{vm.error && (
					<div
						role="alert"
						style={{
							padding: "8px 12px",
							borderRadius: 8,
							background: "rgba(248, 113, 113, 0.14)",
							border: "1px solid rgba(248, 113, 113, 0.4)",
							color: "#fca5a5",
							fontSize: 12.5,
						}}
					>
						{vm.error}
					</div>
				)}

				{vm.notice && (
					<div
						role="status"
						style={{
							padding: "8px 12px",
							borderRadius: 8,
							background: "rgba(59, 130, 246, 0.14)",
							border: "1px solid rgba(59, 130, 246, 0.4)",
							color: "#bfdbfe",
							fontSize: 12.5,
						}}
					>
						{vm.notice}
					</div>
				)}

				{showSaveForm && (
					<form
						onSubmit={handleSave}
						style={{
							padding: 12,
							borderRadius: 10,
							background: "#232323",
							border: "1px solid var(--border-subtle)",
						}}
					>
						<div style={{ fontWeight: 600, fontSize: 13, marginBottom: 10, color: "#ececec" }}>
							{editingId ? "Editar / Atualizar partitura" : "Salvar canvas atual como partitura"}
						</div>

						<div className="field">
							<label htmlFor="partitura-name-input">Nome da partitura</label>
							<input
								id="partitura-name-input"
								type="text"
								className="text-input"
								placeholder="ex.: Squad Full-Stack, Revisão + QA..."
								value={name}
								autoFocus
								onChange={(e) => setName(e.target.value)}
							/>
						</div>

						<div className="field">
							<label htmlFor="partitura-desc-input">Descrição (opcional)</label>
							<input
								id="partitura-desc-input"
								type="text"
								className="text-input"
								placeholder="Quando usar este arranjo de agentes e notas"
								value={description}
								onChange={(e) => setDescription(e.target.value)}
							/>
						</div>

						<div className="field">
							<label htmlFor="partitura-scope-select">Escopo</label>
							<select
								id="partitura-scope-select"
								className="text-input"
								value={scope}
								onChange={(e) => setScope(e.target.value as PartituraScope)}
							>
								<option value="global">Global (disponível em todos os workspaces)</option>
								<option value="workspace">Apenas neste workspace</option>
							</select>
						</div>

						<div style={{ display: "flex", flexDirection: "column", gap: 6, fontSize: 12 }}>
							{editingId && (
								<label style={{ display: "inline-flex", alignItems: "center", gap: 6 }}>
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
									<label style={{ display: "inline-flex", alignItems: "center", gap: 6 }}>
										<input
											type="checkbox"
											checked={includeCommands}
											onChange={(e) => setIncludeCommands(e.target.checked)}
										/>
										Incluir comandos CLI dos terminais
									</label>
									<label style={{ display: "inline-flex", alignItems: "center", gap: 6 }}>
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

						<div className="modal-actions" style={{ marginTop: 10 }}>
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
					style={{
						overflowY: "auto",
						display: "flex",
						flexDirection: "column",
						gap: 8,
					}}
				>
					{vm.partituras.length === 0 ? (
						<div
							style={{
								padding: 24,
								textAlign: "center",
								borderRadius: 10,
								background: "#171717",
								border: "1px dashed var(--border-strong)",
								color: "var(--text-secondary)",
							}}
						>
							Nenhuma partitura salva neste filtro. Monte seu time no canvas e clique em “Salvar
							canvas atual”.
						</div>
					) : (
						vm.partituras.map((partitura) => (
							<div
								key={partitura.id}
								style={{
									padding: 12,
									borderRadius: 10,
									background: "#171717",
									border: "1px solid var(--border-subtle)",
									display: "flex",
									flexDirection: "column",
									gap: 6,
								}}
							>
								<div
									style={{
										display: "flex",
										alignItems: "center",
										justifyContent: "space-between",
										gap: 10,
									}}
								>
									<div style={{ display: "flex", alignItems: "center", gap: 8, minWidth: 0 }}>
										{partitura.scope === "global" ? (
											<Globe size={14} style={{ color: "#3b82f6", flexShrink: 0 }} />
										) : (
											<Layers size={14} style={{ color: "#a3a3a3", flexShrink: 0 }} />
										)}
										<strong style={{ fontSize: 13.5 }}>{partitura.name}</strong>
										<span className="card-status-chip">
											{partitura.nodes.length} card(s) · {partitura.edges.length} cabo(s)
										</span>
									</div>

									<div style={{ display: "flex", alignItems: "center", gap: 4 }}>
										<button
											type="button"
											className="btn accent"
											style={{ height: 28, fontSize: 12, padding: "0 10px" }}
											onClick={() => {
												const ok = vm.applyPartitura(partitura.id);
												if (ok) onClose();
											}}
										>
											<Play size={12} />
											Aplicar
										</button>
										<button
											type="button"
											className="btn"
											style={{ height: 28, fontSize: 11.5, padding: "0 8px" }}
											title="Atualizar partitura com o layout atual do canvas"
											onClick={() =>
												vm.updatePartitura(partitura.id, {
													refreshFromWorkspace: true,
													includeCommands: true,
													includeNoteText: true,
												})
											}
										>
											<RefreshCw size={12} />
											Atualizar
										</button>
										<button
											type="button"
											className="icon-btn"
											title="Editar partitura"
											aria-label={`Editar partitura ${partitura.name}`}
											onClick={() => openEditForm(partitura)}
										>
											<Pencil size={14} />
										</button>
										<button
											type="button"
											className="icon-btn danger"
											title="Excluir partitura"
											aria-label={`Excluir partitura ${partitura.name}`}
											onClick={() =>
												setConfirmDeleteId(
													confirmDeleteId === partitura.id ? null : partitura.id,
												)
											}
										>
											<Trash2 size={14} />
										</button>
									</div>
								</div>

								{partitura.description && (
									<div style={{ fontSize: 12, color: "var(--text-secondary)" }}>
										{partitura.description}
									</div>
								)}

								{confirmDeleteId === partitura.id && (
									<div
										style={{
											display: "flex",
											alignItems: "center",
											justifyContent: "space-between",
											padding: "6px 10px",
											borderRadius: 8,
											background: "rgba(248, 113, 113, 0.1)",
											border: "1px solid rgba(248, 113, 113, 0.35)",
											fontSize: 12,
										}}
									>
										<span style={{ color: "#fecaca" }}>Excluir esta partitura?</span>
										<div style={{ display: "flex", gap: 6 }}>
											<button
												type="button"
												className="btn"
												style={{ height: 24, fontSize: 11 }}
												onClick={() => setConfirmDeleteId(null)}
											>
												Cancelar
											</button>
											<button
												type="button"
												className="btn danger"
												style={{ height: 24, fontSize: 11 }}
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
							</div>
						))
					)}
				</div>
			</div>
		</div>
	);
}
