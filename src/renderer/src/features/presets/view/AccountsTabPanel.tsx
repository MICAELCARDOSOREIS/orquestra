import { Activity, User } from "lucide-react";
import { plural } from "../../../shared/ui-format.ts";
import type { AccountSummary } from "./preset-view-helpers.ts";

export interface AccountsTabPanelProps {
	activePtyCount: number;
	workspaceCount: number;
	accountSummaries: readonly AccountSummary[];
}

/** Painel da aba Contas & Uso com métricas locais de PTYs e perfis configurados. */
export function AccountsTabPanel({
	activePtyCount,
	workspaceCount,
	accountSummaries,
}: AccountsTabPanelProps) {
	return (
		<>
			<div className="orq-alert orq-alert-info" role="note">
				<Activity size={15} aria-hidden="true" />
				<span className="orq-alert-text">
					Uso real disponível localmente:{" "}
					<strong>{plural(activePtyCount, "PTY ativo", "PTYs ativos")}</strong> em{" "}
					<strong>{plural(workspaceCount, "workspace", "workspaces")}</strong>.
					Cotas, tokens e cobrança de provedores externos não estão disponíveis no Orquestra.
				</span>
			</div>
			{accountSummaries.length === 0 ? (
				<div className="orq-empty">
					Nenhuma conta ou perfil configurado ainda. Edite um preset para associar um perfil
					de conta.
				</div>
			) : (
				accountSummaries.map((row) => (
					<article key={row.account.toLowerCase()} className="orq-item-card">
						<div className="orq-item-row">
							<div className="orq-item-main">
								<div className="orq-item-title-row">
									<User
										size={13}
										style={{ color: "var(--text-secondary)" }}
										aria-hidden="true"
									/>
									<strong className="orq-item-title">{row.account}</strong>
								</div>
								<div className="orq-item-meta">
									{plural(row.nodes, "terminal configurado", "terminais configurados")}
									{row.presets.length > 0 ? ` · Presets: ${row.presets.join(", ")}` : ""}
								</div>
							</div>
							<span className={`orq-badge ${row.activePtys > 0 ? "orq-badge-green" : ""}`}>
								{plural(row.activePtys, "ativo", "ativos")}
							</span>
						</div>
					</article>
				))
			)}
		</>
	);
}
