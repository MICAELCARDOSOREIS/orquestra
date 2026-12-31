import { useCallback, useEffect, useState, useSyncExternalStore } from "react";
import type {
	AgentActivity,
	AgentDecision,
	AgentIntegration,
	AgentIntegrationId,
	AgentState,
	AgentTurn,
	AgentUsage,
	TerminalMatch,
} from "../../../../../shared/agent-activity.ts";
import type { AgentActivityStore } from "../model/AgentActivityStore.ts";

let registered: AgentActivityStore | null = null;

export function registerAgentActivityStore(store: AgentActivityStore): void {
	registered = store;
}

function getStore(): AgentActivityStore {
	if (!registered) throw new Error("AgentActivityStore não registrado no container DI.");
	return registered;
}

export const agentSource = () => getStore().source;

export function useAgentActivityList(): readonly AgentActivity[] {
	const store = getStore();
	return useSyncExternalStore(store.subscribe, store.list);
}

export function useAgentState(nodeId: string): AgentState | null {
	const store = getStore();
	return useSyncExternalStore(store.subscribe, () => store.stateOf(nodeId));
}

/** Com o card selecionado e a janela em foco, "terminou" conta como visto. */
export function useMarkAgentSeen(nodeId: string | null): void {
	const store = getStore();
	const state = useSyncExternalStore(store.subscribe, () => (nodeId ? store.stateOf(nodeId) : null));
	useEffect(() => {
		if (!nodeId || state !== "done") return;
		const mark = () => {
			if (document.hasFocus()) store.markSeen(nodeId);
		};
		const timer = window.setTimeout(mark, 1_500);
		window.addEventListener("focus", mark);
		return () => {
			window.clearTimeout(timer);
			window.removeEventListener("focus", mark);
		};
	}, [nodeId, state, store]);
}

export const currentAgentActivity = (): readonly AgentActivity[] => getStore().list();

export const searchTerminals = (query: string): Promise<TerminalMatch[]> =>
	getStore().source.searchTerminals(query);

/** O card selecionado com a janela em foco: ali o usuário responde direto no terminal. */
export function useReportAgentFocus(nodeId: string | null): void {
	useEffect(() => {
		const { source } = getStore();
		const report = () => source.setFocus(document.hasFocus() ? nodeId : null);
		report();
		window.addEventListener("focus", report);
		window.addEventListener("blur", report);
		return () => {
			window.removeEventListener("focus", report);
			window.removeEventListener("blur", report);
		};
	}, [nodeId]);
}

export const decideAgentRequest = (requestId: string, decision: AgentDecision): Promise<boolean> =>
	getStore().source.decide(requestId, decision);

export const replyToAgent = (nodeId: string, text: string): Promise<boolean> =>
	getStore().source.reply(nodeId, text);

/** `undefined` enquanto carrega; `null` se não houver registro. */
export function useTurnDiff(turnId: string, file: string): string | null | undefined {
	const [diff, setDiff] = useState<string | null>();
	useEffect(() => {
		let active = true;
		getStore()
			.source.historyDiff(turnId, file)
			.then((next) => active && setDiff(next))
			.catch(() => active && setDiff(null));
		return () => {
			active = false;
		};
	}, [turnId, file]);
	return diff;
}

/** Relê a cada minuto enquanto estiver na tela. */
export function useAgentUsage(): readonly AgentUsage[] {
	const [usage, setUsage] = useState<readonly AgentUsage[]>([]);
	useEffect(() => {
		let active = true;
		const load = () =>
			getStore()
				.source.usage()
				.then((next) => active && setUsage(next))
				.catch(() => {});
		void load();
		const timer = window.setInterval(load, 60_000);
		return () => {
			active = false;
			window.clearInterval(timer);
		};
	}, []);
	return usage;
}

export interface AgentHistoryState {
	readonly turns: readonly AgentTurn[] | null;
	readonly failed: boolean;
	readonly reload: () => void;
	readonly clear: () => Promise<void>;
}

/** Recarrega quando o estado de algum agente muda, que é quando um turno começa ou termina. */
export function useAgentHistory(): AgentHistoryState {
	const items = useAgentActivityList();
	const [turns, setTurns] = useState<readonly AgentTurn[] | null>(null);
	const [failed, setFailed] = useState(false);
	const reload = useCallback(() => {
		getStore()
			.source.history()
			.then((next) => {
				setTurns(next);
				setFailed(false);
			})
			.catch(() => setFailed(true));
	}, []);
	useEffect(reload, [reload, items]);
	const clear = useCallback(async () => {
		await getStore().source.clearHistory();
		reload();
	}, [reload]);
	return { turns, failed, reload, clear };
}

export function useAgentIntegrations(): {
	readonly items: readonly AgentIntegration[] | null;
	readonly busy: boolean;
	readonly toggle: (id: AgentIntegrationId, enabled: boolean) => Promise<void>;
} {
	const [items, setItems] = useState<readonly AgentIntegration[] | null>(null);
	const [busy, setBusy] = useState(false);
	useEffect(() => {
		void getStore().source.integrations().then(setItems).catch(() => setItems([]));
	}, []);
	const toggle = useCallback(async (id: AgentIntegrationId, enabled: boolean) => {
		setBusy(true);
		try {
			const next = await getStore().source.setIntegration(id, enabled);
			setItems((prev) => prev?.map((item) => (item.id === id ? next : item)) ?? [next]);
		} finally {
			setBusy(false);
		}
	}, []);
	return { items, busy, toggle };
}
