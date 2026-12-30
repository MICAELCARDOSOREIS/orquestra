import { ChoiceField } from "../ChoiceField.tsx";
import { setTerminalPrefs, TERMINAL_THEMES, type TerminalThemeId, useTerminalPrefs } from "./terminal-prefs.ts";

export function TerminalPrefsSettings() {
	const prefs = useTerminalPrefs();
	return (
		<>
			<label>
				Cores do terminal
				<ChoiceField
					className="orq-input"
					value={prefs.theme}
					onChange={(e) => setTerminalPrefs({ theme: e.target.value as TerminalThemeId })}
				>
					{Object.entries(TERMINAL_THEMES).map(([id, { label }]) => (
						<option key={id} value={id}>{label}</option>
					))}
				</ChoiceField>
			</label>
			<label>
				<input type="checkbox" checked={prefs.copyOnSelect} onChange={(e) => setTerminalPrefs({ copyOnSelect: e.target.checked })} />{" "}
				Copiar ao selecionar
			</label>
			<label>
				<input type="checkbox" checked={prefs.gpu} onChange={(e) => setTerminalPrefs({ gpu: e.target.checked })} />{" "}
				Acelerar pela GPU o terminal selecionado, com zoom em 100%
			</label>
		</>
	);
}
