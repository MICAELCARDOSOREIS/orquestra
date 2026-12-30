import { useCallback, useEffect, useRef } from "react";
import type { MemorySnapshot, Workspace } from "../../../../shared/types.ts";
import type { ToastItem } from "../ToastHost.tsx";

const ALERT_COOLDOWN_MS = 10 * 60 * 1000;

interface UseMemoryGuardParams {
	autoSleepMinutes: number;
	lowMemoryAlert: boolean;
	activeWorkspaceId: string;
	activeFloorId: string;
	allWorkspaces: readonly Workspace[];
	onNotify?: (toast: Omit<ToastItem, "id">) => void;
}

/**
 * Monitora inatividade de workspaces/floors (auto-sleep opcional) e emite
 * alerta discreto com ação rápida quando a RAM livre cai abaixo de 1,5 GiB.
 */
export function useMemoryGuard({
	autoSleepMinutes,
	lowMemoryAlert,
	activeWorkspaceId,
	activeFloorId,
	allWorkspaces,
	onNotify,
}: UseMemoryGuardParams) {
	const lastActiveRef = useRef<Map<string, number>>(new Map());
	const lastAlertAtRef = useRef<number>(0);

	useEffect(() => {
		const key = `${activeWorkspaceId}:${activeFloorId}`;
		lastActiveRef.current.set(key, Date.now());
	}, [activeWorkspaceId, activeFloorId]);

	useEffect(() => {
		if (!autoSleepMinutes || autoSleepMinutes <= 0) return;
		const limitMs = autoSleepMinutes * 60 * 1000;
		const timer = window.setInterval(() => {
			const now = Date.now();
			let shouldReclaim = false;
			for (const ws of allWorkspaces) {
				const isActiveWs = ws.id === activeWorkspaceId;
				for (const floor of ws.floors) {
					const isActiveFloor = isActiveWs && floor.id === activeFloorId;
					if (isActiveFloor || floor.unloaded) continue;
					const key = `${ws.id}:${floor.id}`;
					const last = lastActiveRef.current.get(key) ?? now;
					if (!lastActiveRef.current.has(key)) {
						lastActiveRef.current.set(key, now);
						continue;
					}
					if (now - last >= limitMs) {
						shouldReclaim = true;
						break;
					}
				}
				if (shouldReclaim) break;
			}
			if (shouldReclaim) {
				void window.orquestra
					.memoryReclaim({ unloadInactive: true, clearCaches: false, clearReplays: true })
					.then((res) => {
						if (res.unloadedPtys || res.stoppedLinuxApps || res.unloadedPortals) {
							onNotify?.({
								kind: "info",
								message: `Hibernação automática: ${res.unloadedPtys} PTY(s), ${res.stoppedLinuxApps} app(s) Linux e ${res.unloadedPortals} portal(is) descarregados.`,
							});
						}
					})
					.catch(() => {});
			}
		}, 60_000);
		return () => window.clearInterval(timer);
	}, [autoSleepMinutes, activeWorkspaceId, activeFloorId, allWorkspaces, onNotify]);

	const handleSnapshot = useCallback(
		(snapshot: MemorySnapshot) => {
			if (!lowMemoryAlert || !snapshot.lowMemory) return;
			const now = Date.now();
			if (now - lastAlertAtRef.current < ALERT_COOLDOWN_MS) return;
			lastAlertAtRef.current = now;
			onNotify?.({
				kind: "info",
				message: `RAM livre baixa (${snapshot.systemAvailableMb} MiB). Libere workspaces ou caches inativos.`,
				action: {
					label: "Liberar RAM",
					onAction: () => {
						void window.orquestra
							.memoryReclaim({ unloadInactive: true, clearCaches: true, clearReplays: true })
							.then((res) => {
								onNotify?.({
									kind: "info",
									message: `Memória liberada (${res.stoppedLinuxApps} app(s) Linux, ${res.unloadedPortals} portal(is), ${res.clearedCaches} cache(s)).`,
								});
							})
							.catch(() => {});
					},
				},
			});
		},
		[lowMemoryAlert, onNotify],
	);

	return { handleSnapshot };
}
