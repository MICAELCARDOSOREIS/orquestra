import { AlertTriangle } from "lucide-react";
import type { FormEvent, RefObject } from "react";
import { ChoiceField } from "../../../components/ChoiceField.tsx";
import type { RoleScope } from "../model/preset-model.ts";

export interface RoleFormProps {
	editingRoleId: string | null;
	name: string;
	nameError: string;
	prompt: string;
	promptError: string;
	scope: RoleScope;
	confirmDiscard: boolean;
	nameRef: RefObject<HTMLInputElement | null>;
	promptRef: RefObject<HTMLTextAreaElement | null>;
	onNameChange: (value: string) => void;
	onPromptChange: (value: string) => void;
	onScopeChange: (scope: RoleScope) => void;
	onContinueEditing: () => void;
	onDiscard: () => void;
	onSubmit: (e: FormEvent) => void;
}

/** Formulário de criação e edição de roles reutilizáveis para agentes. */
export function RoleForm({
	editingRoleId,
	name,
	nameError,
	prompt,
	promptError,
	scope,
	confirmDiscard,
	nameRef,
	promptRef,
	onNameChange,
	onPromptChange,
	onScopeChange,
	onContinueEditing,
	onDiscard,
	onSubmit,
}: RoleFormProps) {
	return (
		<form className="orq-form-card" noValidate onSubmit={onSubmit}>
			<h3 className="orq-form-title">{editingRoleId ? "Editar role" : "Nova role"}</h3>
			<div className="orq-form-grid">
				<div className="orq-field">
					<label className="orq-field-label" htmlFor="role-name-input">
						Nome da role
					</label>
					<input
						ref={nameRef}
						id="role-name-input"
						name="roleName"
						type="text"
						className="orq-input"
						placeholder="ex.: Especialista React/UX, Revisor QA"
						value={name}
						data-autofocus
						aria-invalid={nameError ? "true" : undefined}
						aria-describedby={nameError ? "role-name-error" : undefined}
						onChange={(e) => onNameChange(e.target.value)}
					/>
					{nameError && (
						<span id="role-name-error" className="orq-field-error">
							<AlertTriangle size={12} aria-hidden="true" />
							{nameError}
						</span>
					)}
				</div>
				<div className="orq-field">
					<label className="orq-field-label" htmlFor="role-scope-select">
						Escopo
					</label>
					<ChoiceField
						id="role-scope-select"
						className="orq-select"
						value={scope}
						onChange={(e) => onScopeChange(e.target.value as RoleScope)}
					>
						<option value="global">Global</option>
						<option value="workspace">Workspace atual</option>
					</ChoiceField>
				</div>
			</div>

			<div className="orq-field">
				<label className="orq-field-label" htmlFor="role-prompt-input">
					Prompt de instruções
				</label>
				<textarea
					ref={promptRef}
					id="role-prompt-input"
					name="rolePrompt"
					rows={4}
					className="orq-textarea orq-textarea-mono"
					value={prompt}
					aria-invalid={promptError ? "true" : undefined}
					aria-describedby={promptError ? "role-prompt-error" : undefined}
					onChange={(e) => onPromptChange(e.target.value)}
					placeholder="Defina responsabilidades, regras arquiteturais e critérios de entrega…"
				/>
				{promptError && (
					<span id="role-prompt-error" className="orq-field-error">
						<AlertTriangle size={12} aria-hidden="true" />
						{promptError}
					</span>
				)}
			</div>

			{confirmDiscard && (
				<div className="orq-confirm-bar is-warn" role="region" aria-label="Descartar rascunho">
					<span>Descartar alterações não salvas desta role?</span>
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
					{editingRoleId ? "Atualizar role" : "Criar role"}
				</button>
			</div>
		</form>
	);
}
