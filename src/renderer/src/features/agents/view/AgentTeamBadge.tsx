import { plural } from "../../../shared/ui-format.ts";
import { describeWait, describeWaitShort } from "../model/TeamStore.ts";
import { useNodeTeam } from "../viewmodel/useTeam.ts";
import "./TeamPanel.css";

/** Avisos da equipe no cabeçalho do card. Assina só o próprio agente: o card não renderiza junto. */
export function AgentTeamBadge({ nodeId }: { nodeId: string }) {
	const team = useNodeTeam(nodeId);
	if (!team) return null;
	const { waits, reservations } = team;
	return (
		<>
			{waits[0] && (
				<span className="card-team" data-kind="wait" title={waits.map(describeWait).join("\n")}>
					{describeWaitShort(waits[0])}
				</span>
			)}
			{reservations.length > 0 && (
				<span
					className="card-team"
					title={`Arquivos e pastas reservados por este agente:\n${reservations.map((r) => r.path).join("\n")}`}
				>
					{plural(reservations.length, "reservado", "reservados")}
				</span>
			)}
		</>
	);
}
