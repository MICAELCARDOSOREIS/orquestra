import {
	Crown,
	Pencil,
	Plus,
	RotateCcw,
	SlidersHorizontal,
	Sparkles,
	Trash2,
	UserCog,
	X,
} from "lucide-react";
import { useEffect, useState } from "react";
import type {
	AgentRole,
	AppState,
	TerminalPreset,
	TerminalPresetId,
} from "../../../../../shared/types.ts";
import {
	PRESET_ACCENT_PALETTE,
	type RoleScope,
	TERMINAL_PRESET_IDS,
} from "../model/preset-model.ts";
import type { IPresetUseCases } from "../usecase/IPresetUseCases.ts";
import { usePresetsViewModel } from "../viewmodel/usePresetsViewModel.ts";

export interface PresetsModalProps {
	open: boolean;
	state: AppState;
	workspaceId: string;
	onClose: () => void;
	onStateChange: (nextState: AppState) => void;
	useCases?: IPresetUseCases;
}

export function PresetsModal({
	open,
	state,
	workspaceId,
	onClose,
	onStateChange,
	useCases,
}: PresetsModalProps) {
	const vm = usePresetsViewModel({ state, workspaceId, onStateChange }, useCases);

	// Form de preset
	const [editingPreset, setEditingPreset] = useState(false);
	const [presetId, setPresetId] = useState<TerminalPresetId>("custom");
	const [presetLabel, setPresetLabel] = useState("");
	const [presetCommand, setPresetCommand] = useState("");
	const [presetAccent, setPresetAccent] = useState("#3b82f6");
	const [presetDescription, setPresetDescription] = useState("");
	const [presetMaestro, setPresetMaestro] = useState(false);

	// Form de role
	const [showRoleForm, setShowRoleForm] = useState(false);
	const [editingRoleId, setEditingRoleId] = useState<string | null>(null);
	const [roleName, setRoleName] = useState("");
	const [rolePrompt, setRolePrompt] = useState("");
	const [roleScope, setRoleScope] = useState<RoleScope>("global");

	useEffect(() => {
		if (!open) return;
		const onKey = (e: KeyboardEvent) => {
			if (e.key === "Escape") onClose();
		};
		window.addEventListener("keydown", onKey);
		return () => window.removeEventListener("keydown", onKey);
	}, [open, onClose]);

	if (!open) return null;

	const openPresetEditor = (preset?: TerminalPreset) => {
		vm.clearFeedback();
		if (preset) {
			setPresetId(preset.id);
			setPresetLabel(preset.label);
			setPresetCommand(preset.command);
			setPresetAccent(preset.accent);
			setPresetDescription(preset.description);
			setPresetMaestro(Boolean(preset.maestro));
		} else {
			setPresetId("custom");
			setPresetLabel("");
			setPresetCommand("");
			setPresetAccent("#3b82f6");
			setPresetDescription("");
			setPresetMaestro(false);
		}
		setEditingPreset(true);
	};

	const openRoleEditor = (role?: AgentRole) => {
		vm.clearFeedback();
		if (role) {
			setEditingRoleId(role.id);
			setRoleName(role.name);
			setRolePrompt(role.prompt);
			setRoleScope(role.scope);
		} else {
			setEditingRoleId(null);
			setRoleName("");
			setRolePrompt("");
			setRoleScope("global");
		}
		setShowRoleForm(true);
	};

	const handlePresetSubmit = (e: React.FormEvent) => {
		e.preventDefault();
		const saved = vm.savePreset({
			id: presetId,
			label: presetLabel,
			command: presetCommand,
			accent: presetAccent,
			description: presetDescription,
			maestro: presetMaestro,
		});
		if (saved) setEditingPreset(false);
	};

	const handleRoleSubmit = (e: React.FormEvent) => {
		e.preventDefault();
		if (editingRoleId) {
			const ok = vm.updateRole(editingRoleId, {
				name: roleName,
				prompt: rolePrompt,
				scope: roleScope,
			});
			if (ok) {
				setShowRoleForm(false);
				setEditingRoleId(null);
			}
			return;
		}
		const created = vm.createRole({
			name: roleName,
			prompt: rolePrompt,
			scope: roleScope,
		});
		if (created) setShowRoleForm(false);
	};

	return (
		<div
			className="modal-backdrop"
			role="dialog"
			aria-modal="true"
			aria-label="Presets de agentes e roles"
			onClick={onClose}
		>
			<div
				className="modal-card"
				style={{
					maxWidth: 700,
					background: "#1c1c1c",
					maxHeight: "86vh",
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
						<SlidersHorizontal size={16} style={{ color: "#3b82f6" }} />
						<div>
							<h3 style={{ margin: 0, fontSize: 15 }}>Presets &amp; Roles de Agentes</h3>
							<div style={{ fontSize: 11.5, color: "var(--text-muted)" }}>
								Personalize os comandos rápidos da dock e os papéis (system prompts) dos agentes
							</div>
						</div>
					</div>
					<button
						type="button"
						className="icon-btn"
						aria-label="Fechar modal de presets e roles"
						onClick={onClose}
					>
						<X size={15} />
					</button>
				</div>

				<div
					style={{
						display: "flex",
						alignItems: "center",
						justifyContent: "space-between",
						gap: 8,
					}}
				>
					<div role="tablist" aria-label="Abas de configuração" style={{ display: "flex", gap: 6 }}>
						<button
							type="button"
							role="tab"
							aria-selected={vm.activeTab === "presets"}
							onClick={() => {
								vm.clearFeedback();
								vm.setActiveTab("presets");
							}}
							style={{
								display: "inline-flex",
								alignItems: "center",
								gap: 6,
								height: 30,
								padding: "0 12px",
								borderRadius: 999,
								border:
									vm.activeTab === "presets"
										? "1px solid #3b82f6"
										: "1px solid var(--border-subtle)",
								background:
									vm.activeTab === "presets" ? "rgba(59, 130, 246, 0.16)" : "#232323",
								color: vm.activeTab === "presets" ? "#bfdbfe" : "var(--text-secondary)",
								fontSize: 12,
							}}
						>
							<Sparkles size={13} />
							Presets ({vm.presets.length})
						</button>
						<button
							type="button"
							role="tab"
							aria-selected={vm.activeTab === "roles"}
							onClick={() => {
								vm.clearFeedback();
								vm.setActiveTab("roles");
							}}
							style={{
								display: "inline-flex",
								alignItems: "center",
								gap: 6,
								height: 30,
								padding: "0 12px",
								borderRadius: 999,
								border:
									vm.activeTab === "roles"
										? "1px solid #3b82f6"
										: "1px solid var(--border-subtle)",
								background:
									vm.activeTab === "roles" ? "rgba(59, 130, 246, 0.16)" : "#232323",
								color: vm.activeTab === "roles" ? "#bfdbfe" : "var(--text-secondary)",
								fontSize: 12,
							}}
						>
							<UserCog size={13} />
							Roles ({vm.roles.length})
						</button>
					</div>

					<div style={{ display: "flex", gap: 6 }}>
						{vm.activeTab === "presets" ? (
							<>
								<button
									type="button"
									className="btn"
									onClick={vm.resetDefaultPresets}
									title="Restaurar presets originais"
								>
									<RotateCcw size={13} />
									Restaurar padrões
								</button>
								<button
									type="button"
									className="btn accent"
									onClick={() => openPresetEditor()}
								>
									<Plus size={14} />
									Editar / Novo
								</button>
							</>
						) : (
							<button
								type="button"
								className="btn accent"
								onClick={() => openRoleEditor()}
							>
								<Plus size={14} />
								Nova role
							</button>
						)}
					</div>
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

				{vm.activeTab === "presets" && editingPreset && (
					<form
						onSubmit={handlePresetSubmit}
						style={{
							padding: 12,
							borderRadius: 10,
							background: "#232323",
							border: "1px solid var(--border-subtle)",
						}}
					>
						<div style={{ display: "grid", gridTemplateColumns: "150px 1fr", gap: 10 }}>
							<div className="field">
								<label htmlFor="preset-id-select">Slot / ID</label>
								<select
									id="preset-id-select"
									className="text-input"
									value={presetId}
									onChange={(e) => setPresetId(e.target.value as TerminalPresetId)}
								>
									{TERMINAL_PRESET_IDS.map((id) => (
										<option key={id} value={id}>
											{id}
										</option>
									))}
								</select>
							</div>
							<div className="field">
								<label htmlFor="preset-label-input">Rótulo</label>
								<input
									id="preset-label-input"
									type="text"
									className="text-input"
									placeholder="ex.: Antigravity, Claude Code..."
									value={presetLabel}
									autoFocus
									onChange={(e) => setPresetLabel(e.target.value)}
								/>
							</div>
						</div>

						<div className="field">
							<label htmlFor="preset-cmd-input">Comando CLI</label>
							<input
								id="preset-cmd-input"
								type="text"
								className="text-input"
								style={{ fontFamily: "var(--font-mono)" }}
								placeholder="ex.: agy, claude, codex (vazio = shell padrão)"
								value={presetCommand}
								onChange={(e) => setPresetCommand(e.target.value)}
							/>
						</div>

						<div className="field">
							<label htmlFor="preset-desc-input">Descrição</label>
							<input
								id="preset-desc-input"
								type="text"
								className="text-input"
								value={presetDescription}
								onChange={(e) => setPresetDescription(e.target.value)}
							/>
						</div>

						<div className="field">
							<label>Cor de destaque</label>
							<div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
								{PRESET_ACCENT_PALETTE.map((hex) => (
									<button
										key={hex}
										type="button"
										aria-label={`Selecionar cor ${hex}`}
										onClick={() => setPresetAccent(hex)}
										style={{
											width: 22,
											height: 22,
											borderRadius: "50%",
											background: hex,
											border:
												presetAccent.toLowerCase() === hex
													? "2px solid #ffffff"
													: "2px solid transparent",
										}}
									/>
								))}
								<input
									type="text"
									aria-label="Cor hexadecimal do preset"
									className="text-input"
									style={{ width: 96, flex: "none", fontFamily: "var(--font-mono)" }}
									value={presetAccent}
									onChange={(e) => setPresetAccent(e.target.value)}
								/>
							</div>
						</div>

						<label
							style={{
								display: "inline-flex",
								alignItems: "center",
								gap: 6,
								fontSize: 12,
								color: "var(--text-secondary)",
							}}
						>
							<input
								type="checkbox"
								checked={presetMaestro}
								onChange={(e) => setPresetMaestro(e.target.checked)}
							/>
							Marcar como perfil Maestro (orquestrador)
						</label>

						<div className="modal-actions" style={{ marginTop: 10 }}>
							<button type="button" className="btn" onClick={() => setEditingPreset(false)}>
								Cancelar
							</button>
							<button type="submit" className="btn accent">
								Salvar preset
							</button>
						</div>
					</form>
				)}

				{vm.activeTab === "roles" && showRoleForm && (
					<form
						onSubmit={handleRoleSubmit}
						style={{
							padding: 12,
							borderRadius: 10,
							background: "#232323",
							border: "1px solid var(--border-subtle)",
						}}
					>
						<div style={{ display: "grid", gridTemplateColumns: "1fr 160px", gap: 10 }}>
							<div className="field">
								<label htmlFor="role-name-input">Nome da role</label>
								<input
									id="role-name-input"
									type="text"
									className="text-input"
									placeholder="ex.: Especialista React/UX, Revisor QA..."
									value={roleName}
									autoFocus
									onChange={(e) => setRoleName(e.target.value)}
								/>
							</div>
							<div className="field">
								<label htmlFor="role-scope-select">Escopo</label>
								<select
									id="role-scope-select"
									className="text-input"
									value={roleScope}
									onChange={(e) => setRoleScope(e.target.value as RoleScope)}
								>
									<option value="global">Global</option>
									<option value="workspace">Workspace atual</option>
								</select>
							</div>
						</div>

						<div className="field">
							<label htmlFor="role-prompt-input">Prompt de instruções</label>
							<textarea
								id="role-prompt-input"
								rows={4}
								value={rolePrompt}
								onChange={(e) => setRolePrompt(e.target.value)}
								placeholder="Defina responsabilidades, regras arquiteturais e critérios de entrega..."
								style={{
									width: "100%",
									padding: 10,
									borderRadius: 8,
									border: "1px solid var(--border-strong)",
									background: "#121212",
									color: "#ececec",
									fontFamily: "var(--font-mono)",
									fontSize: 12,
									resize: "vertical",
								}}
							/>
						</div>

						<div className="modal-actions" style={{ marginTop: 10 }}>
							<button
								type="button"
								className="btn"
								onClick={() => {
									setShowRoleForm(false);
									setEditingRoleId(null);
								}}
							>
								Cancelar
							</button>
							<button type="submit" className="btn accent">
								{editingRoleId ? "Atualizar role" : "Criar role"}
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
					{vm.activeTab === "presets" ? (
						vm.presets.map((preset) => (
							<div
								key={preset.id}
								style={{
									padding: 12,
									borderRadius: 10,
									background: "#171717",
									border: "1px solid var(--border-subtle)",
									display: "flex",
									alignItems: "center",
									justifyContent: "space-between",
									gap: 10,
								}}
							>
								<div style={{ display: "flex", alignItems: "center", gap: 10, minWidth: 0 }}>
									<span
										style={{
											width: 12,
											height: 12,
											borderRadius: "50%",
											background: preset.accent,
											flexShrink: 0,
										}}
									/>
									<div style={{ minWidth: 0 }}>
										<div style={{ display: "flex", alignItems: "center", gap: 6 }}>
											<strong style={{ fontSize: 13.5 }}>{preset.label}</strong>
											<span className="card-status-chip" style={{ fontFamily: "var(--font-mono)" }}>
												{preset.command || "(shell)"}
											</span>
											{preset.maestro && (
												<span
													className="card-status-chip"
													style={{
														background: "rgba(59, 130, 246, 0.16)",
														color: "#93c5fd",
													}}
												>
													<Crown size={10} style={{ marginRight: 3 }} />
													Maestro
												</span>
											)}
										</div>
										{preset.description && (
											<div style={{ fontSize: 11.5, color: "var(--text-muted)", marginTop: 2 }}>
												{preset.description}
											</div>
										)}
									</div>
								</div>

								<div style={{ display: "flex", alignItems: "center", gap: 4 }}>
									<button
										type="button"
										className="icon-btn"
										title="Editar preset"
										aria-label={`Editar preset ${preset.label}`}
										onClick={() => openPresetEditor(preset)}
									>
										<Pencil size={14} />
									</button>
									{preset.id !== "shell" && (
										<button
											type="button"
											className="icon-btn danger"
											title="Remover preset"
											aria-label={`Remover preset ${preset.label}`}
											onClick={() => vm.deletePreset(preset.id)}
										>
											<Trash2 size={14} />
										</button>
									)}
								</div>
							</div>
						))
					) : vm.roles.length === 0 ? (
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
							Nenhuma role configurada ainda. Crie papéis reutilizáveis para orientar seus agentes
							no canvas.
						</div>
					) : (
						vm.roles.map((role) => (
							<div
								key={role.id}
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
									<div style={{ display: "flex", alignItems: "center", gap: 8 }}>
										<strong style={{ fontSize: 13.5 }}>{role.name}</strong>
										<span className="card-status-chip">
											{role.scope === "global" ? "Global" : "Workspace"}
										</span>
									</div>
									<div style={{ display: "flex", alignItems: "center", gap: 4 }}>
										<button
											type="button"
											className="icon-btn"
											title="Editar role"
											aria-label={`Editar role ${role.name}`}
											onClick={() => openRoleEditor(role)}
										>
											<Pencil size={14} />
										</button>
										<button
											type="button"
											className="icon-btn danger"
											title="Excluir role"
											aria-label={`Excluir role ${role.name}`}
											onClick={() => vm.deleteRole(role.id)}
										>
											<Trash2 size={14} />
										</button>
									</div>
								</div>
								<pre
									style={{
										margin: 0,
										padding: 8,
										borderRadius: 6,
										background: "#232323",
										color: "#d4d4d4",
										fontFamily: "var(--font-mono)",
										fontSize: 11.5,
										whiteSpace: "pre-wrap",
										maxHeight: 96,
										overflowY: "auto",
									}}
								>
									{role.prompt}
								</pre>
							</div>
						))
					)}
				</div>
			</div>
		</div>
	);
}
