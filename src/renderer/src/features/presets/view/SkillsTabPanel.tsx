import { Wrench } from "lucide-react";
import type { DiscoveredSkill } from "../../../components/Agents.tsx";
import type { SkillPreviewState } from "./preset-view-helpers.ts";

export interface SkillsTabPanelProps {
	skills: readonly DiscoveredSkill[];
	skillsLoading: boolean;
	skillPreview: SkillPreviewState | null;
	onPreviewSkill: (skill: DiscoveredSkill) => void;
}

/** Painel da aba Skills exibindo skills descobertas e preview do SKILL.md. */
export function SkillsTabPanel({
	skills,
	skillsLoading,
	skillPreview,
	onPreviewSkill,
}: SkillsTabPanelProps) {
	if (skillsLoading) {
		return (
			<div className="orq-empty" role="status">
				Lendo pastas de skills locais…
			</div>
		);
	}

	if (skills.length === 0) {
		return (
			<div className="orq-empty">
				Nenhuma skill encontrada em <code>.agents/skills</code>, <code>.claude/skills</code>{" "}
				ou pastas globais acessíveis.
			</div>
		);
	}

	return (
		<>
			{skills.map((skill) => {
				const isOpen = skillPreview?.path === skill.path;
				return (
					<article key={skill.id} className="orq-item-card">
						<div className="orq-item-row">
							<div className="orq-item-main">
								<div className="orq-item-title-row">
									<Wrench
										size={13}
										style={{ color: "var(--text-secondary)", flexShrink: 0 }}
										aria-hidden="true"
									/>
									<strong className="orq-item-title">{skill.name}</strong>
									<span className="orq-badge">
										{skill.scope === "workspace" ? "Workspace" : "Global"}
									</span>
								</div>
								<div className="orq-item-meta">{skill.source}</div>
							</div>
							<button
								type="button"
								className="btn btn-sm"
								aria-expanded={isOpen}
								aria-label={`${isOpen ? "Fechar" : "Ver"} SKILL.md de ${skill.name}`}
								onClick={() => onPreviewSkill(skill)}
							>
								{isOpen ? "Fechar" : "Ver SKILL.md"}
							</button>
						</div>
						{isOpen && skillPreview && (
							<pre className="orq-code-block">
								{skillPreview.content}
								{skillPreview.truncated ? "\n… (conteúdo truncado)" : ""}
							</pre>
						)}
					</article>
				);
			})}
		</>
	);
}
