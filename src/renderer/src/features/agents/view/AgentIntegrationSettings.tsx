import type { AgentIntegrationId } from "../../../../../shared/agent-activity.ts";
import { useAgentIntegrations } from "../viewmodel/useAgentActivity.ts";
import "./AgentHub.css";

const NEXT_STEP: Record<AgentIntegrationId, string> = {
	codex: "Falta autorizar: abra o Codex, digite /hooks e confie nos hooks do Orquestra.",
	opencode: "Reinicie os terminais do OpenCode que já estavam abertos.",
};

/** Ativa o estado real e as respostas pela Central para agentes que exigem configuração própria. */
export function AgentIntegrationSettings() {
	const { items, busy, toggle } = useAgentIntegrations();
	return (
		<fieldset className="agent-integrations">
			<legend>Integração com a Central de agentes</legend>
			<p>
				Mostra o estado real do agente e permite responder pela Central. O Claude Code já vem
				ativado. Para os demais, o Orquestra grava um arquivo na configuração do próprio agente.
			</p>
			{!items && <p>Carregando…</p>}
			{items?.map((item) => (
				<div key={item.id}>
					<label>
						<input
							type="checkbox"
							checked={item.enabled}
							disabled={busy}
							onChange={(e) => void toggle(item.id, e.target.checked)}
						/>
						{item.name}
					</label>
					<small>{item.path}</small>
					{item.enabled && <p role="status">{NEXT_STEP[item.id]}</p>}
					{item.error && <p role="alert">{item.error}</p>}
				</div>
			))}
		</fieldset>
	);
}
