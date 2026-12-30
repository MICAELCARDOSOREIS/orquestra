import { useCallback, useEffect, useState } from "react";
import type { MobileAccessStatus, MobilePairing } from "../../../../../shared/mobile-access.ts";
import { agentSource } from "./useAgentActivity.ts";

export function useMobileAccess() {
	const [status, setStatus] = useState<MobileAccessStatus | null>(null);
	const [pairing, setPairing] = useState<MobilePairing | null>(null);
	const [busy, setBusy] = useState(false);
	const [error, setError] = useState("");

	const load = useCallback(async () => {
		const next = await agentSource().mobileStatus();
		setStatus((prev) => {
			// O aparelho entrou: o código já foi usado.
			if (prev && next.devices.length > prev.devices.length) setPairing(null);
			return next;
		});
	}, []);

	useEffect(() => {
		void load().catch(() => setError("Não foi possível consultar o acesso pelo celular."));
	}, [load]);

	useEffect(() => {
		if (!status?.enabled) return;
		const timer = window.setInterval(() => void load().catch(() => {}), pairing ? 2_000 : 15_000);
		return () => window.clearInterval(timer);
	}, [load, pairing, status?.enabled]);

	const run = async (action: () => Promise<void>) => {
		setBusy(true);
		setError("");
		try {
			await action();
		} catch {
			setError("Não foi possível concluir. Tente de novo.");
		} finally {
			setBusy(false);
		}
	};

	return {
		status,
		pairing,
		busy,
		error,
		setEnabled: (enabled: boolean) =>
			run(async () => {
				setPairing(null);
				setStatus(await agentSource().setMobileEnabled(enabled));
			}),
		pair: () => run(async () => setPairing(await agentSource().pairMobile())),
		revoke: (id: string) => run(async () => setStatus(await agentSource().revokeMobile(id))),
	};
}
