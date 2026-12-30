import { AlertTriangle, Check } from "lucide-react";
import type { FormEvent, RefObject } from "react";
import type { TerminalPresetId } from "../../../../../shared/types.ts";
import { PRESET_ACCENT_PALETTE } from "../model/preset-model.ts";
import { getAccentContrastColor } from "./preset-view-helpers.ts";

export interface PresetFormProps {
	editingPresetId: TerminalPresetId | null;
	label: string;
	labelError: string;
	command: string;
	accent: string;
	description: string;
	account: string;
	maestro: boolean;
	chat: boolean;
	quickStart: boolean;
	confirmDiscard: boolean;
	labelRef: RefObject<HTMLInputElement | null>;
	onLabelChange: (value: string) => void;
	onCommandChange: (value: string) => void;
	onAccentChange: (value: string) => void;
	onDescriptionChange: (value: string) => void;
	onAccountChange: (value: string) => void;
	onMaestroChange: (checked: boolean) => void;
	onChatChange: (checked: boolean) => void;
	onQuickStartChange: (checked: boolean) => void;
	onContinueEditing: () => void;
	onDiscard: () => void;
	onSubmit: (e: FormEvent) => void;
}

/** Formulário de criação e edição de presets de terminal. */
export function PresetForm({
	editingPresetId,
	label,
	labelError,
	command,
	accent,
	description,
	account,
	maestro,
	chat,
	quickStart,
	confirmDiscard,
	labelRef,
	onLabelChange,
	onCommandChange,
	onAccentChange,
	onDescriptionChange,
	onAccountChange,
	onMaestroChange,
	onChatChange,
	onQuickStartChange,
	onContinueEditing,
	onDiscard,
	onSubmit,
}: PresetFormProps) {
	return (
		<form className="orq-form-card" noValidate onSubmit={onSubmit}>
			<div className="orq-form-header">
				<h3 className="orq-form-title">
					{editingPresetId ? "Editar preset" : "Novo preset customizado"}
				</h3>
				{editingPresetId ? (
					<span className="orq-badge orq-badge-mono">id: {editingPresetId}</span>
				) : (
					<span className="orq-field-hint">ID único gerado automaticamente</span>
				)}
			</div>

			<div className="orq-form-grid">
				<div className="orq-field">
					<label className="orq-field-label" htmlFor="preset-label-input">
						Rótulo
					</label>
					<input
						ref={labelRef}
						id="preset-label-input"
						name="presetLabel"
						type="text"
						className="orq-input"
						placeholder="ex.: Claude Opus, Codex Fast"
						value={label}
						data-autofocus
						aria-invalid={labelError ? "true" : undefined}
						aria-describedby={labelError ? "preset-label-error" : undefined}
						onChange={(e) => onLabelChange(e.target.value)}
					/>
					{labelError && (
						<span id="preset-label-error" className="orq-field-error">
							<AlertTriangle size={12} aria-hidden="true" />
							{labelError}
						</span>
					)}
				</div>

				<div className="orq-field">
					<label className="orq-field-label" htmlFor="preset-account-input">
						Conta / Perfil (opcional)
					</label>
					<input
						id="preset-account-input"
						name="presetAccount"
						type="text"
						className="orq-input"
						placeholder="ex.: trabalho, pessoal"
						value={account}
						onChange={(e) => onAccountChange(e.target.value)}
					/>
				</div>
			</div>

			<div className="orq-field">
				<label className="orq-field-label" htmlFor="preset-cmd-input">
					Comando CLI
				</label>
				<input
					id="preset-cmd-input"
					name="presetCommand"
					type="text"
					className="orq-input orq-input-mono"
					spellCheck={false}
					placeholder="ex.: claude --model opus, agy, codex (vazio = shell padrão)"
					value={command}
					onChange={(e) => onCommandChange(e.target.value)}
				/>
			</div>

			<div className="orq-field">
				<label className="orq-field-label" htmlFor="preset-desc-input">
					Descrição (opcional)
				</label>
				<input
					id="preset-desc-input"
					name="presetDescription"
					type="text"
					className="orq-input"
					placeholder="Breve resumo de quando usar este preset"
					value={description}
					onChange={(e) => onDescriptionChange(e.target.value)}
				/>
			</div>

			<fieldset className="orq-fieldset">
				<legend className="orq-legend">Cor de destaque</legend>
				<div className="orq-swatch-row">
					{PRESET_ACCENT_PALETTE.map((hex) => {
						const selected = accent.toLowerCase() === hex.toLowerCase();
						const checkColor = getAccentContrastColor(hex);
						return (
							<button
								key={hex}
								type="button"
								className="orq-swatch-btn"
								aria-label={`Selecionar cor ${hex}`}
								aria-pressed={selected}
								style={{ background: hex, color: checkColor }}
								onClick={() => onAccentChange(hex)}
							>
								{selected && <Check size={14} strokeWidth={3} aria-hidden="true" />}
							</button>
						);
					})}
					<input
						id="preset-accent-hex"
						type="text"
						aria-label="Cor hexadecimal do preset"
						className="orq-input orq-input-mono"
						spellCheck={false}
						style={{ width: 108, flex: "none" }}
						value={accent}
						onChange={(e) => onAccentChange(e.target.value)}
					/>
				</div>
			</fieldset>

			<div className="orq-checkbox-row-wrap">
				<label className="orq-checkbox-label">
					<input
						type="checkbox"
						checked={maestro}
						onChange={(e) => onMaestroChange(e.target.checked)}
					/>
					Perfil Maestro (orquestrador)
				</label>
				<label className="orq-checkbox-label">
					<input
						type="checkbox"
						checked={chat}
						onChange={(e) => onChatChange(e.target.checked)}
					/>
					Iniciar em modo Chat
				</label>
				<label className="orq-checkbox-label">
					<input
						type="checkbox"
						checked={quickStart}
						onChange={(e) => onQuickStartChange(e.target.checked)}
					/>
					Exibir no Quick Start
				</label>
			</div>

			{confirmDiscard && (
				<div className="orq-confirm-bar is-warn" role="region" aria-label="Descartar rascunho">
					<span>Descartar alterações não salvas deste preset?</span>
					<div className="orq-confirm-actions">
						<button
							type="button"
							className="btn btn-sm"
							autoFocus
							onClick={onContinueEditing}
						>
							Continuar editando
						</button>
						<button
							type="button"
							className="btn btn-sm danger"
							onClick={onDiscard}
						>
							Descartar
						</button>
					</div>
				</div>
			)}

			<div className="orq-form-actions">
				<button type="button" className="btn" onClick={onDiscard}>
					Cancelar
				</button>
				<button type="submit" className="btn accent">
					{editingPresetId ? "Atualizar preset" : "Criar preset"}
				</button>
			</div>
		</form>
	);
}
