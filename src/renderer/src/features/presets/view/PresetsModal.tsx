import {
	AlertTriangle,
	CheckCircle2,
	Plus,
	RefreshCw,
	RotateCcw,
	SlidersHorizontal,
	Sparkles,
	User,
	UserCog,
	Wrench,
	X,
} from "lucide-react";
import { type FormEvent, type ReactNode, useCallback, useEffect, useMemo, useRef, useState } from "react";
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
import { handleRovingKeyDown } from "../../../shared/ui-format.ts";
import type { RoleScope } from "../model/preset-model.ts";
import type { IPresetUseCases } from "../usecase/IPresetUseCases.ts";
import { type PresetsModalTab, usePresetsViewModel } from "../viewmodel/usePresetsViewModel.ts";
import { AccountsTabPanel } from "./AccountsTabPanel.tsx";
import { PresetCard } from "./PresetCard.tsx";
import { PresetForm } from "./PresetForm.tsx";
import {
	buildAccountSummaries,
	serializePresetDraft,
	serializeRoleDraft,
	type SkillPreviewState,
} from "./preset-view-helpers.ts";
import { RoleCard } from "./RoleCard.tsx";
import { RoleForm } from "./RoleForm.tsx";
import { SkillsTabPanel } from "./SkillsTabPanel.tsx";

export interface PresetsModalProps {
	open: boolean;
	state: AppState;
	workspaceId: string;
	onClose: () => void;
	onStateChange: (nextState: AppState) => void;
	useCases?: IPresetUseCases;
}

/** Modal de gestão de presets de terminal, roles de agentes, skills e contas locais. */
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
	const [skillPreview, setSkillPreview] = useState<SkillPreviewState | null>(null);
	const [activePtys, setActivePtys] = useState<Readonly<Record<string, ActivePtyInfo>>>({});

	const presetLabelRef = useRef<HTMLInputElement>(null);
	const roleNameRef = useRef<HTMLInputElement>(null);
	const rolePromptRef = useRef<HTMLTextAreaElement>(null);
	const initialPresetSnapshotRef = useRef<string>("");
	const initialRoleSnapshotRef = useRef<string>("");

	const isPresetFormDirty =
		showPresetForm &&
		serializePresetDraft({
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
		serializeRoleDraft({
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

	const accountSummaries = useMemo(
		() => buildAccountSummaries(vm.presets, state.workspaces, activePtys),
		[activePtys, state.workspaces, vm.presets],
	);

	const closePresetForm = () => {
		setConfirmDiscard(null);
		setShowPresetForm(false);
		setEditingPresetId(null);
		setPresetLabelError("");
	};

	const closeRoleForm = () => {
		setConfirmDiscard(null);
		setShowRoleForm(false);
		setEditingRoleId(null);
		setRoleNameError("");
		setRolePromptError("");
	};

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
			closePresetForm();
			return;
		}
		if (showRoleForm) {
			if (isRoleFormDirty) {
				setConfirmDiscard("role");
				return;
			}
			closeRoleForm();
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
		const draft = preset
			? {
					label: preset.label,
					command: preset.command,
					accent: preset.accent,
					description: preset.description,
					account: preset.account ?? "",
					maestro: Boolean(preset.maestro),
					chat: Boolean(preset.chat),
					quickStart: preset.quickStart !== false,
				}
			: {
					label: "",
					command: "",
					accent: "#3b82f6",
					description: "",
					account: "",
					maestro: false,
					chat: false,
					quickStart: true,
				};
		setEditingPresetId(preset?.id ?? null);
		setPresetLabel(draft.label);
		setPresetCommand(draft.command);
		setPresetAccent(draft.accent);
		setPresetDescription(draft.description);
		setPresetAccount(draft.account);
		setPresetMaestro(draft.maestro);
		setPresetChat(draft.chat);
		setPresetQuickStart(draft.quickStart);
		initialPresetSnapshotRef.current = serializePresetDraft(draft);
		setShowPresetForm(true);
	};

	const openRoleEditor = (role?: AgentRole) => {
		vm.clearFeedback();
		setConfirmDeleteRoleId(null);
		setRoleNameError("");
		setRolePromptError("");
		const draft = role
			? { name: role.name, prompt: role.prompt, scope: role.scope }
			: { name: "", prompt: "", scope: "global" as RoleScope };
		setEditingRoleId(role?.id ?? null);
		setRoleName(draft.name);
		setRolePrompt(draft.prompt);
		setRoleScope(draft.scope);
		initialRoleSnapshotRef.current = serializeRoleDraft(draft);
		setShowRoleForm(true);
	};

	const handlePresetSubmit = (e: FormEvent) => {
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

	const handleRoleSubmit = (e: FormEvent) => {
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

	const tabs: Array<{ id: PresetsModalTab; label: string; icon: ReactNode }> = [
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
					<PresetForm
						editingPresetId={editingPresetId}
						label={presetLabel}
						labelError={presetLabelError}
						command={presetCommand}
						accent={presetAccent}
						description={presetDescription}
						account={presetAccount}
						maestro={presetMaestro}
						chat={presetChat}
						quickStart={presetQuickStart}
						confirmDiscard={confirmDiscard === "preset"}
						labelRef={presetLabelRef}
						onLabelChange={(value) => {
							setPresetLabel(value);
							if (presetLabelError) setPresetLabelError("");
						}}
						onCommandChange={setPresetCommand}
						onAccentChange={setPresetAccent}
						onDescriptionChange={setPresetDescription}
						onAccountChange={setPresetAccount}
						onMaestroChange={setPresetMaestro}
						onChatChange={setPresetChat}
						onQuickStartChange={setPresetQuickStart}
						onContinueEditing={() => setConfirmDiscard(null)}
						onDiscard={closePresetForm}
						onSubmit={handlePresetSubmit}
					/>
				)}

				{vm.activeTab === "roles" && showRoleForm && (
					<RoleForm
						editingRoleId={editingRoleId}
						name={roleName}
						nameError={roleNameError}
						prompt={rolePrompt}
						promptError={rolePromptError}
						scope={roleScope}
						confirmDiscard={confirmDiscard === "role"}
						nameRef={roleNameRef}
						promptRef={rolePromptRef}
						onNameChange={(value) => {
							setRoleName(value);
							if (roleNameError) setRoleNameError("");
						}}
						onPromptChange={(value) => {
							setRolePrompt(value);
							if (rolePromptError) setRolePromptError("");
						}}
						onScopeChange={setRoleScope}
						onContinueEditing={() => setConfirmDiscard(null)}
						onDiscard={closeRoleForm}
						onSubmit={handleRoleSubmit}
					/>
				)}

				{vm.activeTab === "presets" ? (
					vm.presets.map((preset, index) => (
						<PresetCard
							key={preset.id}
							preset={preset}
							isFirst={index === 0}
							isLast={index === vm.presets.length - 1}
							isDragging={draggingPresetId === preset.id}
							isDragOver={dragOverPresetId === preset.id}
							isConfirmingDelete={confirmDeletePresetId === preset.id}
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
							onMoveUp={() => vm.movePreset(preset.id, "up")}
							onMoveDown={() => vm.movePreset(preset.id, "down")}
							onEdit={() => openPresetEditor(preset)}
							onToggleConfirmDelete={() =>
								setConfirmDeletePresetId(
									confirmDeletePresetId === preset.id ? null : preset.id,
								)
							}
							onCancelDelete={() => setConfirmDeletePresetId(null)}
							onConfirmDelete={() => {
								vm.deletePreset(preset.id);
								setConfirmDeletePresetId(null);
							}}
						/>
					))
				) : vm.activeTab === "roles" ? (
					vm.roles.length === 0 ? (
						<div className="orq-empty">
							Nenhuma role configurada ainda. Crie papéis reutilizáveis para orientar seus agentes
							no canvas.
						</div>
					) : (
						vm.roles.map((role) => (
							<RoleCard
								key={role.id}
								role={role}
								isCopied={copiedRoleId === role.id}
								isConfirmingDelete={confirmDeleteRoleId === role.id}
								onCopyPrompt={() => void handleCopyPrompt(role)}
								onEdit={() => openRoleEditor(role)}
								onToggleConfirmDelete={() =>
									setConfirmDeleteRoleId(
										confirmDeleteRoleId === role.id ? null : role.id,
									)
								}
								onCancelDelete={() => setConfirmDeleteRoleId(null)}
								onConfirmDelete={() => {
									vm.deleteRole(role.id);
									setConfirmDeleteRoleId(null);
								}}
							/>
						))
					)
				) : vm.activeTab === "skills" ? (
					<SkillsTabPanel
						skills={skills}
						skillsLoading={skillsLoading}
						skillPreview={skillPreview}
						onPreviewSkill={(skill) => void handlePreviewSkill(skill)}
					/>
				) : (
					<AccountsTabPanel
						activePtyCount={Object.keys(activePtys).length}
						workspaceCount={state.workspaces.length}
						accountSummaries={accountSummaries}
					/>
				)}
			</div>
		</ModalDialog>
	);
}
