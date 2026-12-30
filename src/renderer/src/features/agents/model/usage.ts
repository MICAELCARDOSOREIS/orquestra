import type { AgentUsage } from "../../../../../shared/agent-activity.ts";

export const AGENT_NAMES: Record<AgentUsage["agent"], string> = { claude: "Claude", codex: "Codex" };

export function usageWindowLabel(minutes: number): string {
	if (minutes % 1440 === 0) return `${minutes / 1440} d`;
	return minutes % 60 === 0 ? `${minutes / 60} h` : `${minutes} min`;
}

export function usageTone(percent: number): "ok" | "warn" | "full" {
	return percent >= 95 ? "full" : percent >= 75 ? "warn" : "ok";
}
