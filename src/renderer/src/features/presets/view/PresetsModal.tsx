import { ChoiceField } from "../../../components/ChoiceField.tsx";
import {
	Activity,
	AlertTriangle,
	ArrowDown,
	ArrowUp,
	Check,
	CheckCircle2,
	Copy,
	Crown,
	GripVertical,
	MessageSquare,
	Pencil,
	Plus,
	RefreshCw,
	RotateCcw,
	SlidersHorizontal,
	Sparkles,
	Trash2,
	User,
	UserCog,
	Wrench,
	X,
	Zap,
} from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type {
	ActivePtyInfo,
	AgentRole,
	AppState,
	TerminalPreset,
	TerminalPresetId,
} from "../../../../../shared/types.ts";
import {
	copyTextToClipboard,
	discoverAgentSkills,
	type DiscoveredSkill,
} from "../../../components/Agents.tsx";
import { ModalDialog } from "../../../components/ModalDialog.tsx";
import { handleRovingKeyDown, plural } from "../../../shared/ui-format.ts";
import { PRESET_ACCENT_PALETTE, type RoleScope } from "../model/preset-model.ts";
import type { IPresetUseCases } from "../usecase/IPresetUseCases.ts";
import { type PresetsModalTab, usePresetsViewModel } from "../viewmodel/usePresetsViewModel.ts";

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

	const [showPresetForm, setShowPresetForm] = useState(false);
	const [editingPresetId, setEditingPresetId] = useState<TerminalPresetId | null>(null);
	const [presetLabel, setPresetLabel] = useState("");
	const [presetLabelError, setPresetLabelError] = useState("");
	const [presetCommand, setPresetCommand] = useState("");
	const [presetAccent, setPresetAccent] = useState("#3b82f6");
	const [presetDescription, setPresetDescription] = useState("");
	const [presetAccount, setPresetAccount] = useState("");
	const [presetMaestro, setPresetMaestro] = useState(false);
	const [presetChat, setPresetChat] = useState(false);
	const [presetQuickStart, setPresetQuickStart] = useState(true);

	const [showRoleForm, setShowRoleForm] = useState(false);
	const [editingRoleId, setEditingRoleId] = useState<string | null>(null);
	const [roleName, setRoleName] = useState("");
	const [roleNameError, setRoleNameError] = useState("");
	const [rolePrompt, setRolePrompt] = useState("");
	const [rolePromptError, setRolePromptError] = useState("");
	const [roleScope, setRoleScope] = useState<RoleScope>("global");

	const [confirmDeletePresetId, setConfirmDeletePresetId] = useState<TerminalPresetId | null>(
		null,
	);
	const [confirmDeleteRoleId, setConfirmDeleteRoleId] = useState<string | null>(null);
	const [confirmResetPresets, setConfirmResetPresets] = useState(false);
	const [confirmDiscard, setConfirmDiscard] = useState<"preset" | "role" | null>(null);

	const [draggingPresetId, setDraggingPresetId] = useState<TerminalPresetId | null>(null);
	const [dragOverPresetId, setDragOverPresetId] = useState<TerminalPresetId | null>(null);
	const [copiedRoleId, setCopiedRoleId] = useState<string | null>(null);
	const [skills, setSkills] = useState<readonly DiscoveredSkill[]>([]);
	const [skillsLoading, setSkillsLoading] = useState(false);
	const [skillPreview, setSkillPreview] = useState<{
		path: string;
		content: string;
		truncated: boolean;
	} | null>(null);
	const [activePtys, setActivePtys] = useState<Readonly<Record<string, ActivePtyInfo>>>({});

	const presetLabelRef = useRef<HTMLInputElement>(null);
	const roleNameRef = useRef<HTMLInputElement>(null);
	const rolePromptRef = useRef<HTMLTextAreaElement>(null);
	const initialPresetSnapshotRef = useRef<string>("");
	const initialRoleSnapshotRef = useRef<string>("");

	const isPresetFormDirty =
		showPresetForm &&
		JSON.stringify({
			label: presetLabel,
			command: presetCommand,
			accent: presetAccent,
			description: presetDescription,
			account: presetAccount,
			maestro: presetMaestro,
			chat: presetChat,
			quickStart: presetQuickStart,
		}) !== initialPresetSnapshotRef.current;

	const isRoleFormDirty =
		showRoleForm &&
		JSON.stringify({
			name: roleName,
			prompt: rolePrompt,
			scope: roleScope,
		}) !== initialRoleSnapshotRef.current;

	const currentWorkspace = useMemo(
		() => state.workspaces.find((w) => w.id === workspaceId),
		[state.workspaces, workspaceId],
	);

	const loadSkills = useCallback(async () => {
		setSkillsLoading(true);
		try {
			const list = await discoverAgentSkills(currentWorkspace?.rootDir);
			setSkills(list);
		} finally {
			setSkillsLoading(false);
		}
	}, [currentWorkspace?.rootDir]);

	const loadActivePtys = useCallback(async () => {
		const api = typeof window !== "undefined" ? window.orquestra : undefined;
		if (!api?.ptyListActive) return;
		try {
			const list = await api.ptyListActive();
			setActivePtys(list);
		} catch {
			// Ignora erro caso IPC não esteja disponível
		}
	}, []);

	useEffect(() => {
		if (!open) {
			setConfirmDeletePresetId(null);
			setConfirmDeleteRoleId(null);
			setConfirmResetPresets(false);
			setConfirmDiscard(null);
			setPresetLabelError("");
			setRoleNameError("");
			setRolePromptError("");
			return;
		}
		if (vm.activeTab === "skills") {
			void loadSkills();
		} else if (vm.activeTab === "accounts") {
			void loadActivePtys();
		}
	}, [open, vm.activeTab, loadSkills, loadActivePtys]);

	useEffect(() => {
		if (!copiedRoleId) return;
		const timer = window.setTimeout(() => setCopiedRoleId(null), 1800);
		return () => window.clearTimeout(timer);
	}, [copiedRoleId]);

	const accountSummaries = useMemo(() => {
		const map = new Map<
			string,
			{ account: string; presets: string[]; nodes: number; activePtys: number }
		>();
		const ensure = (label: string) => {
			const key = label.trim().toLowerCase();
			const existing = map.get(key);
			if (existing) return existing;
			const created = { account: label.trim(), presets: [], nodes: 0, activePtys: 0 };
			map.set(key, created);
			return created;
		};
		for (const preset of vm.presets) {
			if (!preset.account?.trim()) continue;
			const row = ensure(preset.account);
			if (!row.presets.includes(preset.label)) row.presets.push(preset.label);
		}
		for (const ws of state.workspaces) {
			for (const node of ws.nodes) {
				if (node.kind !== "terminal") continue;
				const preset = vm.presets.find((p) => p.id === node.preset);
				const label = node.account?.trim() || preset?.account?.trim();
				if (!label) continue;
				const row = ensure(label);
				row.nodes += 1;
				if (activePtys[node.id]) row.activePtys += 1;
			}
		}
		return Array.from(map.values()).sort((a, b) => a.account.localeCompare(b.account, "pt-BR"));
	}, [activePtys, state.workspaces, vm.presets]);

	const handleRequestClose = () => {
		if (confirmDiscard) {
			setConfirmDiscard(null);
			return;
		}
		if (confirmResetPresets) {
			setConfirmResetPresets(false);
			return;
		}
		if (confirmDeletePresetId) {
			setConfirmDeletePresetId(null);
			return;
		}
		if (confirmDeleteRoleId) {
			setConfirmDeleteRoleId(null);
			return;
		}
		if (showPresetForm) {
			if (isPresetFormDirty) {
				setConfirmDiscard("preset");
				return;
			}
			setShowPresetForm(false);
			setEditingPresetId(null);
			setPresetLabelError("");
			return;
		}
		if (showRoleForm) {
			if (isRoleFormDirty) {
				setConfirmDiscard("role");
				return;
			}
			setShowRoleForm(false);
			setEditingRoleId(null);
			setRoleNameError("");
			setRolePromptError("");
			return;
		}
		onClose();
	};

	const handleDropPreset = (targetId: TerminalPresetId) => {
		if (!draggingPresetId || draggingPresetId === targetId) {
			setDraggingPresetId(null);
			setDragOverPresetId(null);
			return;
		}
		const ordered = vm.presets.map((p) => p.id);
		const fromIndex = ordered.indexOf(draggingPresetId);
		const toIndex = ordered.indexOf(targetId);
		if (fromIndex !== -1 && toIndex !== -1) {
			const [moved] = ordered.splice(fromIndex, 1);
			if (moved) {
				ordered.splice(toIndex, 0, moved);
				vm.reorderPresets(ordered);
			}
		}
		setDraggingPresetId(null);
		setDragOverPresetId(null);
	};

	const handleCopyPrompt = async (role: AgentRole) => {
		const ok = await copyTextToClipboard(role.prompt);
		if (ok) setCopiedRoleId(role.id);
	};

	const handlePreviewSkill = async (skill: DiscoveredSkill) => {
		if (skillPreview?.path === skill.path) {
			setSkillPreview(null);
			return;
		}
		const api = typeof window !== "undefined" ? window.orquestra : undefined;
		if (!api?.readFileSnippet) return;
		try {
			const res = await api.readFileSnippet(skill.path);
			setSkillPreview({ path: skill.path, content: res.content, truncated: res.truncated });
		} catch {
			setSkillPreview({
				path: skill.path,
				content: "Arquivo SKILL.md não encontrado ou sem permissão de leitura.",
				truncated: false,
			});
		}
	};

	const openPresetEditor = (preset?: TerminalPreset) => {
		vm.clearFeedback();
		setConfirmDeletePresetId(null);
		setConfirmResetPresets(false);
		setPresetLabelError("");
		if (preset) {
			const nextAccount = preset.account ?? "";
			const nextMaestro = Boolean(preset.maestro);
			const nextChat = Boolean(preset.chat);
			const nextQuickStart = preset.quickStart !== false;
			setEditingPresetId(preset.id);
			setPresetLabel(preset.label);
			setPresetCommand(preset.command);
			setPresetAccent(preset.accent);
			setPresetDescription(preset.description);
			setPresetAccount(nextAccount);
			setPresetMaestro(nextMaestro);
			setPresetChat(nextChat);
			setPresetQuickStart(nextQuickStart);
			initialPresetSnapshotRef.current = JSON.stringify({
				label: preset.label,
				command: preset.command,
				accent: preset.accent,
				description: preset.description,
				account: nextAccount,
				maestro: nextMaestro,
				chat: nextChat,
				quickStart: nextQuickStart,
			});
		} else {
			setEditingPresetId(null);
			setPresetLabel("");
			setPresetCommand("");
			setPresetAccent("#3b82f6");
			setPresetDescription("");
			setPresetAccount("");
			setPresetMaestro(false);
			setPresetChat(false);
			setPresetQuickStart(true);
			initialPresetSnapshotRef.current = JSON.stringify({
				label: "",
				command: "",
				accent: "#3b82f6",
				description: "",
				account: "",
				maestro: false,
				chat: false,
				quickStart: true,
			});
		}
		setShowPresetForm(true);
	};

	const openRoleEditor = (role?: AgentRole) => {
		vm.clearFeedback();
		setConfirmDeleteRoleId(null);
		setRoleNameError("");
		setRolePromptError("");
		if (role) {
			setEditingRoleId(role.id);
			setRoleName(role.name);
			setRolePrompt(role.prompt);
			setRoleScope(role.scope);
			initialRoleSnapshotRef.current = JSON.stringify({
				name: role.name,
				prompt: role.prompt,
				scope: role.scope,
			});
		} else {
			setEditingRoleId(null);
			setRoleName("");
			setRolePrompt("");
			setRoleScope("global");
			initialRoleSnapshotRef.current = JSON.stringify({
				name: "",
				prompt: "",
				scope: "global",
			});
		}
		setShowRoleForm(true);
	};

	const handlePresetSubmit = (e: React.FormEvent) => {
		e.preventDefault();
		const cleanLabel = presetLabel.trim();
		if (!cleanLabel) {
			setPresetLabelError("Informe um rótulo para o preset.");
			presetLabelRef.current?.focus();
			return;
		}
		setPresetLabelError("");

		const saved = vm.savePreset({
			id: editingPresetId ?? undefined,
			label: cleanLabel,
			command: presetCommand.trim(),
			accent: presetAccent.trim(),
			description: presetDescription.trim(),
			account: presetAccount.trim() || undefined,
			maestro: presetMaestro,
			chat: presetChat,
			quickStart: presetQuickStart,
		});
		if (saved) {
			setShowPresetForm(false);
			setEditingPresetId(null);
		}
	};

	const handleRoleSubmit = (e: React.FormEvent) => {
		e.preventDefault();
		const cleanName = roleName.trim();
		const cleanPrompt = rolePrompt.trim();
		let hasErr = false;

		if (!cleanName) {
			setRoleNameError("Informe um nome para a role.");
			hasErr = true;
		} else {
			setRoleNameError("");
		}

		if (!cleanPrompt) {
			setRolePromptError("Defina o prompt de instruções da role.");
			hasErr = true;
		} else {
			setRolePromptError("");
		}

		if (hasErr) {
			if (!cleanName) roleNameRef.current?.focus();
			else rolePromptRef.current?.focus();
			return;
		}

		if (editingRoleId) {
			const ok = vm.updateRole(editingRoleId, {
				name: cleanName,
				prompt: cleanPrompt,
				scope: roleScope,
			});
			if (ok) {
				setShowRoleForm(false);
				setEditingRoleId(null);
			}
			return;
		}
		const created = vm.createRole({
			name: cleanName,
			prompt: cleanPrompt,
			scope: roleScope,
		});
		if (created) setShowRoleForm(false);
	};

	const switchTab = (nextTab: PresetsModalTab) => {
		vm.clearFeedback();
		setConfirmDeletePresetId(null);
		setConfirmDeleteRoleId(null);
		setConfirmResetPresets(false);
		vm.setActiveTab(nextTab);
	};

	const tabs: Array<{ id: PresetsModalTab; label: string; icon: React.ReactNode }> = [
		{ id: "presets", label: `Presets (${vm.presets.length})`, icon: <Sparkles size={13} aria-hidden="true" /> },
		{ id: "roles", label: `Roles (${vm.roles.length})`, icon: <UserCog size={13} aria-hidden="true" /> },
		{ id: "skills", label: `Skills (${skills.length})`, icon: <Wrench size={13} aria-hidden="true" /> },
		{ id: "accounts", label: "Contas & Uso", icon: <User size={13} aria-hidden="true" /> },
	];

	const formOpen =
		(vm.activeTab === "presets" && showPresetForm) || (vm.activeTab === "roles" && showRoleForm);

	return (
		<ModalDialog
			open={open}
			size="lg"
			title="Presets & Roles de Agentes"
			subtitle="Crie presets ilimitados para seus agentes CLI e gerencie roles reutilizáveis"
			ariaLabel="Presets de agentes e roles"
			closeLabel="Fechar modal de presets e roles"
			icon={<SlidersHorizontal size={17} />}
			onRequestClose={handleRequestClose}
			onClose={onClose}
			autoFocusSelector={
				vm.activeTab === "presets" && showPresetForm
					? "#preset-label-input"
					: vm.activeTab === "roles" && showRoleForm
						? "#role-name-input"
						: undefined
			}
		>
			<div className="orq-modal-toolbar">
				<div
					className="orq-tabs"
					role="tablist"
					aria-label="Abas de configuração"
					onKeyDown={(e) =>
						handleRovingKeyDown(e, '[role="tab"]', {
							onSelect: (el) => {
								const id = el.dataset.tabId as PresetsModalTab | undefined;
								if (id) switchTab(id);
							},
						})
					}
				>
					{tabs.map((tab) => {
						const active = vm.activeTab === tab.id;
						return (
							<button
								key={tab.id}
								id={`presets-tab-${tab.id}`}
								data-tab-id={tab.id}
								type="button"
								role="tab"
								tabIndex={active ? 0 : -1}
								aria-selected={active}
								aria-controls="presets-tabpanel"
								className="orq-tab"
								onClick={() => switchTab(tab.id)}
							>
								{tab.icon}
								{tab.label}
							</button>
						);
					})}
				</div>

				<div className="orq-tab-actions">
					{vm.activeTab === "presets" ? (
						<>
							<button
								type="button"
								className="btn btn-sm"
								onClick={() => setConfirmResetPresets((v) => !v)}
								title="Restaurar presets originais"
							>
								<RotateCcw size={13} aria-hidden="true" />
								Restaurar padrões
							</button>
							<button
								type="button"
								className={formOpen && !editingPresetId ? "btn btn-sm" : "btn accent btn-sm"}
								onClick={() => {
									if (showPresetForm && !editingPresetId) {
										setShowPresetForm(false);
										setPresetLabelError("");
									} else {
										openPresetEditor();
									}
								}}
							>
								{formOpen && !editingPresetId ? (
									<>
										<X size={13} aria-hidden="true" />
										Fechar formulário
									</>
								) : (
									<>
										<Plus size={14} aria-hidden="true" />
										Novo preset
									</>
								)}
							</button>
						</>
					) : vm.activeTab === "roles" ? (
						<button
							type="button"
							className={formOpen && !editingRoleId ? "btn btn-sm" : "btn accent btn-sm"}
							onClick={() => {
								if (showRoleForm && !editingRoleId) {
									setShowRoleForm(false);
									setRoleNameError("");
									setRolePromptError("");
								} else {
									openRoleEditor();
								}
							}}
						>
							{formOpen && !editingRoleId ? (
								<>
									<X size={13} aria-hidden="true" />
									Fechar formulário
								</>
							) : (
								<>
									<Plus size={14} aria-hidden="true" />
									Nova role
								</>
							)}
						</button>
					) : vm.activeTab === "skills" ? (
						<button
							type="button"
							className="btn btn-sm"
							aria-disabled={skillsLoading}
							onClick={() => {
								if (!skillsLoading) void loadSkills();
							}}
						>
							<RefreshCw size={13} aria-hidden="true" />
							{skillsLoading ? "Atualizando…" : "Atualizar skills"}
						</button>
					) : (
						<button type="button" className="btn btn-sm" onClick={() => void loadActivePtys()}>
							<RefreshCw size={13} aria-hidden="true" />
							Atualizar uso
						</button>
					)}
				</div>
			</div>

			{confirmResetPresets && vm.activeTab === "presets" && (
				<div className="orq-confirm-bar is-warn" role="region" aria-label="Confirmar restauração">
					<span>Restaurar os presets padrão do Orquestra? Presets customizados podem ser sobrescritos.</span>
					<div className="orq-confirm-actions">
						<button
							type="button"
							className="btn btn-sm"
							autoFocus
							onClick={() => setConfirmResetPresets(false)}
						>
							Cancelar
						</button>
						<button
							type="button"
							className="btn btn-sm accent"
							onClick={() => {
								vm.resetDefaultPresets();
								setConfirmResetPresets(false);
							}}
						>
							Restaurar padrões
						</button>
					</div>
				</div>
			)}

			{vm.error && (
				<div role="alert" className="orq-alert orq-alert-error">
					<AlertTriangle size={15} aria-hidden="true" />
					<span className="orq-alert-text">{vm.error}</span>
					<button
						type="button"
						className="orq-alert-dismiss"
						aria-label="Dispensar erro"
						onClick={vm.clearFeedback}
					>
						<X size={14} aria-hidden="true" />
					</button>
				</div>
			)}

			{vm.notice && (
				<div role="status" className="orq-alert orq-alert-info">
					<CheckCircle2 size={15} aria-hidden="true" />
					<span className="orq-alert-text">{vm.notice}</span>
					<button
						type="button"
						className="orq-alert-dismiss"
						aria-label="Dispensar aviso"
						onClick={vm.clearFeedback}
					>
						<X size={14} aria-hidden="true" />
					</button>
				</div>
			)}

			<div
				id="presets-tabpanel"
				role="tabpanel"
				aria-labelledby={`presets-tab-${vm.activeTab}`}
				className="orq-item-list"
			>
				{vm.activeTab === "presets" && showPresetForm && (
					<form className="orq-form-card" noValidate onSubmit={handlePresetSubmit}>
						<div className="orq-form-header">
							<h3 className="orq-form-title">
								{editingPresetId ? "Editar preset" : "Novo preset customizado"}
							</h3>
							{editingPresetId ? (
								<span className="orq-badge orq-badge-mono">id: {editingPresetId}</span>
							) : (
								<span className="orq-field-hint">ID único gerado automaticamente</span>
							)}
						</div>

						<div className="orq-form-grid">
							<div className="orq-field">
								<label className="orq-field-label" htmlFor="preset-label-input">
									Rótulo
								</label>
								<input
									ref={presetLabelRef}
									id="preset-label-input"
									name="presetLabel"
									type="text"
									className="orq-input"
									placeholder="ex.: Claude Opus, Codex Fast"
									value={presetLabel}
									data-autofocus
									aria-invalid={presetLabelError ? "true" : undefined}
									aria-describedby={presetLabelError ? "preset-label-error" : undefined}
									onChange={(e) => {
										setPresetLabel(e.target.value);
										if (presetLabelError) setPresetLabelError("");
									}}
								/>
								{presetLabelError && (
									<span id="preset-label-error" className="orq-field-error">
										<AlertTriangle size={12} aria-hidden="true" />
										{presetLabelError}
									</span>
								)}
							</div>

							<div className="orq-field">
								<label className="orq-field-label" htmlFor="preset-account-input">
									Conta / Perfil (opcional)
								</label>
								<input
									id="preset-account-input"
									name="presetAccount"
									type="text"
									className="orq-input"
									placeholder="ex.: trabalho, pessoal"
									value={presetAccount}
									onChange={(e) => setPresetAccount(e.target.value)}
								/>
							</div>
						</div>

						<div className="orq-field">
							<label className="orq-field-label" htmlFor="preset-cmd-input">
								Comando CLI
							</label>
							<input
								id="preset-cmd-input"
								name="presetCommand"
								type="text"
								className="orq-input orq-input-mono"
								spellCheck={false}
								placeholder="ex.: claude --model opus, agy, codex (vazio = shell padrão)"
								value={presetCommand}
								onChange={(e) => setPresetCommand(e.target.value)}
							/>
						</div>

						<div className="orq-field">
							<label className="orq-field-label" htmlFor="preset-desc-input">
								Descrição (opcional)
							</label>
							<input
								id="preset-desc-input"
								name="presetDescription"
								type="text"
								className="orq-input"
								placeholder="Breve resumo de quando usar este preset"
								value={presetDescription}
								onChange={(e) => setPresetDescription(e.target.value)}
							/>
						</div>

						<fieldset className="orq-fieldset">
							<legend className="orq-legend">Cor de destaque</legend>
							<div className="orq-swatch-row">
								{PRESET_ACCENT_PALETTE.map((hex) => {
									const selected = presetAccent.toLowerCase() === hex.toLowerCase();
									const m = /^#?([0-9a-f]{6})$/i.exec(hex);
									let checkColor = "#ffffff";
									if (m) {
										const n = Number.parseInt(m[1]!, 16);
										const r = (n >> 16) & 255;
										const g = (n >> 8) & 255;
										const b = n & 255;
										if (r * 0.299 + g * 0.587 + b * 0.114 > 150) checkColor = "#111111";
									}
									return (
										<button
											key={hex}
											type="button"
											className="orq-swatch-btn"
											aria-label={`Selecionar cor ${hex}`}
											aria-pressed={selected}
											style={{ background: hex, color: checkColor }}
											onClick={() => setPresetAccent(hex)}
										>
											{selected && <Check size={14} strokeWidth={3} aria-hidden="true" />}
										</button>
									);
								})}
								<input
									id="preset-accent-hex"
									type="text"
									aria-label="Cor hexadecimal do preset"
									className="orq-input orq-input-mono"
									spellCheck={false}
									style={{ width: 108, flex: "none" }}
									value={presetAccent}
									onChange={(e) => setPresetAccent(e.target.value)}
								/>
							</div>
						</fieldset>

						<div className="orq-checkbox-row-wrap">
							<label className="orq-checkbox-label">
								<input
									type="checkbox"
									checked={presetMaestro}
									onChange={(e) => setPresetMaestro(e.target.checked)}
								/>
								Perfil Maestro (orquestrador)
							</label>
							<label className="orq-checkbox-label">
								<input
									type="checkbox"
									checked={presetChat}
									onChange={(e) => setPresetChat(e.target.checked)}
								/>
								Iniciar em modo Chat
							</label>
							<label className="orq-checkbox-label">
								<input
									type="checkbox"
									checked={presetQuickStart}
									onChange={(e) => setPresetQuickStart(e.target.checked)}
								/>
								Exibir no Quick Start
							</label>
						</div>

						{confirmDiscard === "preset" && (
							<div className="orq-confirm-bar is-warn" role="region" aria-label="Descartar rascunho">
								<span>Descartar alterações não salvas deste preset?</span>
								<div className="orq-confirm-actions">
									<button
										type="button"
										className="btn btn-sm"
										autoFocus
										onClick={() => setConfirmDiscard(null)}
									>
										Continuar editando
									</button>
									<button
										type="button"
										className="btn btn-sm danger"
										onClick={() => {
											setConfirmDiscard(null);
											setShowPresetForm(false);
											setEditingPresetId(null);
											setPresetLabelError("");
										}}
									>
										Descartar
									</button>
								</div>
							</div>
						)}

						<div className="orq-form-actions">
							<button
								type="button"
								className="btn"
								onClick={() => {
									setConfirmDiscard(null);
									setShowPresetForm(false);
									setEditingPresetId(null);
									setPresetLabelError("");
								}}
							>
								Cancelar
							</button>
							<button type="submit" className="btn accent">
								{editingPresetId ? "Atualizar preset" : "Criar preset"}
							</button>
						</div>
					</form>
				)}

				{vm.activeTab === "roles" && showRoleForm && (
					<form className="orq-form-card" noValidate onSubmit={handleRoleSubmit}>
						<h3 className="orq-form-title">{editingRoleId ? "Editar role" : "Nova role"}</h3>
						<div className="orq-form-grid">
							<div className="orq-field">
								<label className="orq-field-label" htmlFor="role-name-input">
									Nome da role
								</label>
								<input
									ref={roleNameRef}
									id="role-name-input"
									name="roleName"
									type="text"
									className="orq-input"
									placeholder="ex.: Especialista React/UX, Revisor QA"
									value={roleName}
									data-autofocus
									aria-invalid={roleNameError ? "true" : undefined}
									aria-describedby={roleNameError ? "role-name-error" : undefined}
									onChange={(e) => {
										setRoleName(e.target.value);
										if (roleNameError) setRoleNameError("");
									}}
								/>
								{roleNameError && (
									<span id="role-name-error" className="orq-field-error">
										<AlertTriangle size={12} aria-hidden="true" />
										{roleNameError}
									</span>
								)}
							</div>
							<div className="orq-field">
								<label className="orq-field-label" htmlFor="role-scope-select">
									Escopo
								</label>
								<ChoiceField
									id="role-scope-select"
									className="orq-select"
									value={roleScope}
									onChange={(e) => setRoleScope(e.target.value as RoleScope)}
								>
									<option value="global">Global</option>
									<option value="workspace">Workspace atual</option>
								</ChoiceField>
							</div>
						</div>

						<div className="orq-field">
							<label className="orq-field-label" htmlFor="role-prompt-input">
								Prompt de instruções
							</label>
							<textarea
								ref={rolePromptRef}
								id="role-prompt-input"
								name="rolePrompt"
								rows={4}
								className="orq-textarea orq-textarea-mono"
								value={rolePrompt}
								aria-invalid={rolePromptError ? "true" : undefined}
								aria-describedby={rolePromptError ? "role-prompt-error" : undefined}
								onChange={(e) => {
									setRolePrompt(e.target.value);
									if (rolePromptError) setRolePromptError("");
								}}
								placeholder="Defina responsabilidades, regras arquiteturais e critérios de entrega…"
							/>
							{rolePromptError && (
								<span id="role-prompt-error" className="orq-field-error">
									<AlertTriangle size={12} aria-hidden="true" />
									{rolePromptError}
								</span>
							)}
						</div>

						{confirmDiscard === "role" && (
							<div className="orq-confirm-bar is-warn" role="region" aria-label="Descartar rascunho">
								<span>Descartar alterações não salvas desta role?</span>
								<div className="orq-confirm-actions">
									<button
										type="button"
										className="btn btn-sm"
										autoFocus
										onClick={() => setConfirmDiscard(null)}
									>
										Continuar editando
									</button>
									<button
										type="button"
										className="btn btn-sm danger"
										onClick={() => {
											setConfirmDiscard(null);
											setShowRoleForm(false);
											setEditingRoleId(null);
											setRoleNameError("");
											setRolePromptError("");
										}}
									>
										Descartar
									</button>
								</div>
							</div>
						)}

						<div className="orq-form-actions">
							<button
								type="button"
								className="btn"
								onClick={() => {
									setConfirmDiscard(null);
									setShowRoleForm(false);
									setEditingRoleId(null);
									setRoleNameError("");
									setRolePromptError("");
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

				{vm.activeTab === "presets" ? (
					vm.presets.map((preset, index) => (
						<article
							key={preset.id}
							draggable
							onDragStart={() => setDraggingPresetId(preset.id)}
							onDragOver={(e) => {
								e.preventDefault();
								if (draggingPresetId && draggingPresetId !== preset.id) {
									setDragOverPresetId(preset.id);
								}
							}}
							onDragLeave={() => {
								if (dragOverPresetId === preset.id) setDragOverPresetId(null);
							}}
							onDrop={(e) => {
								e.preventDefault();
								handleDropPreset(preset.id);
							}}
							onDragEnd={() => {
								setDraggingPresetId(null);
								setDragOverPresetId(null);
							}}
							className={`orq-item-card ${dragOverPresetId === preset.id ? "is-drag-over" : ""} ${draggingPresetId === preset.id ? "is-muted" : ""}`}
						>
							<div className="orq-item-row">
								<div className="orq-item-main">
									<div className="orq-item-title-row">
										<GripVertical
											size={14}
											aria-hidden="true"
											style={{ color: "var(--text-secondary)", cursor: "grab", flexShrink: 0 }}
										/>
										<span
											className="orq-status-dot"
											style={{ background: preset.accent }}
											aria-hidden="true"
										/>
										<strong className="orq-item-title">{preset.label}</strong>
										<span className="orq-badge orq-badge-mono">
											{preset.command || "(shell)"}
										</span>
										{preset.maestro && (
											<span className="orq-badge orq-badge-blue">
												<Crown size={10} aria-hidden="true" />
												Maestro
											</span>
										)}
										{preset.chat && (
											<span className="orq-badge orq-badge-purple">
												<MessageSquare size={10} aria-hidden="true" />
												Chat
											</span>
										)}
										{preset.quickStart !== false && (
											<span className="orq-badge">
												<Zap size={10} aria-hidden="true" />
												Quick
											</span>
										)}
										{preset.account && (
											<span className="orq-badge">
												<User size={10} aria-hidden="true" />
												{preset.account}
											</span>
										)}
									</div>
									{preset.description && (
										<div className="orq-item-meta">{preset.description}</div>
									)}
								</div>

								<div className="orq-item-actions">
									<button
										type="button"
										className="icon-btn"
										title="Mover para cima"
										aria-label={`Mover preset ${preset.label} para cima`}
										disabled={index === 0}
										onClick={() => vm.movePreset(preset.id, "up")}
									>
										<ArrowUp size={14} aria-hidden="true" />
									</button>
									<button
										type="button"
										className="icon-btn"
										title="Mover para baixo"
										aria-label={`Mover preset ${preset.label} para baixo`}
										disabled={index === vm.presets.length - 1}
										onClick={() => vm.movePreset(preset.id, "down")}
									>
										<ArrowDown size={14} aria-hidden="true" />
									</button>
									<button
										type="button"
										className="icon-btn"
										title="Editar preset"
										aria-label={`Editar preset ${preset.label}`}
										onClick={() => openPresetEditor(preset)}
									>
										<Pencil size={14} aria-hidden="true" />
									</button>
									{preset.id !== "shell" && (
										<>
											<span className="orq-action-divider" aria-hidden="true" />
											<button
												type="button"
												className="icon-btn danger"
												title="Remover preset"
												aria-label={`Remover preset ${preset.label}`}
												onClick={() =>
													setConfirmDeletePresetId(
														confirmDeletePresetId === preset.id ? null : preset.id,
													)
												}
											>
												<Trash2 size={14} aria-hidden="true" />
											</button>
										</>
									)}
								</div>
							</div>

							{confirmDeletePresetId === preset.id && (
								<div
									className="orq-confirm-bar"
									role="region"
									aria-label={`Confirmar remoção de ${preset.label}`}
								>
									<span>
										Remover o preset <strong>{preset.label}</strong>?
									</span>
									<div className="orq-confirm-actions">
										<button
											type="button"
											className="btn btn-sm"
											autoFocus
											onClick={() => setConfirmDeletePresetId(null)}
										>
											Cancelar
										</button>
										<button
											type="button"
											className="btn btn-sm danger"
											onClick={() => {
												vm.deletePreset(preset.id);
												setConfirmDeletePresetId(null);
											}}
										>
											Remover
										</button>
									</div>
								</div>
							)}
						</article>
					))
				) : vm.activeTab === "roles" ? (
					vm.roles.length === 0 ? (
						<div className="orq-empty">
							Nenhuma role configurada ainda. Crie papéis reutilizáveis para orientar seus agentes
							no canvas.
						</div>
					) : (
						vm.roles.map((role) => (
							<article key={role.id} className="orq-item-card">
								<div className="orq-item-row">
									<div className="orq-item-title-row">
										<strong className="orq-item-title">{role.name}</strong>
										<span className="orq-badge">
											{role.scope === "global" ? "Global" : "Workspace"}
										</span>
									</div>
									<div className="orq-item-actions">
										<button
											type="button"
											className="btn btn-sm"
											aria-label={`Copiar prompt ${role.name}`}
											onClick={() => void handleCopyPrompt(role)}
										>
											{copiedRoleId === role.id ? (
												<Check size={12} aria-hidden="true" />
											) : (
												<Copy size={12} aria-hidden="true" />
											)}
											{copiedRoleId === role.id ? "Copiado" : "Copiar"}
										</button>
										<button
											type="button"
											className="icon-btn"
											title="Editar role"
											aria-label={`Editar role ${role.name}`}
											onClick={() => openRoleEditor(role)}
										>
											<Pencil size={14} aria-hidden="true" />
										</button>
										<span className="orq-action-divider" aria-hidden="true" />
										<button
											type="button"
											className="icon-btn danger"
											title="Excluir role"
											aria-label={`Excluir role ${role.name}`}
											onClick={() =>
												setConfirmDeleteRoleId(
													confirmDeleteRoleId === role.id ? null : role.id,
												)
											}
										>
											<Trash2 size={14} aria-hidden="true" />
										</button>
									</div>
								</div>

								<pre className="orq-code-block">{role.prompt}</pre>

								{confirmDeleteRoleId === role.id && (
									<div
										className="orq-confirm-bar"
										role="region"
										aria-label={`Confirmar exclusão de ${role.name}`}
									>
										<span>
											Excluir a role <strong>{role.name}</strong>?
										</span>
										<div className="orq-confirm-actions">
											<button
												type="button"
												className="btn btn-sm"
												autoFocus
												onClick={() => setConfirmDeleteRoleId(null)}
											>
												Cancelar
											</button>
											<button
												type="button"
												className="btn btn-sm danger"
												onClick={() => {
													vm.deleteRole(role.id);
													setConfirmDeleteRoleId(null);
												}}
											>
												Excluir
											</button>
										</div>
									</div>
								)}
							</article>
						))
					)
				) : vm.activeTab === "skills" ? (
					skillsLoading ? (
						<div className="orq-empty" role="status">
							Lendo pastas de skills locais…
						</div>
					) : skills.length === 0 ? (
						<div className="orq-empty">
							Nenhuma skill encontrada em <code>.agents/skills</code>, <code>.claude/skills</code>{" "}
							ou pastas globais acessíveis.
						</div>
					) : (
						skills.map((skill) => {
							const isOpen = skillPreview?.path === skill.path;
							return (
								<article key={skill.id} className="orq-item-card">
									<div className="orq-item-row">
										<div className="orq-item-main">
											<div className="orq-item-title-row">
												<Wrench
													size={13}
													style={{ color: "var(--text-secondary)", flexShrink: 0 }}
													aria-hidden="true"
												/>
												<strong className="orq-item-title">{skill.name}</strong>
												<span className="orq-badge">
													{skill.scope === "workspace" ? "Workspace" : "Global"}
												</span>
											</div>
											<div className="orq-item-meta">{skill.source}</div>
										</div>
										<button
											type="button"
											className="btn btn-sm"
											aria-expanded={isOpen}
											aria-label={`${isOpen ? "Fechar" : "Ver"} SKILL.md de ${skill.name}`}
											onClick={() => void handlePreviewSkill(skill)}
										>
											{isOpen ? "Fechar" : "Ver SKILL.md"}
										</button>
									</div>
									{isOpen && skillPreview && (
										<pre className="orq-code-block">
											{skillPreview.content}
											{skillPreview.truncated ? "\n… (conteúdo truncado)" : ""}
										</pre>
									)}
								</article>
							);
						})
					)
				) : (
					<>
						<div className="orq-alert orq-alert-info" role="note">
							<Activity size={15} aria-hidden="true" />
							<span className="orq-alert-text">
								Uso real disponível localmente:{" "}
								<strong>{plural(Object.keys(activePtys).length, "PTY ativo", "PTYs ativos")}</strong>{" "}
								em{" "}
								<strong>{plural(state.workspaces.length, "workspace", "workspaces")}</strong>.
								Cotas, tokens e cobrança de provedores externos não estão disponíveis no Orquestra.
							</span>
						</div>
						{accountSummaries.length === 0 ? (
							<div className="orq-empty">
								Nenhuma conta ou perfil configurado ainda. Edite um preset para associar um perfil
								de conta.
							</div>
						) : (
							accountSummaries.map((row) => (
								<article key={row.account.toLowerCase()} className="orq-item-card">
									<div className="orq-item-row">
										<div className="orq-item-main">
											<div className="orq-item-title-row">
												<User
													size={13}
													style={{ color: "var(--text-secondary)" }}
													aria-hidden="true"
												/>
												<strong className="orq-item-title">{row.account}</strong>
											</div>
											<div className="orq-item-meta">
												{plural(row.nodes, "terminal configurado", "terminais configurados")}
												{row.presets.length > 0 ? ` · Presets: ${row.presets.join(", ")}` : ""}
											</div>
										</div>
										<span
											className={`orq-badge ${row.activePtys > 0 ? "orq-badge-green" : ""}`}
										>
											{plural(row.activePtys, "ativo", "ativos")}
										</span>
									</div>
								</article>
							))
						)}
					</>
				)}
			</div>
		</ModalDialog>
	);
}
