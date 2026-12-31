import { useState } from "react";
import type { UpdateAction, UpdateStatus } from "../../../shared/types.ts";

const LABELS: Record<UpdateAction, [idle: string, busy: string]> = {
	check: ["Verificar agora", "Verificando…"],
	download: ["Baixar atualização", "Baixando…"],
	restart: ["Reiniciar e instalar", "Reiniciando…"],
};

export function UpdatesPanel() {
	const [status, setStatus] = useState<UpdateStatus>({ message: "" });
	const [busy, setBusy] = useState(false);
	const action = status.next ?? "check";

	const run = async () => {
		if (busy) return;
		setBusy(true);
		try {
			setStatus(await window.orquestra.appUpdate(action));
		} catch {
			setStatus({ message: "Não foi possível concluir a verificação." });
		} finally {
			setBusy(false);
		}
	};

	return (
		<>
			<p>As versões vêm do GitHub. Nada é baixado nem instalado sem você pedir.</p>
			<button type="button" className="btn" aria-disabled={busy} onClick={() => void run()}>
				{LABELS[action][busy ? 1 : 0]}
			</button>
			<p role="status">{status.message}</p>
		</>
	);
}
