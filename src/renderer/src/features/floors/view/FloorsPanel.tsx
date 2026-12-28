import {
	Check,
	GitBranch,
	GitMerge,
	Layers,
	Plus,
	Trash2,
	X,
} from "lucide-react";
import { useEffect, useState } from "react";
import type { Floor, FloorStatusState, Workspace } from "../../../../../shared/types.ts";
import {
	FLOOR_STATUS_COLORS,
	FLOOR_STATUS_LABELS,
	FLOOR_STATUS_OPTIONS,
	isGroundFloor,
} from "../model/IFloorDataSource.ts";
import type { IFloorUseCases } from "../usecase/IFloorUseCases.ts";
import { useFloorsViewModel } from "../viewmodel/useFloorsViewModel.ts";

export interface FloorsPanelProps {
	open: boolean;
	workspace: Workspace;
	onClose: () => void;
	onWorkspaceChange: (nextWorkspace: Workspace) => void;
	useCases?: IFloorUseCases;
}

export function FloorsPanel({
	open,
	workspace,
	onClose,
	onWorkspaceChange,
	useCases,
}: FloorsPanelProps) {
	const vm = useFloorsViewModel({ workspace, onWorkspaceChange }, useCases);
	const [showCreate, setShowCreate] = useState(false);
	const [name, setName] = useState("");
	const [branch, setBranch] = useState("");
	const [noGit, setNoGit] = useState(false);
	const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
	const [keepBranch, setKeepBranch] = useState(false);
	const [landTarget, setLandTarget] = useState<Floor | null>(null);
	const [intoBranch, setIntoBranch] = useState("");
	const [deleteBranchOnLand, setDeleteBranchOnLand] = useState(false);

	useEffect(() => {
		if (!open) return;
		const onKey = (e: KeyboardEvent) => {
			if (e.key === "Escape") onClose();
		};
		window.addEventListener("keydown", onKey);
		return () => window.removeEventListener("keydown", onKey);
	}, [open, onClose]);

	if (!open) return null;

	const handleCreateSubmit = async (e: React.FormEvent) => {
		e.preventDefault();
		const created = await vm.createFloor({
			name,
			branch: noGit ? undefined : branch,
			noGit,
		});
		if (created) {
			setName("");
			setBranch("");
			setNoGit(false);
			setShowCreate(false);
		}
	};

	const handleConfirmLand = async (e: React.FormEvent) => {
		e.preventDefault();
		if (!landTarget) return;
		const ok = await vm.landFloor({
			floorId: landTarget.id,
			intoBranch: intoBranch.trim() || undefined,
			deleteBranch: deleteBranchOnLand,
		});
		if (ok) {
			setLandTarget(null);
			setIntoBranch("");
			setDeleteBranchOnLand(false);
		}
	};

	return (
		<div
			className="modal-backdrop"
			role="dialog"
			aria-modal="true"
			aria-label={`Floors de ${workspace.name}`}
			onClick={onClose}
		>
			<div
				className="modal-card"
				style={{
					maxWidth: 640,
					background: "#1c1c1c",
					borderColor: "var(--border-strong)",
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
						<Layers size={16} style={{ color: "#3b82f6" }} />
						<div>
							<h3 style={{ margin: 0, fontSize: 15 }}>Floors &amp; Worktrees</h3>
							<div style={{ fontSize: 11.5, color: "var(--text-muted)" }}>
								{workspace.name} · {vm.floors.length} andar(es)
							</div>
						</div>
					</div>

					<div style={{ display: "flex", alignItems: "center", gap: 6 }}>
						<button
							type="button"
							className="btn accent"
							onClick={() => {
								vm.clearFeedback();
								setShowCreate((v) => !v);
							}}
						>
							<Plus size={14} />
							Novo floor
						</button>
						<button
							type="button"
							className="icon-btn"
							aria-label="Fechar painel de floors"
							onClick={onClose}
						>
							<X size={15} />
						</button>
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

				{showCreate && (
					<form
						onSubmit={(e) => void handleCreateSubmit(e)}
						style={{
							padding: 12,
							borderRadius: 10,
							background: "#232323",
							border: "1px solid var(--border-subtle)",
						}}
					>
						<div className="field">
							<label htmlFor="floor-name-input">Nome do floor</label>
							<input
								id="floor-name-input"
								type="text"
								className="text-input"
								placeholder="ex.: feat-auth, hotfix-pty..."
								value={name}
								autoFocus
								onChange={(e) => setName(e.target.value)}
							/>
						</div>

						{!noGit && (
							<div className="field">
								<label htmlFor="floor-branch-input">Branch Git (opcional)</label>
								<input
									id="floor-branch-input"
									type="text"
									className="text-input"
									placeholder="Padrão automático baseado no nome"
									value={branch}
									onChange={(e) => setBranch(e.target.value)}
								/>
							</div>
						)}

						<label
							style={{
								display: "inline-flex",
								alignItems: "center",
								gap: 8,
								fontSize: 12,
								color: "var(--text-secondary)",
								cursor: "pointer",
							}}
						>
							<input
								type="checkbox"
								checked={noGit}
								onChange={(e) => setNoGit(e.target.checked)}
							/>
							Criar sem git worktree (apenas camada visual no mesmo diretório)
						</label>

						<div className="modal-actions" style={{ marginTop: 12 }}>
							<button type="button" className="btn" onClick={() => setShowCreate(false)}>
								Cancelar
							</button>
							<button type="submit" className="btn accent" disabled={vm.creating}>
								{vm.creating ? "Criando..." : "Criar floor"}
							</button>
						</div>
					</form>
				)}

				{landTarget && (
					<form
						onSubmit={(e) => void handleConfirmLand(e)}
						style={{
							padding: 12,
							borderRadius: 10,
							background: "#232323",
							border: "1px solid rgba(59, 130, 246, 0.45)",
						}}
					>
						<div style={{ fontWeight: 600, fontSize: 13, marginBottom: 8 }}>
							Integrar (Land) floor “{landTarget.name}”
						</div>
						<div className="field">
							<label htmlFor="floor-into-branch">Branch de destino (opcional)</label>
							<input
								id="floor-into-branch"
								type="text"
								className="text-input"
								placeholder="ex.: develop (vazio usa a branch atual do Ground)"
								value={intoBranch}
								onChange={(e) => setIntoBranch(e.target.value)}
							/>
						</div>
						<label
							style={{
								display: "inline-flex",
								alignItems: "center",
								gap: 8,
								fontSize: 12,
								color: "var(--text-secondary)",
								cursor: "pointer",
							}}
						>
							<input
								type="checkbox"
								checked={deleteBranchOnLand}
								onChange={(e) => setDeleteBranchOnLand(e.target.checked)}
							/>
							Remover branch após integrar
						</label>
						<div className="modal-actions" style={{ marginTop: 12 }}>
							<button type="button" className="btn" onClick={() => setLandTarget(null)}>
								Cancelar
							</button>
							<button
								type="submit"
								className="btn accent"
								disabled={vm.busyFloorId === landTarget.id}
							>
								<GitMerge size={14} />
								{vm.busyFloorId === landTarget.id ? "Integrando..." : "Confirmar Land"}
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
						paddingRight: 2,
					}}
				>
					{vm.floors.map((floor) => {
						const active = floor.id === workspace.activeFloorId;
						const ground = isGroundFloor(floor);
						const busy = vm.busyFloorId === floor.id;
						const nodeCount = workspace.nodes.filter(
							(n) => (n.floorId ?? "floor-ground") === floor.id,
						).length;
						const statusColor = FLOOR_STATUS_COLORS[floor.statusState];

						return (
							<div
								key={floor.id}
								style={{
									padding: 12,
									borderRadius: 10,
									background: active ? "#262626" : "#171717",
									border: active
										? "1px solid rgba(59, 130, 246, 0.55)"
										: "1px solid var(--border-subtle)",
									display: "flex",
									flexDirection: "column",
									gap: 8,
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
									<button
										type="button"
										onClick={() => vm.switchFloor(floor.id)}
										style={{
											flex: 1,
											textAlign: "left",
											background: "transparent",
											border: "none",
											padding: 0,
											display: "flex",
											flexDirection: "column",
											gap: 3,
										}}
									>
										<div style={{ display: "flex", alignItems: "center", gap: 8 }}>
											<span
												style={{
													width: 8,
													height: 8,
													borderRadius: "50%",
													background: statusColor,
													flexShrink: 0,
												}}
											/>
											<span style={{ fontWeight: 600, fontSize: 13.5, color: "#ececec" }}>
												{floor.name}
											</span>
											{ground && <span className="card-status-chip">Ground</span>}
											{active && (
												<span
													className="card-status-chip"
													style={{
														background: "rgba(59, 130, 246, 0.18)",
														color: "#93c5fd",
													}}
												>
													<Check size={10} style={{ marginRight: 3 }} />
													Ativo
												</span>
											)}
											<span className="card-status-chip">{nodeCount} card(s)</span>
										</div>

										<div
											style={{
												display: "flex",
												alignItems: "center",
												gap: 10,
												fontSize: 11.5,
												color: "var(--text-muted)",
												fontFamily: "var(--font-mono)",
											}}
										>
											{floor.branch && (
												<span style={{ display: "inline-flex", alignItems: "center", gap: 4 }}>
													<GitBranch size={11} />
													{floor.branch}
												</span>
											)}
											<span
												style={{
													overflow: "hidden",
													textOverflow: "ellipsis",
													whiteSpace: "nowrap",
												}}
											>
												{floor.dirPath}
											</span>
										</div>
									</button>

									<div style={{ display: "flex", alignItems: "center", gap: 4 }}>
										<select
											aria-label={`Status do floor ${floor.name}`}
											value={floor.statusState}
											onChange={(e) =>
												vm.updateFloorStatus({
													floorId: floor.id,
													statusState: e.target.value as FloorStatusState,
												})
											}
											style={{
												height: 28,
												borderRadius: 6,
												border: "1px solid var(--border-strong)",
												background: "#171717",
												color: "#ececec",
												fontSize: 11.5,
												padding: "0 6px",
											}}
										>
											{FLOOR_STATUS_OPTIONS.map((status) => (
												<option key={status} value={status}>
													{FLOOR_STATUS_LABELS[status]}
												</option>
											))}
										</select>

										{!ground && floor.isWorktree && (
											<button
												type="button"
												className="icon-btn"
												title="Integrar (Land) worktree"
												aria-label={`Integrar floor ${floor.name}`}
												disabled={busy}
												onClick={() => {
													setLandTarget(floor);
													setIntoBranch("");
													setDeleteBranchOnLand(false);
												}}
											>
												<GitMerge size={14} />
											</button>
										)}

										{!ground && (
											<button
												type="button"
												className="icon-btn danger"
												title="Excluir floor"
												aria-label={`Excluir floor ${floor.name}`}
												disabled={busy}
												onClick={() => {
													setConfirmDeleteId(confirmDeleteId === floor.id ? null : floor.id);
													setKeepBranch(false);
												}}
											>
												<Trash2 size={14} />
											</button>
										)}
									</div>
								</div>

								{(floor.statusText || floor.progress) && (
									<div
										style={{
											fontSize: 11.5,
											color: "var(--text-secondary)",
											display: "flex",
											justifyContent: "space-between",
											gap: 8,
										}}
									>
										<span>{floor.statusText}</span>
										{floor.progress && (
											<span style={{ fontFamily: "var(--font-mono)", color: "#93c5fd" }}>
												{floor.progress}
											</span>
										)}
									</div>
								)}

								{confirmDeleteId === floor.id && !ground && (
									<div
										style={{
											display: "flex",
											alignItems: "center",
											justifyContent: "space-between",
											gap: 8,
											padding: "8px 10px",
											borderRadius: 8,
											background: "rgba(248, 113, 113, 0.1)",
											border: "1px solid rgba(248, 113, 113, 0.35)",
										}}
									>
										<label
											style={{
												display: "inline-flex",
												alignItems: "center",
												gap: 6,
												fontSize: 11.5,
												color: "#fecaca",
											}}
										>
											<input
												type="checkbox"
												checked={keepBranch}
												onChange={(e) => setKeepBranch(e.target.checked)}
											/>
											Manter branch Git
										</label>
										<div style={{ display: "flex", gap: 6 }}>
											<button
												type="button"
												className="btn"
												style={{ height: 26, fontSize: 11.5 }}
												onClick={() => setConfirmDeleteId(null)}
											>
												Cancelar
											</button>
											<button
												type="button"
												className="btn danger"
												style={{ height: 26, fontSize: 11.5 }}
												disabled={busy}
												onClick={async () => {
													const ok = await vm.deleteFloor({
														floorId: floor.id,
														keepBranch,
													});
													if (ok) setConfirmDeleteId(null);
												}}
											>
												{busy ? "Removendo..." : "Confirmar"}
											</button>
										</div>
									</div>
								)}
							</div>
						);
					})}
				</div>
			</div>
		</div>
	);
}
