import {
	Activity,
	Bot,
	Check,
	Copy,
	Crown,
	FileText,
	MessageSquare,
	RefreshCw,
	SlidersHorizontal,
	Sparkles,
	Terminal,
	User,
	Wrench,
} from "lucide-react";
import { useCallback, useEffect, useMemo, useState } from "react";
import type {
	ActivePtyInfo,
	AgentRole,
	TerminalNode,
	TerminalPreset,
	Workspace,
} from "../../../shared/types.ts";
import { handleRovingKeyDown, plural } from "../shared/ui-format.ts";
import "./Agents.css";

export interface DiscoveredSkill {
	readonly id: string;
	readonly name: string;
	readonly path: string;
	readonly source: string;
	readonly scope: "workspace" | "global";
}

function joinSkillPath(base: string, ...parts: string[]): string {
	const cleaned = base.replace(/\/+$/, "");
	return [cleaned, ...parts.map((p) => p.replace(/^\/+|\/+$/g, ""))].filter(Boolean).join("/");
}

/**
 * Descobre skills reais instaladas no workspace ou no diretório home do usuário.
 * Nunca inventa itens: pastas ausentes ou erros de leitura são ignorados silenciosamente.
 */
export async function discoverAgentSkills(workspaceRootDir?: string): Promise<DiscoveredSkill[]> {
	const api = typeof window !== "undefined" ? window.orquestra : undefined;
	if (!api?.listDir) return [];

	const roots: Array<{ path: string; source: string; scope: "workspace" | "global" }> = [];
	if (workspaceRootDir?.trim()) {
		roots.push(
			{
				path: joinSkillPath(workspaceRootDir, ".agents/skills"),
				source: "Workspace · .agents/skills",
				scope: "workspace",
			},
			{
				path: joinSkillPath(workspaceRootDir, ".claude/skills"),
				source: "Workspace · .claude/skills",
				scope: "workspace",
			},
		);
	}

	if (api.getHomeDir) {
		try {
			const home = await api.getHomeDir();
			if (home?.trim()) {
				roots.push(
					{
						path: joinSkillPath(home, ".agents/skills"),
						source: "Global · ~/.agents/skills",
						scope: "global",
					},
					{
						path: joinSkillPath(home, ".claude/skills"),
						source: "Global · ~/.claude/skills",
						scope: "global",
					},
					{
						path: joinSkillPath(home, ".gemini/config/skills"),
						source: "Global · ~/.gemini/config/skills",
						scope: "global",
					},
				);
			}
		} catch {
			// Ignora erro ao obter diretório home
		}
	}

	const found: DiscoveredSkill[] = [];
	const seenPaths = new Set<string>();

	for (const root of roots) {
		try {
			const entries = await api.listDir(root.path);
			for (const entry of entries) {
				if (!entry.isDirectory || entry.name.startsWith(".")) continue;
				const skillFile = joinSkillPath(entry.path, "SKILL.md");
				if (seenPaths.has(skillFile)) continue;
				seenPaths.add(skillFile);
				found.push({
					id: `${root.scope}:${root.source}:${entry.name}`,
					name: entry.name,
					path: skillFile,
					source: root.source,
					scope: root.scope,
				});
			}
		} catch {
			// Pasta pode não existir neste ambiente
		}
	}

	return found.sort((a, b) => {
		if (a.scope !== b.scope) return a.scope === "workspace" ? -1 : 1;
		return a.name.localeCompare(b.name, "pt-BR");
	});
}

export async function copyTextToClipboard(text: string): Promise<boolean> {
	if (typeof navigator !== "undefined" && navigator.clipboard?.writeText) {
		try {
			await navigator.clipboard.writeText(text);
			return true;
		} catch {
			// Fallback abaixo
		}
	}
	if (typeof document === "undefined") return false;
	try {
		const textarea = document.createElement("textarea");
		textarea.value = text;
		textarea.setAttribute("readonly", "");
		textarea.style.position = "fixed";
		textarea.style.opacity = "0";
		document.body.appendChild(textarea);
		textarea.select();
		const ok = document.execCommand("copy");
		document.body.removeChild(textarea);
		return ok;
	} catch {
		return false;
	}
}

export interface AgentsProps {
	workspace: Workspace;
	onOpenPresets: () => void;
}

type AgentsTab = "agents" | "prompts" | "skills" | "accounts";

interface AccountRow {
	key: string;
	account: string;
	presets: string[];
	nodesCount: number;
	activePtysCount: number;
}

export function Agents({ workspace, onOpenPresets }: AgentsProps) {
	const [activeTab, setActiveTab] = useState<AgentsTab>("agents");
	const [presets, setPresets] = useState<readonly TerminalPreset[]>([]);
	const [roles, setRoles] = useState<readonly AgentRole[]>([]);
	const [activePtys, setActivePtys] = useState<Readonly<Record<string, ActivePtyInfo>>>({});
	const [skills, setSkills] = useState<readonly DiscoveredSkill[]>([]);
	const [skillsLoading, setSkillsLoading] = useState(false);
	const [loading, setLoading] = useState(false);
	const [error, setError] = useState<string | null>(null);
	const [copiedKey, setCopiedKey] = useState<string | null>(null);
	const [skillPreview, setSkillPreview] = useState<{
		path: string;
		content: string;
		truncated: boolean;
	} | null>(null);

	const terminalNodes = useMemo(
		() => workspace.nodes.filter((n): n is TerminalNode => n.kind === "terminal"),
		[workspace.nodes],
	);

	const refresh = useCallback(async () => {
		const api = typeof window !== "undefined" ? window.orquestra : undefined;
		if (!api) return;
		setLoading(true);
		setError(null);
		try {
			const [state, ptys] = await Promise.all([
				api.loadState(),
				api.ptyListActive ? api.ptyListActive() : Promise.resolve({}),
			]);
			setPresets(state.presets);
			setRoles(
				state.roles.filter((r) => r.scope === "global" || r.workspaceId === workspace.id),
			);
			setActivePtys(ptys);
		} catch (err) {
			setError(
				err instanceof Error ? err.message : "Não foi possível carregar dados reais dos agentes.",
			);
		} finally {
			setLoading(false);
		}
	}, [workspace.id]);

	const refreshSkills = useCallback(async () => {
		setSkillsLoading(true);
		try {
			const discovered = await discoverAgentSkills(workspace.rootDir);
			setSkills(discovered);
		} finally {
			setSkillsLoading(false);
		}
	}, [workspace.rootDir]);

	useEffect(() => {
		void refresh();
	}, [refresh]);

	useEffect(() => {
		if (activeTab === "skills" && skills.length === 0 && !skillsLoading) {
			void refreshSkills();
		}
	}, [activeTab, refreshSkills, skills.length, skillsLoading]);

	useEffect(() => {
		if (!copiedKey) return;
		const timer = window.setTimeout(() => setCopiedKey(null), 1800);
		return () => window.clearTimeout(timer);
	}, [copiedKey]);

	const handleCopy = async (key: string, text: string) => {
		const ok = await copyTextToClipboard(text);
		if (ok) setCopiedKey(key);
	};

	const handlePreviewSkill = async (skill: DiscoveredSkill) => {
		if (skillPreview?.path === skill.path) {
			setSkillPreview(null);
			return;
		}
		const api = typeof window !== "undefined" ? window.orquestra : undefined;
		if (!api?.readFileSnippet) return;
		try {
			const res = await api.readFileSnippet(skill.path);
			setSkillPreview({ path: skill.path, content: res.content, truncated: res.truncated });
		} catch {
			setSkillPreview({
				path: skill.path,
				content: "Arquivo SKILL.md não encontrado ou sem permissão de leitura.",
				truncated: false,
			});
		}
	};

	const workspaceLivePtys = useMemo(
		() => Object.values(activePtys).filter((p) => p.workspaceId === workspace.id).length,
		[activePtys, workspace.id],
	);

	const totalLivePtys = useMemo(() => Object.keys(activePtys).length, [activePtys]);

	const accounts = useMemo<AccountRow[]>(() => {
		const map = new Map<string, AccountRow>();
		const ensure = (label: string) => {
			const key = label.trim().toLowerCase();
			const existing = map.get(key);
			if (existing) return existing;
			const created: AccountRow = {
				key,
				account: label.trim(),
				presets: [],
				nodesCount: 0,
				activePtysCount: 0,
			};
			map.set(key, created);
			return created;
		};

		for (const preset of presets) {
			if (!preset.account?.trim()) continue;
			const row = ensure(preset.account);
			if (!row.presets.includes(preset.label)) {
				row.presets.push(preset.label);
			}
		}

		for (const node of terminalNodes) {
			const preset = presets.find((p) => p.id === node.preset);
			const accountLabel = node.account?.trim() || preset?.account?.trim();
			if (!accountLabel) continue;
			const row = ensure(accountLabel);
			row.nodesCount += 1;
			if (activePtys[node.id]) {
				row.activePtysCount += 1;
			}
		}

		return Array.from(map.values()).sort((a, b) => a.account.localeCompare(b.account, "pt-BR"));
	}, [activePtys, presets, terminalNodes]);

	const roleNameById = useMemo(() => new Map(roles.map((r) => [r.id, r.name])), [roles]);

	return (
		<section className="agents-panel" aria-label="Gestão de agentes">
			<header className="agents-header">
				<div className="agents-title-group">
					<Bot size={16} className="agents-title-icon" aria-hidden="true" />
					<div>
						<h3 className="agents-title">Agentes</h3>
						<p className="agents-subtitle">{workspace.name}</p>
					</div>
				</div>
				<div className="agents-header-actions">
					<button
						type="button"
						className="agents-icon-btn"
						title="Atualizar dados reais"
						aria-label="Atualizar dados reais dos agentes"
						onClick={() => {
							void refresh();
							if (activeTab === "skills") void refreshSkills();
						}}
						disabled={loading || skillsLoading}
					>
						<RefreshCw size={13} className={loading || skillsLoading ? "agents-spin" : ""} />
					</button>
					<button
						type="button"
						className="agents-btn-primary"
						onClick={onOpenPresets}
					>
						<SlidersHorizontal size={13} />
						<span>Presets</span>
					</button>
				</div>
			</header>

			<div className="agents-metrics" role="status" aria-label="Resumo em execução">
				<div className="agents-metric">
					<span className="agents-metric-label">Agentes no canvas</span>
					<strong className="agents-metric-value">{terminalNodes.length}</strong>
				</div>
				<div className="agents-metric">
					<span className="agents-metric-label">PTYs ativos</span>
					<strong className={`agents-metric-value ${workspaceLivePtys > 0 ? "is-live" : ""}`}>
						{workspaceLivePtys}
					</strong>
				</div>
				<div className="agents-metric">
					<span className="agents-metric-label">Prompts salvos</span>
					<strong className="agents-metric-value">{roles.length}</strong>
				</div>
			</div>

			<nav
				className="agents-tabs"
				role="tablist"
				aria-label="Seções de agentes"
				onKeyDown={(e) =>
					handleRovingKeyDown(e, '[role="tab"]', {
						onSelect: (el) => {
							const id = el.dataset.tabId as AgentsTab | undefined;
							if (id) setActiveTab(id);
						},
					})
				}
			>
				<button
					data-tab-id="agents"
					type="button"
					role="tab"
					tabIndex={activeTab === "agents" ? 0 : -1}
					aria-selected={activeTab === "agents"}
					className={`agents-tab ${activeTab === "agents" ? "active" : ""}`}
					onClick={() => setActiveTab("agents")}
				>
					<Terminal size={12} aria-hidden="true" />
					<span>Sessões</span>
				</button>
				<button
					data-tab-id="prompts"
					type="button"
					role="tab"
					tabIndex={activeTab === "prompts" ? 0 : -1}
					aria-selected={activeTab === "prompts"}
					className={`agents-tab ${activeTab === "prompts" ? "active" : ""}`}
					onClick={() => setActiveTab("prompts")}
				>
					<FileText size={12} aria-hidden="true" />
					<span>Prompts</span>
				</button>
				<button
					data-tab-id="skills"
					type="button"
					role="tab"
					tabIndex={activeTab === "skills" ? 0 : -1}
					aria-selected={activeTab === "skills"}
					className={`agents-tab ${activeTab === "skills" ? "active" : ""}`}
					onClick={() => setActiveTab("skills")}
				>
					<Wrench size={12} aria-hidden="true" />
					<span>Skills</span>
				</button>
				<button
					data-tab-id="accounts"
					type="button"
					role="tab"
					tabIndex={activeTab === "accounts" ? 0 : -1}
					aria-selected={activeTab === "accounts"}
					className={`agents-tab ${activeTab === "accounts" ? "active" : ""}`}
					onClick={() => setActiveTab("accounts")}
				>
					<User size={12} aria-hidden="true" />
					<span>Contas</span>
				</button>
			</nav>

			{error && (
				<div className="agents-error" role="alert">
					{error}
				</div>
			)}

			<div className="agents-body">
				{activeTab === "agents" && (
					<>
						{terminalNodes.length === 0 ? (
							<div className="agents-empty">
								Nenhum terminal ou agente neste workspace ainda. Adicione um agente no canvas ou
								configure presets.
							</div>
						) : (
							<ul className="agents-list">
								{terminalNodes.map((node) => {
									const pty = activePtys[node.id];
									const preset = presets.find((p) => p.id === node.preset);
									const roleName = node.roleId ? roleNameById.get(node.roleId) : undefined;
									const account = node.account || preset?.account;
									return (
										<li key={node.id} className="agents-card">
											<div className="agents-card-top">
												<span
													className="agents-dot"
													style={{ background: node.accent || preset?.accent || "#737373" }}
													aria-hidden="true"
												/>
												<strong className="agents-card-name">{node.name}</strong>
												<span className={`agents-status-pill ${pty ? "is-live" : ""}`}>
													{pty ? `Ativo · PID ${pty.pid}` : "Parado"}
												</span>
											</div>
											{node.responsibility && (
												<p className="agents-responsibility">{node.responsibility}</p>
											)}
											<div className="agents-badges">
												<span className="agents-badge agents-mono">
													{node.command || preset?.command || "(shell)"}
												</span>
												{node.maestro && (
													<span className="agents-badge is-blue">
														<Crown size={10} />
														Maestro
													</span>
												)}
												{node.chatMode && (
													<span className="agents-badge is-purple">
														<MessageSquare size={10} />
														Chat
													</span>
												)}
												{roleName && (
													<span className="agents-badge">
														<Sparkles size={10} />
														{roleName}
													</span>
												)}
												{account && (
													<span className="agents-badge">
														<User size={10} />
														{account}
													</span>
												)}
											</div>
										</li>
									);
								})}
							</ul>
						)}
					</>
				)}

				{activeTab === "prompts" && (
					<>
						{roles.length === 0 ? (
							<div className="agents-empty">
								Nenhum prompt/role salvo para este workspace.{" "}
								<button type="button" className="agents-link-btn" onClick={onOpenPresets}>
									Criar em Presets &amp; Roles
								</button>
							</div>
						) : (
							<ul className="agents-list">
								{roles.map((role) => {
									const isCopied = copiedKey === `role:${role.id}`;
									return (
										<li key={role.id} className="agents-card">
											<div className="agents-card-top">
												<strong className="agents-card-name">{role.name}</strong>
												<span className="agents-badge">
													{role.scope === "global" ? "Global" : "Workspace"}
												</span>
												<button
													type="button"
													className="agents-copy-btn"
													aria-label={`Copiar prompt ${role.name}`}
													onClick={() => void handleCopy(`role:${role.id}`, role.prompt)}
												>
													{isCopied ? <Check size={12} /> : <Copy size={12} />}
													<span>{isCopied ? "Copiado" : "Copiar"}</span>
												</button>
											</div>
											<pre className="agents-prompt-preview">{role.prompt}</pre>
										</li>
									);
								})}
							</ul>
						)}
					</>
				)}

				{activeTab === "skills" && (
					<>
						{skillsLoading ? (
							<div className="agents-empty">Lendo pastas de skills locais...</div>
						) : skills.length === 0 ? (
							<div className="agents-empty">
								Nenhuma skill encontrada em <code>.agents/skills</code>, <code>.claude/skills</code>{" "}
								ou diretórios globais acessíveis.
							</div>
						) : (
							<ul className="agents-list">
								{skills.map((skill) => {
									const isOpen = skillPreview?.path === skill.path;
									return (
										<li key={skill.id} className="agents-card">
											<div className="agents-card-top">
												<Wrench size={12} className="agents-muted-icon" aria-hidden="true" />
												<strong className="agents-card-name">{skill.name}</strong>
												<span className="agents-badge">
													{skill.scope === "workspace" ? "Workspace" : "Global"}
												</span>
												<button
													type="button"
													className="agents-copy-btn"
													aria-expanded={isOpen}
													aria-label={`${isOpen ? "Fechar" : "Ver"} SKILL.md de ${skill.name}`}
													onClick={() => void handlePreviewSkill(skill)}
												>
													{isOpen ? "Fechar" : "Ver"}
												</button>
											</div>
											<div className="agents-card-meta">{skill.source}</div>
											{isOpen && skillPreview && (
												<pre className="agents-prompt-preview">
													{skillPreview.content}
													{skillPreview.truncated ? "\n… (conteúdo truncado)" : ""}
												</pre>
											)}
										</li>
									);
								})}
							</ul>
						)}
					</>
				)}

				{activeTab === "accounts" && (
					<div className="agents-accounts-view">
						<div className="agents-note">
							<Activity size={13} aria-hidden="true" />
							<span>
								Uso real disponível localmente:{" "}
								<strong>{plural(totalLivePtys, "PTY ativo", "PTYs ativos")}</strong> no app (
								{workspaceLivePtys} neste workspace). Cotas, tokens e custos de provedores externos
								não são expostos pelo Orquestra.
							</span>
						</div>

						{accounts.length === 0 ? (
							<div className="agents-empty">
								Nenhuma conta ou perfil definido nos presets ou agentes deste workspace.{" "}
								<button type="button" className="agents-link-btn" onClick={onOpenPresets}>
									Configurar em Presets
								</button>
							</div>
						) : (
							<ul className="agents-list">
								{accounts.map((row) => (
									<li key={row.key} className="agents-card">
										<div className="agents-card-top">
											<User size={12} className="agents-muted-icon" aria-hidden="true" />
											<strong className="agents-card-name">{row.account}</strong>
											<span
												className={`agents-status-pill ${row.activePtysCount > 0 ? "is-live" : ""}`}
											>
												{plural(row.activePtysCount, "ativo", "ativos")}
											</span>
										</div>
										<div className="agents-card-meta">
											{plural(row.nodesCount, "terminal", "terminais")} neste workspace
											{row.presets.length > 0 ? ` · Presets: ${row.presets.join(", ")}` : ""}
										</div>
									</li>
								))}
							</ul>
						)}
					</div>
				)}
			</div>
		</section>
	);
}
