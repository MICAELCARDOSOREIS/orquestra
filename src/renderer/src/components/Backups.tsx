import { ChoiceField } from "./ChoiceField.tsx";
import { useCallback, useEffect, useState } from "react";
import {
	AlertTriangle,
	Archive,
	CheckCircle2,
	Clock,
	Database,
	FolderOpen,
	Globe,
	HardDrive,
	RefreshCw,
	RotateCcw,
	ShieldCheck,
	Trash2,
} from "lucide-react";
import type { OrquestraApi } from "../../../shared/types.ts";
import { plural } from "../shared/ui-format.ts";
import "./Backups.css";

type BackupsBridge = OrquestraApi["backups"];
type InfoState = Awaited<ReturnType<BackupsBridge["info"]>>;
type BackupItem = Awaited<ReturnType<BackupsBridge["list"]>>[number];
type PortalItem = Awaited<ReturnType<BackupsBridge["listPortals"]>>[number];
type FolderTarget = Parameters<BackupsBridge["openFolder"]>[0];
type PortalMode = Parameters<BackupsBridge["clearPortal"]>[1];

function getBackupsBridge(): BackupsBridge | undefined {
	return typeof window !== "undefined" ? window.orquestra?.backups : undefined;
}

function formatBytes(bytes: number): string {
	if (!Number.isFinite(bytes) || bytes <= 0) return "0 B";
	if (bytes < 1024) return `${bytes} B`;
	const kb = bytes / 1024;
	if (kb < 1024) return `${kb.toFixed(kb >= 100 ? 0 : 1)} KB`;
	const mb = kb / 1024;
	if (mb < 1024) return `${mb.toFixed(mb >= 100 ? 0 : 1)} MB`;
	return `${(mb / 1024).toFixed(2)} GB`;
}

function formatDate(iso: string): string {
	const d = new Date(iso);
	if (Number.isNaN(d.getTime())) return iso;
	return d.toLocaleString("pt-BR", {
		dateStyle: "short",
		timeStyle: "medium",
	});
}

function reasonLabel(reason: BackupItem["reason"]): string {
	if (reason === "auto") return "Automático";
	if (reason === "pre-restaura") return "Pré-restauração";
	return "Manual";
}

function reasonBadgeClass(reason: BackupItem["reason"]): string {
	if (reason === "auto") return "backups-badge backups-badge-auto";
	if (reason === "pre-restaura") return "backups-badge backups-badge-pre";
	return "backups-badge backups-badge-manual";
}

export function Backups() {
	const bridge = getBackupsBridge();
	const [info, setInfo] = useState<InfoState | null>(null);
	const [items, setItems] = useState<BackupItem[]>([]);
	const [portals, setPortals] = useState<PortalItem[]>([]);
	const [loading, setLoading] = useState(true);
	const [busy, setBusy] = useState(false);
	const [loadError, setLoadError] = useState<string | null>(null);
	const [feedback, setFeedback] = useState<{ kind: "ok" | "error"; text: string } | null>(null);

	const [confirmRestoreId, setConfirmRestoreId] = useState<string | null>(null);
	const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
	const [confirmPortal, setConfirmPortal] = useState<{
		partition: string;
		mode: "data" | "remove-orphan";
	} | null>(null);

	const reload = useCallback(async () => {
		if (!bridge) {
			setLoading(false);
			setLoadError("Ponte de backups ainda não está conectada no preload.");
			return;
		}
		setLoadError(null);
		try {
			const [nextInfo, nextItems, nextPortals] = await Promise.all([
				bridge.info(),
				bridge.list(),
				bridge.listPortals(),
			]);
			setInfo(nextInfo);
			setItems(nextItems);
			setPortals(nextPortals);
		} catch (err) {
			setLoadError(err instanceof Error ? err.message : "Erro ao carregar dados e backups.");
		} finally {
			setLoading(false);
		}
	}, [bridge]);

	useEffect(() => {
		void reload();
	}, [reload]);

	const hasInlineConfirm = Boolean(confirmRestoreId || confirmDeleteId || confirmPortal);

	useEffect(() => {
		if (!hasInlineConfirm) return;
		const onKeyDown = (ev: KeyboardEvent) => {
			if (ev.key !== "Escape") return;
			ev.preventDefault();
			ev.stopPropagation();
			ev.stopImmediatePropagation();
			setConfirmRestoreId(null);
			setConfirmDeleteId(null);
			setConfirmPortal(null);
		};
		window.addEventListener("keydown", onKeyDown, true);
		return () => window.removeEventListener("keydown", onKeyDown, true);
	}, [hasInlineConfirm]);

	const handleCreate = async () => {
		if (!bridge) return;
		setBusy(true);
		setFeedback(null);
		try {
			const res = await bridge.create();
			if (res.ok) {
				setFeedback({
					kind: "ok",
					text: `Backup manual criado (${formatBytes(res.entry.sizeBytes)}).`,
				});
				await reload();
			} else {
				setFeedback({ kind: "error", text: res.error });
			}
		} finally {
			setBusy(false);
		}
	};

	const handleRestore = async (id: string) => {
		if (!bridge) return;
		setBusy(true);
		setFeedback(null);
		try {
			const res = await bridge.restore(id);
			if (res.ok) {
				setConfirmRestoreId(null);
				setFeedback({
					kind: "ok",
					text: `Backup restaurado. Estado anterior salvo como pré-restauração (${res.preBackup.fileName}).`,
				});
				await reload();
			} else {
				setFeedback({ kind: "error", text: res.error });
			}
		} finally {
			setBusy(false);
		}
	};

	const handleDelete = async (id: string) => {
		if (!bridge) return;
		setBusy(true);
		setFeedback(null);
		try {
			const res = await bridge.remove(id);
			if (res.ok) {
				setConfirmDeleteId(null);
				setFeedback({ kind: "ok", text: "Backup excluído." });
				await reload();
			} else {
				setFeedback({ kind: "error", text: res.error });
			}
		} finally {
			setBusy(false);
		}
	};

	const handleOpenFolder = async (target: FolderTarget) => {
		if (!bridge) return;
		setFeedback(null);
		const res = await bridge.openFolder(target);
		if (!res.ok) {
			setFeedback({ kind: "error", text: res.error ?? "Não foi possível abrir a pasta." });
		}
	};

	const handleUpdateSettings = async (
		patch: Partial<Pick<InfoState["settings"], "autoEnabled" | "intervalMinutes" | "maxAutoBackups">>,
	) => {
		if (!bridge) return;
		setBusy(true);
		setFeedback(null);
		try {
			const res = await bridge.updateSettings(patch);
			if (res.ok) {
				setInfo((prev) => (prev ? { ...prev, settings: res.settings } : prev));
				setFeedback({ kind: "ok", text: "Preferências de backup automático atualizadas." });
			} else {
				setFeedback({ kind: "error", text: res.error });
			}
		} finally {
			setBusy(false);
		}
	};

	const handleClearPortal = async (partition: string, mode: PortalMode) => {
		if (!bridge) return;
		setBusy(true);
		setFeedback(null);
		try {
			const res = await bridge.clearPortal(partition, mode);
			if (res.ok) {
				setConfirmPortal(null);
				const label =
					mode === "cache"
						? "Cache do portal limpo."
						: mode === "data"
							? "Dados e sessão do portal limpos."
							: "Pasta órfã removida.";
				setFeedback({ kind: "ok", text: label });
				await reload();
			} else {
				setFeedback({ kind: "error", text: res.error });
			}
		} finally {
			setBusy(false);
		}
	};

	const handleClearAllCaches = async () => {
		if (!bridge) return;
		setBusy(true);
		setFeedback(null);
		try {
			const res = await bridge.clearAllPortalCaches();
			if (res.ok) {
				setFeedback({
					kind: "ok",
					text: `Cache limpo em ${plural(res.cleared, "partição de portal", "partições de portal")}.`,
				});
				await reload();
			} else {
				setFeedback({ kind: "error", text: res.error });
			}
		} finally {
			setBusy(false);
		}
	};

	return (
		<section className="backups-panel" aria-label="Dados e backups locais">
			<header className="backups-header">
				<div className="backups-header-title">
					<Database size={20} aria-hidden="true" />
					<div>
						<h4 style={{ margin: 0, fontSize: 16, fontWeight: 600, letterSpacing: "-0.01em" }}>
							Dados e Backups
						</h4>
						<p>Localização dos arquivos, backups restauráveis e armazenamento dos portais.</p>
					</div>
				</div>
				<div className="backups-header-actions">
					<button
						type="button"
						className="backups-btn"
						onClick={() => void reload()}
						disabled={busy || loading || !bridge}
					>
						<RefreshCw size={14} className={loading ? "backups-spin" : undefined} aria-hidden="true" />
						Atualizar
					</button>
					<button
						type="button"
						className="backups-btn backups-btn-primary"
						onClick={() => void handleCreate()}
						disabled={busy || !bridge}
					>
						<Archive size={14} aria-hidden="true" />
						Criar backup agora
					</button>
				</div>
			</header>

			{feedback && (
				<div
					className={
						feedback.kind === "ok"
							? "backups-feedback backups-feedback-ok"
							: "backups-feedback backups-feedback-error"
					}
					role={feedback.kind === "ok" ? "status" : "alert"}
				>
					{feedback.kind === "ok" ? (
						<CheckCircle2 size={15} aria-hidden="true" />
					) : (
						<AlertTriangle size={15} aria-hidden="true" />
					)}
					<span>{feedback.text}</span>
				</div>
			)}

			{loadError && (
				<div className="backups-feedback backups-feedback-error" role="alert">
					<AlertTriangle size={15} aria-hidden="true" />
					<span>{loadError}</span>
					{bridge && (
						<button type="button" className="backups-btn backups-btn-sm" onClick={() => void reload()}>
							Tentar novamente
						</button>
					)}
				</div>
			)}

			{info && (
				<div className="backups-card">
					<h3 className="backups-card-title">
						<HardDrive size={15} aria-hidden="true" />
						Localização dos dados
					</h3>
					<div className="backups-paths-grid">
						<div className="backups-path-row">
							<span className="backups-path-label">Estado atual</span>
							<span className="backups-path-value" title={info.stateFile}>
								{info.stateFile}
							</span>
							<span className="backups-size-pill">{formatBytes(info.stateSizeBytes)}</span>
							<button
								type="button"
								className="backups-btn backups-btn-sm"
								onClick={() => void handleOpenFolder("data")}
								aria-label="Abrir pasta de dados do aplicativo"
							>
								<FolderOpen size={13} aria-hidden="true" />
								Abrir pasta
							</button>
						</div>

						<div className="backups-path-row">
							<span className="backups-path-label">Backups locais</span>
							<span className="backups-path-value" title={info.backupsDir}>
								{info.backupsDir}
							</span>
							<span className="backups-size-pill">
								{info.backupsCount} · {formatBytes(info.backupsTotalBytes)}
							</span>
							<button
								type="button"
								className="backups-btn backups-btn-sm"
								onClick={() => void handleOpenFolder("backups")}
								aria-label="Abrir pasta de backups"
							>
								<FolderOpen size={13} aria-hidden="true" />
								Abrir pasta
							</button>
						</div>

						<div className="backups-path-row">
							<span className="backups-path-label">Partições dos portais</span>
							<span className="backups-path-value" title={info.partitionsDir}>
								{info.partitionsDir}
							</span>
							<span className="backups-size-pill">{formatBytes(info.portalsTotalBytes)}</span>
							<button
								type="button"
								className="backups-btn backups-btn-sm"
								onClick={() => void handleOpenFolder("portals")}
								aria-label="Abrir pasta de armazenamento dos portais"
							>
								<FolderOpen size={13} aria-hidden="true" />
								Abrir pasta
							</button>
						</div>
					</div>
				</div>
			)}

			{info && (
				<div className="backups-card">
					<div className="backups-card-head">
						<h3 className="backups-card-title">
							<ShieldCheck size={15} aria-hidden="true" />
							Backup automático
						</h3>
						{info.settings.lastAutoBackupAt && (
							<span className="backups-muted">
								<Clock size={12} style={{ verticalAlign: "-2px", marginRight: 4 }} aria-hidden="true" />
								Último automático: {formatDate(info.settings.lastAutoBackupAt)}
							</span>
						)}
					</div>
					<div className="backups-settings-row">
						<label className="backups-toggle">
							<input
								type="checkbox"
								checked={info.settings.autoEnabled}
								disabled={busy}
								onChange={(ev) => void handleUpdateSettings({ autoEnabled: ev.target.checked })}
							/>
							Ativar backups automáticos
						</label>

						<label className="backups-field">
							Intervalo
							<ChoiceField
								className="backups-select"
								value={info.settings.intervalMinutes}
								disabled={busy || !info.settings.autoEnabled}
								onChange={(ev) =>
									void handleUpdateSettings({ intervalMinutes: Number(ev.target.value) })
								}
							>
								<option value={15}>15 min</option>
								<option value={30}>30 min</option>
								<option value={60}>1 hora</option>
								<option value={120}>2 horas</option>
								<option value={360}>6 horas</option>
							</ChoiceField>
						</label>

						<label className="backups-field">
							Manter últimos
							<ChoiceField
								className="backups-select"
								value={info.settings.maxAutoBackups}
								disabled={busy || !info.settings.autoEnabled}
								onChange={(ev) =>
									void handleUpdateSettings({ maxAutoBackups: Number(ev.target.value) })
								}
							>
								<option value={10}>10</option>
								<option value={20}>20</option>
								<option value={50}>50</option>
							</ChoiceField>
						</label>
					</div>
				</div>
			)}

			<div className="backups-card">
				<div className="backups-card-head">
					<h3 className="backups-card-title">
						<Archive size={15} aria-hidden="true" />
						Backups disponíveis ({items.length})
					</h3>
					<span className="backups-muted">
						Toda restauração cria antes um backup automático de segurança.
					</span>
				</div>

				{loading ? (
					<div className="backups-empty">Carregando backups...</div>
				) : items.length === 0 ? (
					<div className="backups-empty">
						Nenhum backup encontrado ainda. Clique em &ldquo;Criar backup agora&rdquo; para salvar um
						ponto de restauração.
					</div>
				) : (
					<div className="backups-list">
						{items.map((item) => {
							const isConfirmingRestore = confirmRestoreId === item.id;
							const isConfirmingDelete = confirmDeleteId === item.id;
							return (
								<div key={item.id} className="backups-item">
									<div className="backups-item-main">
										<div className="backups-item-top">
											<span className="backups-item-date">{formatDate(item.createdAt)}</span>
											<span className={reasonBadgeClass(item.reason)}>
												{reasonLabel(item.reason)}
											</span>
											<span className="backups-size-pill">{formatBytes(item.sizeBytes)}</span>
										</div>
										<div className="backups-item-meta">
											<span>
												{plural(item.spaceCount, "espaço", "espaços")} ·{" "}
												{plural(item.workspaceCount, "workspace", "workspaces")} ·{" "}
												{plural(item.nodeCount, "card", "cards")}
											</span>
											<span className="backups-item-url" title={item.fileName}>
												{item.fileName}
											</span>
										</div>
									</div>

									<div className="backups-item-actions">
										<button
											type="button"
											className="backups-btn backups-btn-sm"
											disabled={busy}
											onClick={() => {
												setConfirmDeleteId(null);
												setConfirmRestoreId(isConfirmingRestore ? null : item.id);
											}}
										>
											<RotateCcw size={13} aria-hidden="true" />
											Restaurar
										</button>
										<button
											type="button"
											className="backups-btn backups-btn-sm backups-btn-danger"
											disabled={busy}
											aria-label={`Excluir backup de ${formatDate(item.createdAt)}`}
											onClick={() => {
												setConfirmRestoreId(null);
												setConfirmDeleteId(isConfirmingDelete ? null : item.id);
											}}
										>
											<Trash2 size={13} aria-hidden="true" />
											Excluir
										</button>
									</div>

									{isConfirmingRestore && (
										<div className="backups-confirm" role="region" aria-label="Confirmar restauração">
											<div className="backups-confirm-text">
												<AlertTriangle size={15} aria-hidden="true" />
												<span>
													Restaurar este backup de <strong>{formatDate(item.createdAt)}</strong>? O
													estado atual será salvo automaticamente como{" "}
													<strong>pré-restauração</strong> antes de aplicar as alterações.
												</span>
											</div>
											<div className="backups-confirm-actions">
												<button
													type="button"
													className="backups-btn backups-btn-sm"
													autoFocus
													disabled={busy}
													onClick={() => setConfirmRestoreId(null)}
												>
													Cancelar
												</button>
												<button
													type="button"
													className="backups-btn backups-btn-sm backups-btn-primary"
													disabled={busy}
													onClick={() => void handleRestore(item.id)}
												>
													Confirmar restauração
												</button>
											</div>
										</div>
									)}

									{isConfirmingDelete && (
										<div
											className="backups-confirm backups-confirm-danger"
											role="region"
											aria-label="Confirmar exclusão de backup"
										>
											<div className="backups-confirm-text">
												<AlertTriangle size={15} aria-hidden="true" />
												<span>Excluir permanentemente o backup {item.fileName}?</span>
											</div>
											<div className="backups-confirm-actions">
												<button
													type="button"
													className="backups-btn backups-btn-sm"
													autoFocus
													disabled={busy}
													onClick={() => setConfirmDeleteId(null)}
												>
													Cancelar
												</button>
												<button
													type="button"
													className="backups-btn backups-btn-sm backups-btn-danger"
													disabled={busy}
													onClick={() => void handleDelete(item.id)}
												>
													Confirmar exclusão
												</button>
											</div>
										</div>
									)}
								</div>
							);
						})}
					</div>
				)}
			</div>

			<div className="backups-card">
				<div className="backups-card-head">
					<h3 className="backups-card-title">
						<Globe size={15} aria-hidden="true" />
						Armazenamento dos portais ({portals.length})
					</h3>
					<button
						type="button"
						className="backups-btn backups-btn-sm"
						disabled={busy || !bridge || portals.length === 0}
						onClick={() => void handleClearAllCaches()}
					>
						Limpar cache de todos
					</button>
				</div>

				{loading ? (
					<div className="backups-empty">Analisando partições dos portais...</div>
				) : portals.length === 0 ? (
					<div className="backups-empty">Nenhum portal ou partição persistida encontrada.</div>
				) : (
					<div className="backups-list">
						{portals.map((portal) => {
							const isConfirming =
								confirmPortal?.partition === portal.partition ? confirmPortal.mode : null;
							const title =
								portal.portalNames.length > 0
									? portal.portalNames.join(", ")
									: `Partição órfã (${portal.folderName})`;
							return (
								<div key={portal.partition} className="backups-item">
									<div className="backups-item-main">
										<div className="backups-item-top">
											<span className="backups-item-date">{title}</span>
											{portal.orphaned && (
												<span className="backups-badge backups-badge-orphan">Órfã</span>
											)}
											<span className="backups-size-pill">{formatBytes(portal.sizeBytes)}</span>
										</div>
										<div className="backups-item-meta">
											<span className="backups-item-url" title={portal.partition}>
												{portal.partition}
											</span>
											{portal.urls.length > 0 && (
												<span className="backups-item-url" title={portal.urls.join(", ")}>
													{portal.urls[0]}
												</span>
											)}
										</div>
									</div>

									<div className="backups-item-actions">
										<button
											type="button"
											className="backups-btn backups-btn-sm"
											disabled={busy}
											onClick={() => void handleClearPortal(portal.partition, "cache")}
										>
											Limpar cache
										</button>
										<button
											type="button"
											className="backups-btn backups-btn-sm backups-btn-danger"
											disabled={busy}
											onClick={() =>
												setConfirmPortal(
													isConfirming === "data"
														? null
														: { partition: portal.partition, mode: "data" },
												)
											}
										>
											Limpar dados
										</button>
										{portal.orphaned && (
											<button
												type="button"
												className="backups-btn backups-btn-sm backups-btn-danger"
												disabled={busy}
												onClick={() =>
													setConfirmPortal(
														isConfirming === "remove-orphan"
															? null
															: { partition: portal.partition, mode: "remove-orphan" },
													)
												}
											>
												<Trash2 size={13} aria-hidden="true" />
												Remover pasta
											</button>
										)}
									</div>

									{isConfirming && (
										<div
											className="backups-confirm backups-confirm-danger"
											role="region"
											aria-label="Confirmar limpeza de portal"
										>
											<div className="backups-confirm-text">
												<AlertTriangle size={15} aria-hidden="true" />
												<span>
													{isConfirming === "data"
														? "Limpar cookies, localStorage e sessão deste portal? Você precisará fazer login novamente."
														: "Remover definitivamente a pasta órfã desta partição do disco?"}
												</span>
											</div>
											<div className="backups-confirm-actions">
												<button
													type="button"
													className="backups-btn backups-btn-sm"
													autoFocus
													disabled={busy}
													onClick={() => setConfirmPortal(null)}
												>
													Cancelar
												</button>
												<button
													type="button"
													className="backups-btn backups-btn-sm backups-btn-danger"
													disabled={busy}
													onClick={() => void handleClearPortal(portal.partition, isConfirming)}
												>
													Confirmar
												</button>
											</div>
										</div>
									)}
								</div>
							);
						})}
					</div>
				)}
			</div>
		</section>
	);
}
