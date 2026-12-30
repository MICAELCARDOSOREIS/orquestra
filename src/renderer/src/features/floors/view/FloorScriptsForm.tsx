import { useState } from "react";
import type { FloorScripts } from "../../../../../shared/types.ts";

const FIELDS: ReadonlyArray<{ key: keyof FloorScripts; label: string; hint: string; placeholder: string }> = [
	{
		key: "setup",
		label: "Ao criar",
		hint: "Roda na pasta do novo andar, em segundo plano. O resultado aparece no status dele.",
		placeholder: 'npm ci && cp "$ORQUESTRA_ROOT_DIR/.env" .',
	},
	{ key: "run", label: "Executar", hint: "Abre em um card de terminal quando você aciona Executar.", placeholder: "npm run dev" },
	{
		key: "teardown",
		label: "Antes de remover",
		hint: "Roda antes de a pasta do andar ser apagada, por até 1 minuto.",
		placeholder: "docker compose down",
	},
];

export function FloorScriptsForm({
	scripts,
	onSave,
	onCancel,
}: {
	scripts: FloorScripts | undefined;
	onSave: (scripts: FloorScripts) => void;
	onCancel: () => void;
}) {
	const [draft, setDraft] = useState<FloorScripts>(scripts ?? {});
	return (
		<form
			className="orq-form-card"
			onSubmit={(e) => {
				e.preventDefault();
				onSave(draft);
			}}
		>
			<div className="orq-form-header">
				<h3 className="orq-form-title">Automação dos andares</h3>
				<span className="orq-field-hint">Vale para todo o espaço de trabalho</span>
			</div>
			{FIELDS.map(({ key, label, hint, placeholder }) => (
				<div key={key} className="orq-field">
					<label className="orq-field-label" htmlFor={`floor-script-${key}`}>{label}</label>
					<textarea
						id={`floor-script-${key}`}
						className="orq-input orq-input-mono"
						rows={2}
						spellCheck={false}
						placeholder={placeholder}
						aria-describedby={`floor-script-${key}-hint`}
						value={draft[key] ?? ""}
						onChange={(e) => setDraft({ ...draft, [key]: e.target.value })}
					/>
					<span id={`floor-script-${key}-hint`} className="orq-field-hint">{hint}</span>
				</div>
			))}
			<p className="orq-field-hint">
				“Ao criar” e “Antes de remover” recebem ORQUESTRA_ROOT_DIR, ORQUESTRA_FLOOR_DIR, ORQUESTRA_FLOOR_NAME e
				ORQUESTRA_FLOOR_BRANCH.
			</p>
			<div className="orq-form-actions">
				<button type="button" className="btn" onClick={onCancel}>Cancelar</button>
				<button type="submit" className="btn accent">Salvar automação</button>
			</div>
		</form>
	);
}
