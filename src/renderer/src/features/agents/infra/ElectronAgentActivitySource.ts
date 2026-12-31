import type { MobileAccessStatus, MobilePairing } from "../../../../../shared/mobile-access.ts";
import type {
	AgentActivity,
	AgentDecision,
	AgentIntegration,
	AgentIntegrationId,
	AgentTurn,
	AgentUsage,
	TerminalMatch,
} from "../../../../../shared/agent-activity.ts";
import type { IAgentActivitySource } from "../model/AgentActivityStore.ts";

export class ElectronAgentActivitySource implements IAgentActivitySource {
	load(): Promise<AgentActivity[]> {
		return window.orquestra.agentActivity();
	}
	subscribe(cb: (items: AgentActivity[]) => void): () => void {
		return window.orquestra.onAgentActivity(cb);
	}
	markSeen(nodeId: string): void {
		window.orquestra.agentSeen(nodeId);
	}
	setFocus(nodeId: string | null): void {
		window.orquestra.agentFocus(nodeId);
	}
	decide(requestId: string, decision: AgentDecision): Promise<boolean> {
		return window.orquestra.agentDecide(requestId, decision);
	}
	reply(nodeId: string, text: string): Promise<boolean> {
		return window.orquestra.agentReply(nodeId, text);
	}
	usage(): Promise<AgentUsage[]> {
		return window.orquestra.agentUsage();
	}
	history(): Promise<AgentTurn[]> {
		return window.orquestra.agentHistory();
	}
	historyDiff(turnId: string, file: string): Promise<string | null> {
		return window.orquestra.agentHistoryDiff(turnId, file);
	}
	clearHistory(): Promise<void> {
		return window.orquestra.agentHistoryClear();
	}
	mobileStatus(): Promise<MobileAccessStatus> {
		return window.orquestra.mobileStatus();
	}
	setMobileEnabled(enabled: boolean): Promise<MobileAccessStatus> {
		return window.orquestra.mobileSetEnabled(enabled);
	}
	pairMobile(): Promise<MobilePairing | null> {
		return window.orquestra.mobilePair();
	}
	revokeMobile(id: string): Promise<MobileAccessStatus> {
		return window.orquestra.mobileRevoke(id);
	}
	integrations(): Promise<AgentIntegration[]> {
		return window.orquestra.agentIntegrations();
	}
	setIntegration(id: AgentIntegrationId, enabled: boolean): Promise<AgentIntegration> {
		return window.orquestra.agentIntegrationSet(id, enabled);
	}
	searchTerminals(query: string): Promise<TerminalMatch[]> {
		return window.orquestra.searchTerminals(query);
	}
}
