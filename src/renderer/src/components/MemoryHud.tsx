import { useCallback, useEffect, useRef, useState } from "react";
import { Activity, AlertTriangle, RefreshCw, Sparkles, Square, Trash2 } from "lucide-react";
import type { MemoryReclaimOptions, MemorySnapshot } from "../../../shared/types.ts";
import type { ToastItem } from "./ToastHost.tsx";
import "./MemoryHud.css";

function formatMb(mb: number): string {
	if (mb >= 1024) return `${(mb / 1024).toFixed(1)} GiB`;
	return `${Math.round(mb)} MiB`;
}

/** Abaixo disso é só o shell: encerrar não libera nada que se note. */
const HEAVY_TERMINAL_MB = 40;

interface MemoryHudProps {
	onNotify?: (toast: Omit<ToastItem, "id">) => void;
	onSnapshot?: (snapshot: MemorySnapshot) => void;
}

export function MemoryHud({ onNotify, onSnapshot }: MemoryHudProps) {
	const [open, setOpen] = useState(false);
	const [snap, setSnap] = useState<MemorySnapshot | null>(null);
	const [busy, setBusy] = useState(false);
	const [stoppingId, setStoppingId] = useState<string | null>(null);
	const rootRef = useRef<HTMLDivElement | null>(null);
	const onSnapshotRef = useRef(onSnapshot);
	onSnapshotRef.current = onSnapshot;

	const refresh = useCallback(async () => {
		try {
			const next = await window.orquestra.memorySnapshot();
			setSnap(next);
			onSnapshotRef.current?.(next);
		} catch {
			// ignora erro transitório de IPC
		}
	}, []);

	useEffect(() => {
		void refresh();
		const interval = window.setInterval(() => {
			if (!document.hidden) void refresh();
		}, open ? 3000 : 12000);
		return () => window.clearInterval(interval);
	}, [open, refresh]);

	useEffect(() => {
		if (!open) return;
		const onPointerDown = (e: PointerEvent) => {
			if (!rootRef.current?.contains(e.target as Node)) setOpen(false);
		};
		const onKeyDown = (e: KeyboardEvent) => {
			if (e.key === "Escape") setOpen(false);
		};
		window.addEventListener("pointerdown", onPointerDown);
		window.addEventListener("keydown", onKeyDown);
		return () => {
			window.removeEventListener("pointerdown", onPointerDown);
			window.removeEventListener("keydown", onKeyDown);
		};
	}, [open]);

	const runReclaim = async (options: MemoryReclaimOptions, label: string) => {
		setBusy(true);
		try {
			const res = await window.orquestra.memoryReclaim(options);
			await refresh();
			const parts: string[] = [];
			if (res.unloadedPtys > 0) parts.push(`${res.unloadedPtys} terminal(is)`);
			if (res.stoppedLinuxApps > 0) parts.push(`${res.stoppedLinuxApps} app(s) Linux`);
			if (res.unloadedPortals > 0) parts.push(`${res.unloadedPortals} portal(is)`);
			if (res.clearedReplays > 0) parts.push(`${res.clearedReplays} replay(s)`);
			if (res.clearedCaches > 0) parts.push(`${res.clearedCaches} cache(s)`);
			const kept = res.keptBusyPtys > 0 ? ` ${res.keptBusyPtys} terminal(is) ocupado(s) mantido(s).` : "";
			onNotify?.({
				kind: "info",
				message: (parts.length
					? `${label}: ${parts.join(", ")}${res.reclaimedMb > 0 ? ` (~${res.reclaimedMb} MiB liberados)` : ""}.`
					: `${label}: nada pendente para liberar.`) + kept,
			});
		} catch (err) {
			onNotify?.({
				kind: "error",
				message: `Falha ao liberar RAM: ${err instanceof Error ? err.message : String(err)}`,
			});
		} finally {
			setBusy(false);
		}
	};

	const stopLinuxApp = async (nodeId: string, name: string) => {
		setStoppingId(nodeId);
		try {
			await window.orquestra.linuxAppStop(nodeId);
			await refresh();
			onNotify?.({ kind: "info", message: `App Linux "${name}" encerrado.` });
		} finally {
			setStoppingId(null);
		}
	};

	const stopTerminal = async (nodeId: string, name: string) => {
		setStoppingId(nodeId);
		try {
			// A lista pode ter alguns segundos: confere de novo antes de encerrar.
			const current = await window.orquestra.memorySnapshot();
			if (current.terminals.find((item) => item.nodeId === nodeId)?.busy) {
				onNotify?.({ kind: "info", message: `"${name}" voltou a trabalhar e não foi encerrado.` });
			} else {
				await window.orquestra.ptyStop(nodeId);
				onNotify?.({ kind: "info", message: `Terminal "${name}" encerrado.` });
			}
			await refresh();
		} finally {
			setStoppingId(null);
		}
	};

	const chipLabel = snap ? formatMb(snap.totalMb) : "RAM";
	const isLow = Boolean(snap?.lowMemory);

	return (
		<div ref={rootRef} className="memory-hud-anchor">
			<button
				type="button"
				className={`memory-hud-trigger ${isLow ? "is-low" : ""}`}
				aria-expanded={open}
				aria-haspopup="dialog"
				aria-label={isLow ? `Alerta de memória baixa: ${chipLabel} usados pelo Orquestra` : `Uso de memória: ${chipLabel}`}
				title={
					snap
						? `Orquestra, apps e terminais: ${formatMb(snap.totalMb)} · Livre no sistema: ${formatMb(snap.systemAvailableMb)}`
						: "Monitor de memória"
				}
				onClick={() => {
					const next = !open;
					setOpen(next);
					if (next) void refresh();
				}}
			>
				{isLow ? <AlertTriangle size={13} aria-hidden="true" /> : <Activity size={13} aria-hidden="true" />}
				<span>{chipLabel}</span>
			</button>

			{open && (
				<div className="memory-popover" role="dialog" aria-label="Monitor de memória">
					<header className="memory-popover-head">
						<div>
							<strong>Memória</strong>
							{snap && snap.systemTotalMb > 0 && (
								<small>
									Sistema: {formatMb(snap.systemAvailableMb)} livre de {formatMb(snap.systemTotalMb)} ({snap.systemUsedPct}% em uso)
								</small>
							)}
						</div>
						<button
							type="button"
							className="icon-btn"
							aria-label="Atualizar memória"
							disabled={busy}
							onClick={() => void refresh()}
						>
							<RefreshCw size={14} aria-hidden="true" />
						</button>
					</header>

					{snap && snap.systemTotalMb > 0 && (
						<div className="memory-meter" aria-hidden="true">
							<div
								className={`memory-meter-fill ${isLow ? "is-low" : ""}`}
								style={{ width: `${snap.systemUsedPct}%` }}
							/>
						</div>
					)}

					<dl className="memory-stats">
						<div>
							<dt>Orquestra (Electron)</dt>
							<dd>{snap ? `${formatMb(snap.electronMb)} · ${snap.electronProcesses} proc.` : "—"}</dd>
						</div>
						<div>
							<dt>Apps Linux embutidos</dt>
							<dd>{snap ? `${formatMb(snap.linuxAppsMb)} · ${snap.linuxApps.length}` : "—"}</dd>
						</div>
						<div>
							<dt>Terminais e agentes</dt>
							<dd>{snap ? `${formatMb(snap.terminalsMb)} · ${snap.activePtys}` : "—"}</dd>
						</div>
						<div>
							<dt>Portais web carregados</dt>
							<dd>{snap ? `${snap.loadedWebPortals}` : "—"}</dd>
						</div>
						<div>
							<dt>Replays encerrados</dt>
							<dd>{snap ? `${snap.exitedReplays} (${snap.exitedReplayMb} MiB)` : "—"}</dd>
						</div>
					</dl>

					{snap && snap.terminals.some((item) => item.memoryMb >= HEAVY_TERMINAL_MB) && (
						<div className="memory-apps-list">
							<span className="memory-subhead">Terminais que mais usam</span>
							{snap.terminals
								.filter((item) => item.memoryMb >= HEAVY_TERMINAL_MB)
								.slice(0, 5)
								.map((item) => (
									<div key={item.nodeId} className="memory-app-row">
										<div className="memory-app-info">
											<strong>{item.name}</strong>
											<small>
												{formatMb(item.memoryMb)} · {item.pids} proc.
											</small>
										</div>
										<button
											type="button"
											className="memory-stop-btn"
											disabled={item.busy || stoppingId === item.nodeId || busy}
											title={
												item.busy
													? "Em uso: encerre pelo próprio card"
													: "Encerra o terminal; o card continua no canvas"
											}
											aria-label={`Encerrar ${item.name}`}
											onClick={() => void stopTerminal(item.nodeId, item.name)}
										>
											<Square size={11} aria-hidden="true" /> Encerrar
										</button>
									</div>
								))}
						</div>
					)}

					{snap && snap.linuxApps.length > 0 && (
						<div className="memory-apps-list">
							<span className="memory-subhead">Apps Linux ativos</span>
							{snap.linuxApps.map((item) => (
								<div key={item.nodeId} className="memory-app-row">
									<div className="memory-app-info">
										<strong>{item.name}</strong>
										<small>
											{formatMb(item.memoryMb)} · {item.pids} proc.
										</small>
									</div>
									<button
										type="button"
										className="memory-stop-btn"
										disabled={stoppingId === item.nodeId || busy}
										aria-label={`Encerrar ${item.name}`}
										onClick={() => void stopLinuxApp(item.nodeId, item.name)}
									>
										<Square size={11} aria-hidden="true" /> Parar
									</button>
								</div>
							))}
						</div>
					)}

					<div className="memory-actions">
						<button
							type="button"
							className="btn accent memory-primary-action"
							disabled={busy}
							onClick={() =>
								void runReclaim(
									{ unloadInactive: true, clearCaches: true, clearReplays: true },
									"Memória liberada",
								)
							}
						>
							<Sparkles size={14} aria-hidden="true" />
							{busy ? "Liberando…" : "Liberar RAM"}
						</button>
						<div className="memory-actions-row">
							<button
								type="button"
								className="btn ghost"
								disabled={busy}
								onClick={() =>
									void runReclaim({ unloadInactive: true, clearReplays: true }, "Inativos descarregados")
								}
							>
								Descarregar inativos
							</button>
							<button
								type="button"
								className="btn ghost"
								disabled={busy}
								onClick={() =>
									void runReclaim({ clearCaches: true, clearReplays: true }, "Caches limpos")
								}
							>
								<Trash2 size={13} aria-hidden="true" /> Limpar cache web
							</button>
						</div>
					</div>
				</div>
			)}
		</div>
	);
}
