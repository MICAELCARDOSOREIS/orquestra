import { AGENT_NAMES, usageTone, usageWindowLabel } from "../model/usage.ts";
import { useAgentUsage } from "../viewmodel/useAgentActivity.ts";
import { formatElapsed } from "../model/AgentActivityStore.ts";

/** Quanto resta de cada assinatura. Some quando nenhum agente informou nada. */
export function AgentUsageMeters({ now }: { now: number }) {
	const usage = useAgentUsage();
	if (usage.length === 0) return null;
	return (
		<section className="agent-usage" aria-label="Uso das contas">
			{usage.map((item) => {
				const name = `${AGENT_NAMES[item.agent]}${item.account === "Default" ? "" : ` · ${item.account}`}`;
				return (
					<div key={`${item.agent}:${item.account}`} className="agent-usage-row" title={`Lido ${formatElapsed(item.updatedAt, now)}`}>
						<strong>{name}</strong>
						{item.windows.map((w) => {
							const percent = Math.round(w.usedPercent);
							const reset = new Date(w.resetsAt).toLocaleString("pt-BR", {
								...(w.resetsAt - now > 86_400_000 ? { weekday: "short" } : {}),
								hour: "2-digit",
								minute: "2-digit",
							});
							return (
								<div key={w.minutes} className="agent-usage-window">
									<span>{usageWindowLabel(w.minutes)}</span>
									<span
										className="agent-usage-bar"
										role="meter"
										aria-label={`${name}, janela de ${usageWindowLabel(w.minutes)}`}
										aria-valuemin={0}
										aria-valuemax={100}
										aria-valuenow={percent}
										data-tone={usageTone(percent)}
									>
										<span style={{ width: `${percent}%` }} />
									</span>
									<span className="agent-usage-value">{percent}%</span>
									<small>renova {reset}</small>
								</div>
							);
						})}
					</div>
				);
			})}
		</section>
	);
}
