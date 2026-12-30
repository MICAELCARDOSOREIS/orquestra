import { ChoiceField } from "../../../components/ChoiceField.tsx";
import {
	AlertTriangle,
	Check,
	CheckCircle2,
	Copy,
	GitBranch,
	GitMerge,
	GitPullRequest,
	Play,
	Settings2,
	Layers,
	Plus,
	Power,
	PowerOff,
	Trash2,
	X,
} from "lucide-react";
import { useEffect, useRef, useState } from "react";
import type { Floor, FloorStatusState, Workspace } from "../../../../../shared/types.ts";
import { ModalDialog } from "../../../components/ModalDialog.tsx";
import { plural } from "../../../shared/ui-format.ts";
import {
	FLOOR_STATUS_COLORS,
	FLOOR_STATUS_LABELS,
	FLOOR_STATUS_OPTIONS,
	isGroundFloor,
} from "../model/IFloorDataSource.ts";
import type { IFloorUseCases } from "../usecase/IFloorUseCases.ts";
import { FloorScriptsForm } from "./FloorScriptsForm.tsx";
import { useFloorsViewModel } from "../viewmodel/useFloorsViewModel.ts";

type FloorCreateMode = "worktree" | "copy" | "visual";

export interface FloorsPanelProps {
	open: boolean;
	startCreating?: boolean;
	workspace: Workspace;
	onClose: () => void;
	onWorkspaceChange: (nextWorkspace: Workspace) => void;
	/** O card de Executar foi aberto: a tela deve focá-lo. */
	onRunCard?: (nodeId: string) => void;
	useCases?: IFloorUseCases;
}

export function FloorsPanel({
	open,
	startCreating,
	workspace,
	onClose,
	onWorkspaceChange,
	onRunCard,
	useCases,
}: FloorsPanelProps) {
	const vm = useFloorsViewModel({ workspace, onWorkspaceChange }, useCases);
	const [showCreate, setShowCreate] = useState(false);
	const [name, setName] = useState("");
	const [nameError, setNameError] = useState("");
	const [branch, setBranch] = useState("");
	const [branchError, setBranchError] = useState("");
	const [mode, setMode] = useState<FloorCreateMode>("worktree");
	const [existingBranch, setExistingBranch] = useState(false);
	const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
	const [confirmUnloadId, setConfirmUnloadId] = useState<string | null>(null);
	const [keepBranch, setKeepBranch] = useState(false);
	const [keepFolder, setKeepFolder] = useState(false);
	const [landTarget, setLandTarget] = useState<Floor | null>(null);
	const [intoBranch, setIntoBranch] = useState("");
	const [deleteBranchOnLand, setDeleteBranchOnLand] = useState(false);
	const [keepFloorOnLand, setKeepFloorOnLand] = useState(false);
	const [copiedFloorId, setCopiedFloorId] = useState<string | null>(null);
	const [confirmDiscard, setConfirmDiscard] = useState(false);
	const [showScripts, setShowScripts] = useState(false);
	const [landAsPr, setLandAsPr] = useState(false);
	const [prTitle, setPrTitle] = useState("");
	const [prBody, setPrBody] = useState("");

	const nameInputRef = useRef<HTMLInputElement>(null);
	const branchInputRef = useRef<HTMLInputElement>(null);

	useEffect(() => {
		if (open && startCreating) {
			setShowCreate(true);
		}
		if (!open) {
			setConfirmDeleteId(null);
			setConfirmUnloadId(null);
			setConfirmDiscard(false);
			setLandTarget(null);
			setNameError("");
			setBranchError("");
		}
	}, [open, startCreating]);

	useEffect(() => {
		if (!copiedFloorId) return;
		const timer = window.setTimeout(() => setCopiedFloorId(null), 1600);
		return () => window.clearTimeout(timer);
	}, [copiedFloorId]);

	const handleCopyPath = async (floor: Floor) => {
		try {
			await navigator.clipboard?.writeText(floor.dirPath);
			setCopiedFloorId(floor.id);
		} catch {
			// Ignora erro caso clipboard não esteja acessível
		}
	};

	const resetCreateForm = () => {
		setName("");
		setNameError("");
		setBranch("");
		setBranchError("");
		setMode("worktree");
		setExistingBranch(false);
		setConfirmDiscard(false);
	};

	const isCreateDirty = showCreate && Boolean(name.trim() || branch.trim());

	const handleRequestClose = () => {
		if (confirmDiscard) {
			setConfirmDiscard(false);
			return;
		}
		if (confirmDeleteId) {
			setConfirmDeleteId(null);
			return;
		}
		if (confirmUnloadId) {
			setConfirmUnloadId(null);
			return;
		}
		if (landTarget) {
			setLandTarget(null);
			return;
		}
		if (showScripts) {
			setShowScripts(false);
			return;
		}
		if (showCreate) {
			if (isCreateDirty) {
				setConfirmDiscard(true);
				return;
			}
			resetCreateForm();
			setShowCreate(false);
			return;
		}
		onClose();
	};

	const handleCreateSubmit = async (e: React.FormEvent) => {
		e.preventDefault();
		if (vm.creating) return;

		const cleanName = name.trim();
		const cleanBranch = branch.trim();
		let hasError = false;

		if (!cleanName) {
			setNameError("Informe um nome para o andar.");
			hasError = true;
		} else {
			setNameError("");
		}

		if (mode === "worktree" && existingBranch && !cleanBranch) {
			setBranchError("Informe o nome da branch Git existente.");
			hasError = true;
		} else {
			setBranchError("");
		}

		if (hasError) {
			if (!cleanName) nameInputRef.current?.focus();
			else branchInputRef.current?.focus();
			return;
		}

		const created = await vm.createFloor({
			name: cleanName,
			branch: mode === "worktree" ? cleanBranch || undefined : undefined,
			existingBranch: mode === "worktree" && existingBranch,
			noGit: mode === "visual",
			copyMode: mode === "copy",
		});
		if (created) {
			resetCreateForm();
			setShowCreate(false);
		}
	};

	const handleConfirmLand = async (e: React.FormEvent) => {
		e.preventDefault();
		if (!landTarget || vm.busyFloorId === landTarget.id) return;
		const ok = landAsPr ? await vm.openPr({
			floorId: landTarget.id,
			title: prTitle,
			body: prBody,
			base: intoBranch,
		}) : await vm.landFloor({
			floorId: landTarget.id,
			intoBranch: intoBranch.trim() || undefined,
			deleteBranch: deleteBranchOnLand,
			keepFloor: keepFloorOnLand,
		});
		if (ok) {
			setLandTarget(null);
			setIntoBranch("");
			setDeleteBranchOnLand(false);
			setKeepFloorOnLand(false);
		}
	};

	return (
		<ModalDialog
			open={open}
			size="md"
			title="Andares & Worktrees"
			subtitle={`${workspace.name} · ${plural(vm.floors.length, "andar", "andares")}`}
			ariaLabel={`Andares de ${workspace.name}`}
			closeLabel="Fechar painel de andares"
			icon={<Layers size={17} />}
			onRequestClose={handleRequestClose}
			onClose={onClose}
			autoFocusSelector={showCreate ? "#floor-name-input" : undefined}
			headerActions={
				<>
				<button
					type="button"
					className="btn btn-sm"
					aria-expanded={showScripts}
					onClick={() => {
						vm.clearFeedback();
						setShowScripts((v) => !v);
					}}
				>
					<Settings2 size={14} aria-hidden="true" />
					Automação
				</button>
				<button
					type="button"
					className={showCreate ? "btn btn-sm" : "btn accent btn-sm"}
					aria-expanded={showCreate}
					onClick={() => {
						vm.clearFeedback();
						setLandTarget(null);
						setConfirmDeleteId(null);
						setConfirmUnloadId(null);
						if (showCreate) {
							resetCreateForm();
							setShowCreate(false);
						} else {
							setShowCreate(true);
						}
					}}
				>
					{showCreate ? <X size={14} aria-hidden="true" /> : <Plus size={14} aria-hidden="true" />}
					{showCreate ? "Fechar formulário" : "Novo andar"}
				</button>
				</>
			}
		>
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

			{showScripts && (
				<FloorScriptsForm
					scripts={workspace.scripts}
					onCancel={() => setShowScripts(false)}
					onSave={(scripts) => {
						vm.setScripts(scripts);
						setShowScripts(false);
					}}
				/>
			)}

			{showCreate && (
				<form
					className="orq-form-card"
					noValidate
					onSubmit={(e) => void handleCreateSubmit(e)}
				>
					<div className="orq-form-header">
						<h3 className="orq-form-title">Novo andar</h3>
						<span className="orq-field-hint">Isole contexto, branch ou pasta</span>
					</div>

					<div className="orq-field">
						<label className="orq-field-label" htmlFor="floor-name-input">
							Nome do andar
						</label>
						<input
							ref={nameInputRef}
							id="floor-name-input"
							name="floorName"
							type="text"
							className="orq-input"
							placeholder="ex.: feat-auth, hotfix-pty"
							spellCheck={false}
							value={name}
							data-autofocus
							aria-invalid={nameError ? "true" : undefined}
							aria-describedby={nameError ? "floor-name-error" : undefined}
							onChange={(e) => {
								setName(e.target.value);
								if (nameError) setNameError("");
							}}
						/>
						{nameError && (
							<span id="floor-name-error" className="orq-field-error">
								<AlertTriangle size={12} aria-hidden="true" />
								{nameError}
							</span>
						)}
					</div>

					<fieldset className="orq-fieldset">
						<legend className="orq-legend">Modo de isolamento</legend>
						<div className="orq-radio-cards">
							<label className={`orq-radio-card ${mode === "worktree" ? "selected" : ""}`}>
								<input
									type="radio"
									name="floor-mode"
									value="worktree"
									checked={mode === "worktree"}
									onChange={() => {
										setMode("worktree");
										setBranchError("");
									}}
								/>
								<span className="orq-radio-card-head">
									<GitBranch size={13} aria-hidden="true" />
									Git worktree
								</span>
								<span className="orq-radio-card-desc">Branch separada em pasta própria</span>
							</label>

							<label className={`orq-radio-card ${mode === "copy" ? "selected" : ""}`}>
								<input
									type="radio"
									name="floor-mode"
									value="copy"
									checked={mode === "copy"}
									onChange={() => {
										setMode("copy");
										setExistingBranch(false);
										setBranchError("");
									}}
								/>
								<span className="orq-radio-card-head">
									<Copy size={13} aria-hidden="true" />
									Cópia isolada
								</span>
								<span className="orq-radio-card-desc">Duplica a pasta sem git worktree</span>
							</label>

							<label className={`orq-radio-card ${mode === "visual" ? "selected" : ""}`}>
								<input
									type="radio"
									name="floor-mode"
									value="visual"
									checked={mode === "visual"}
									onChange={() => {
										setMode("visual");
										setExistingBranch(false);
										setBranchError("");
									}}
								/>
								<span className="orq-radio-card-head">
									<Layers size={13} aria-hidden="true" />
									Camada visual
								</span>
								<span className="orq-radio-card-desc">Mesmo diretório, apenas separa cards</span>
							</label>
						</div>
					</fieldset>

					{mode === "worktree" ? (
						<>
							<div className="orq-field">
								<label className="orq-field-label" htmlFor="floor-branch-input">
									{existingBranch ? "Branch Git existente" : "Branch Git (opcional)"}
								</label>
								<input
									ref={branchInputRef}
									id="floor-branch-input"
									name="floorBranch"
									type="text"
									className="orq-input orq-input-mono"
									spellCheck={false}
									placeholder={
										existingBranch
											? "ex.: feature/login-oauth"
											: "Padrão automático baseado no nome"
									}
									value={branch}
									aria-invalid={branchError ? "true" : undefined}
									aria-describedby={branchError ? "floor-branch-error" : "floor-branch-hint"}
									onChange={(e) => {
										setBranch(e.target.value);
										if (branchError) setBranchError("");
									}}
								/>
								{branchError ? (
									<span id="floor-branch-error" className="orq-field-error">
										<AlertTriangle size={12} aria-hidden="true" />
										{branchError}
									</span>
								) : (
									<span id="floor-branch-hint" className="orq-field-hint">
										Deixe em branco para criar uma branch a partir do nome do andar.
									</span>
								)}
							</div>

							<div className="orq-checkbox-list">
								<label className="orq-checkbox-label">
									<input
										type="checkbox"
										checked={existingBranch}
										onChange={(e) => {
											setExistingBranch(e.target.checked);
											setBranchError("");
										}}
									/>
									Usar branch existente no worktree
								</label>
							</div>
						</>
					) : (
						<div className="orq-field-hint">
							{mode === "copy"
								? "Uma cópia independente dos arquivos será criada sem vínculo com git worktree."
								: "Os terminais continuarão usando o mesmo diretório do Ground, organizando apenas o canvas."}
						</div>
					)}

					{confirmDiscard && (
						<div className="orq-confirm-bar is-warn" role="region" aria-label="Descartar rascunho">
							<span>Descartar os dados preenchidos neste novo andar?</span>
							<div className="orq-confirm-actions">
								<button
									type="button"
									className="btn btn-sm"
									autoFocus
									onClick={() => setConfirmDiscard(false)}
								>
									Continuar editando
								</button>
								<button
									type="button"
									className="btn btn-sm danger"
									onClick={() => {
										resetCreateForm();
										setShowCreate(false);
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
								resetCreateForm();
								setShowCreate(false);
							}}
						>
							Cancelar
						</button>
						<button type="submit" className="btn accent" aria-disabled={vm.creating}>
							{vm.creating ? "Criando…" : "Criar andar"}
						</button>
					</div>
				</form>
			)}

			{landTarget && (
				<form
					className="orq-form-card is-accent"
					onSubmit={(e) => void handleConfirmLand(e)}
				>
					<h3 className="orq-form-title">Concluir andar “{landTarget.name}”</h3>
					<div className="orq-checkbox-list" role="radiogroup" aria-label="Como concluir">
						<label className="orq-checkbox-label">
							<input type="radio" name="land-mode" checked={!landAsPr} onChange={() => setLandAsPr(false)} />
							Integrar aqui (merge local)
						</label>
						<label className="orq-checkbox-label">
							<input type="radio" name="land-mode" checked={landAsPr} onChange={() => setLandAsPr(true)} />
							Enviar a branch e abrir PR
						</label>
					</div>
					{landAsPr && (
						<>
							<div className="orq-field">
								<label className="orq-field-label" htmlFor="floor-pr-title">Título do PR</label>
								<input
									id="floor-pr-title"
									className="orq-input"
									value={prTitle}
									onChange={(e) => setPrTitle(e.target.value)}
								/>
							</div>
							<div className="orq-field">
								<label className="orq-field-label" htmlFor="floor-pr-body">Descrição</label>
								<textarea
									id="floor-pr-body"
									className="orq-input"
									rows={3}
									value={prBody}
									onChange={(e) => setPrBody(e.target.value)}
								/>
							</div>
						</>
					)}
					<div className="orq-field">
						<label className="orq-field-label" htmlFor="floor-into-branch">
							Branch de destino (opcional)
						</label>
						<input
							id="floor-into-branch"
							name="intoBranch"
							type="text"
							className="orq-input orq-input-mono"
							spellCheck={false}
							data-autofocus
							placeholder={landAsPr ? "ex.: develop (vazio usa o padrão do repositório)" : "ex.: develop (vazio usa a branch atual do Ground)"}
							value={intoBranch}
							onChange={(e) => setIntoBranch(e.target.value)}
						/>
					</div>
					{!landAsPr && <div className="orq-checkbox-list">
						<label className="orq-checkbox-label">
							<input
								type="checkbox"
								checked={deleteBranchOnLand}
								onChange={(e) => setDeleteBranchOnLand(e.target.checked)}
							/>
							Remover branch após integrar
						</label>
						<label className="orq-checkbox-label">
							<input
								type="checkbox"
								checked={keepFloorOnLand}
								onChange={(e) => setKeepFloorOnLand(e.target.checked)}
							/>
							Manter andar e worktree abertos após integrar
						</label>
					</div>}
					<div className="orq-form-actions">
						<button type="button" className="btn" onClick={() => setLandTarget(null)}>
							Cancelar
						</button>
						<button
							type="submit"
							className="btn accent"
							aria-disabled={vm.busyFloorId === landTarget.id}
						>
							{landAsPr ? <GitPullRequest size={14} aria-hidden="true" /> : <GitMerge size={14} aria-hidden="true" />}
							{vm.busyFloorId === landTarget.id
								? landAsPr ? "Abrindo…" : "Integrando…"
								: landAsPr ? "Enviar e abrir PR" : "Confirmar Land"}
						</button>
					</div>
				</form>
			)}

			<div className="orq-item-list" aria-label="Lista de andares">
				{vm.floors.map((floor) => {
					const active = floor.id === workspace.activeFloorId;
					const ground = isGroundFloor(floor);
					const busy = vm.busyFloorId === floor.id;
					const nodeCount = workspace.nodes.filter(
						(n) => (n.floorId ?? "floor-ground") === floor.id,
					).length;
					const statusColor = FLOOR_STATUS_COLORS[floor.statusState];
					const statusLabel = FLOOR_STATUS_LABELS[floor.statusState];
					const showGroundChip = ground && floor.name.trim().toLowerCase() !== "ground";
					const isConfirmingDelete = confirmDeleteId === floor.id && !ground;
					const isConfirmingUnload = confirmUnloadId === floor.id && !floor.unloaded;
					const isCopied = copiedFloorId === floor.id;

					return (
						<article
							key={floor.id}
							className={`orq-item-card ${active ? "is-active" : ""} ${floor.unloaded ? "is-muted" : ""}`}
						>
							<div className="orq-item-row">
								<div className="orq-item-main">
									<div className="orq-item-title-row">
										<button
											type="button"
											className="orq-item-title-btn"
											aria-current={active ? "true" : undefined}
											aria-label={`${active ? "Andar ativo" : "Ir para andar"} ${floor.name} (${statusLabel})`}
											onClick={() => vm.switchFloor(floor.id)}
										>
											<span
												className="orq-status-dot"
												style={{ background: statusColor }}
												aria-hidden="true"
											/>
											<span>{floor.name}</span>
										</button>
										{showGroundChip && <span className="orq-badge">Ground</span>}
										{ground && !showGroundChip && <span className="orq-badge">Principal</span>}
										{active && (
											<span className="orq-badge orq-badge-blue">
												<Check size={11} aria-hidden="true" />
												Ativo
											</span>
										)}
										{floor.unloaded && (
											<span className="orq-badge orq-badge-amber">Descarregado</span>
										)}
										<span className="orq-badge">
											{plural(nodeCount, "card", "cards")}
										</span>
									</div>

									<div className="orq-item-meta">
										{floor.branch && (
											<span className="orq-item-path-row" title={`Branch: ${floor.branch}`}>
												<GitBranch size={12} aria-hidden="true" />
												<bdi>{floor.branch}</bdi>
											</span>
										)}
										<div className="orq-item-path-row" title={floor.dirPath}>
											<bdi className="orq-item-path-text">{floor.dirPath}</bdi>
											<button
												type="button"
												className="card-mini-btn"
												aria-label={
													isCopied
														? `Caminho de ${floor.name} copiado`
														: `Copiar caminho de ${floor.name}`
												}
												title={isCopied ? "Copiado" : "Copiar caminho"}
												onClick={() => void handleCopyPath(floor)}
											>
												{isCopied ? (
													<Check size={12} aria-hidden="true" />
												) : (
													<Copy size={12} aria-hidden="true" />
												)}
											</button>
										</div>
									</div>
								</div>

								<div className="orq-item-actions">
									<ChoiceField
										className="orq-select orq-select-compact"
										aria-label={`Status do andar ${floor.name}`}
										value={floor.statusState}
										onChange={(e) =>
											vm.updateFloorStatus({
												floorId: floor.id,
												statusState: e.target.value as FloorStatusState,
											})
										}
									>
										{FLOOR_STATUS_OPTIONS.map((status) => (
											<option key={status} value={status}>
												{FLOOR_STATUS_LABELS[status]}
											</option>
										))}
									</ChoiceField>

									{workspace.scripts?.run && (
										<button
											type="button"
											className="icon-btn"
											title={`Executar: ${workspace.scripts.run}`}
											aria-label={`Executar no andar ${floor.name}`}
											disabled={busy}
											onClick={() => {
												const nodeId = vm.runFloor(floor.id);
												if (nodeId) onRunCard?.(nodeId);
											}}
										>
											<Play size={15} aria-hidden="true" />
										</button>
									)}

									{floor.unloaded ? (
										<button
											type="button"
											className="icon-btn"
											title="Reativar andar"
											aria-label={`Reativar andar ${floor.name}`}
											disabled={busy}
											onClick={() => vm.loadFloor(floor.id)}
										>
											<Power size={15} aria-hidden="true" />
										</button>
									) : (
										<button
											type="button"
											className="icon-btn"
											title="Descarregar processos do andar (economizar RAM)"
											aria-label={`Descarregar andar ${floor.name}`}
											disabled={busy}
											onClick={() => {
												if (nodeCount > 0) {
													setConfirmDeleteId(null);
													setConfirmUnloadId(isConfirmingUnload ? null : floor.id);
												} else {
													void vm.unloadFloor(floor.id);
												}
											}}
										>
											<PowerOff size={15} aria-hidden="true" />
										</button>
									)}

									{!ground && floor.isWorktree && (
										<button
											type="button"
											className="icon-btn"
											title="Integrar (Land) worktree"
											aria-label={`Integrar andar ${floor.name}`}
											disabled={busy}
											onClick={() => {
												setShowCreate(false);
												setConfirmDeleteId(null);
												setConfirmUnloadId(null);
												setLandTarget(floor);
												setLandAsPr(false);
												setPrTitle(floor.name);
												setPrBody("");
												setIntoBranch("");
												setDeleteBranchOnLand(false);
												setKeepFloorOnLand(false);
											}}
										>
											<GitMerge size={15} aria-hidden="true" />
										</button>
									)}

									{!ground && (
										<>
											<span className="orq-action-divider" aria-hidden="true" />
											<button
												type="button"
												className="icon-btn danger"
												title="Excluir andar"
												aria-label={`Excluir andar ${floor.name}`}
												disabled={busy}
												onClick={() => {
													setConfirmUnloadId(null);
													setConfirmDeleteId(isConfirmingDelete ? null : floor.id);
													setKeepBranch(false);
													setKeepFolder(false);
												}}
											>
												<Trash2 size={15} aria-hidden="true" />
											</button>
										</>
									)}
								</div>
							</div>

							{(floor.statusText || floor.progress) && (
								<div className="orq-item-meta">
									<span>{floor.statusText}</span>
									{floor.progress && (
										<span className="orq-badge orq-badge-blue orq-badge-mono">
											{floor.progress}
										</span>
									)}
								</div>
							)}

							{isConfirmingUnload && (
								<div
									className="orq-confirm-bar is-warn"
									role="region"
									aria-label={`Confirmar descarga de ${floor.name}`}
								>
									<span>
										Descarregar <strong>{floor.name}</strong>? Os processos dos{" "}
										{plural(nodeCount, "card", "cards")} deste andar serão encerrados para liberar
										RAM.
									</span>
									<div className="orq-confirm-actions">
										<button
											type="button"
											className="btn btn-sm"
											autoFocus
											onClick={() => setConfirmUnloadId(null)}
										>
											Cancelar
										</button>
										<button
											type="button"
											className="btn btn-sm accent"
											aria-disabled={busy}
											onClick={async () => {
												if (busy) return;
												const ok = await vm.unloadFloor(floor.id);
												if (ok) setConfirmUnloadId(null);
											}}
										>
											{busy ? "Descarregando…" : "Descarregar"}
										</button>
									</div>
								</div>
							)}

							{isConfirmingDelete && (
								<div
									className="orq-confirm-bar"
									role="region"
									aria-label={`Confirmar exclusão de ${floor.name}`}
								>
									<div className="orq-checkbox-list">
										<strong>
											Excluir andar “{floor.name}” ({plural(nodeCount, "card", "cards")})?
										</strong>
										<div className="orq-checkbox-row-wrap">
											<label className="orq-checkbox-label">
												<input
													type="checkbox"
													checked={keepBranch}
													onChange={(e) => setKeepBranch(e.target.checked)}
												/>
												Manter branch Git
											</label>
											<label className="orq-checkbox-label">
												<input
													type="checkbox"
													checked={keepFolder}
													onChange={(e) => setKeepFolder(e.target.checked)}
												/>
												Manter pasta no disco
											</label>
										</div>
									</div>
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
											aria-disabled={busy}
											onClick={async () => {
												if (busy) return;
												const ok = await vm.deleteFloor({
													floorId: floor.id,
													keepBranch,
													keepFolder,
												});
												if (ok) setConfirmDeleteId(null);
											}}
										>
											{busy ? "Removendo…" : "Confirmar exclusão"}
										</button>
									</div>
								</div>
							)}
						</article>
					);
				})}
			</div>
		</ModalDialog>
	);
}
