import { AlertTriangle, FolderOpen, FolderPlus } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { ModalDialog } from "./ModalDialog.tsx";

interface NewWorkspaceDialogProps {
	open: boolean;
	defaultDir: string;
	onClose: () => void;
	onCreate: (name: string, rootDir: string) => void;
}

export function NewWorkspaceDialog({
	open,
	defaultDir,
	onClose,
	onCreate,
}: NewWorkspaceDialogProps) {
	const [name, setName] = useState("");
	const [rootDir, setRootDir] = useState(defaultDir);
	const [nameError, setNameError] = useState("");
	const [dirError, setDirError] = useState("");
	const nameRef = useRef<HTMLInputElement>(null);
	const dirRef = useRef<HTMLInputElement>(null);

	useEffect(() => {
		if (!open) return;
		setName("");
		setRootDir(defaultDir);
		setNameError("");
		setDirError("");
	}, [open, defaultDir]);

	const handlePick = async () => {
		const picked = await window.orquestra.pickDirectory(rootDir || defaultDir);
		if (!picked) return;
		setRootDir(picked);
		setDirError("");
		if (!name.trim()) {
			const base = picked.split("/").filter(Boolean).pop();
			if (base) {
				setName(base);
				setNameError("");
			}
		}
	};

	const handleSubmit = (e: React.FormEvent) => {
		e.preventDefault();
		const cleanName = name.trim();
		const cleanDir = rootDir.trim();
		let hasErr = false;

		if (!cleanName) {
			setNameError("Informe um nome para o workspace.");
			hasErr = true;
		} else {
			setNameError("");
		}

		if (!cleanDir) {
			setDirError("Escolha a pasta raiz do workspace.");
			hasErr = true;
		} else {
			setDirError("");
		}

		if (hasErr) {
			if (!cleanName) nameRef.current?.focus();
			else dirRef.current?.focus();
			return;
		}

		onCreate(cleanName, cleanDir);
		onClose();
	};

	return (
		<ModalDialog
			open={open}
			size="sm"
			title="Novo workspace"
			subtitle="Associe um diretório raiz ao novo canvas de trabalho"
			ariaLabel="Novo workspace"
			closeLabel="Fechar novo workspace"
			icon={<FolderPlus size={17} />}
			onRequestClose={onClose}
			onClose={onClose}
			autoFocusSelector="#ws-name-input"
		>
			<form className="orq-form-card" noValidate onSubmit={handleSubmit}>
				<div className="orq-field">
					<label className="orq-field-label" htmlFor="ws-name-input">
						Nome
					</label>
					<input
						ref={nameRef}
						id="ws-name-input"
						name="workspaceName"
						type="text"
						className="orq-input"
						placeholder="ex.: orquestra, backend-api"
						value={name}
						data-autofocus
						aria-invalid={nameError ? "true" : undefined}
						aria-describedby={nameError ? "ws-name-error" : undefined}
						onChange={(e) => {
							setName(e.target.value);
							if (nameError) setNameError("");
						}}
					/>
					{nameError && (
						<span id="ws-name-error" className="orq-field-error">
							<AlertTriangle size={12} aria-hidden="true" />
							{nameError}
						</span>
					)}
				</div>

				<div className="orq-field">
					<label className="orq-field-label" htmlFor="ws-dir-input">
						Diretório raiz
					</label>
					<div className="field-row">
						<input
							ref={dirRef}
							id="ws-dir-input"
							name="workspaceDir"
							type="text"
							className="orq-input orq-input-mono"
							spellCheck={false}
							value={rootDir}
							aria-invalid={dirError ? "true" : undefined}
							aria-describedby={dirError ? "ws-dir-error" : undefined}
							onChange={(e) => {
								setRootDir(e.target.value);
								if (dirError) setDirError("");
							}}
						/>
						<button type="button" className="btn" onClick={() => void handlePick()}>
							<FolderOpen size={14} aria-hidden="true" />
							Pasta
						</button>
					</div>
					{dirError && (
						<span id="ws-dir-error" className="orq-field-error">
							<AlertTriangle size={12} aria-hidden="true" />
							{dirError}
						</span>
					)}
				</div>

				<div className="orq-form-actions">
					<button type="button" className="btn" onClick={onClose}>
						Cancelar
					</button>
					<button type="submit" className="btn accent">
						Criar workspace
					</button>
				</div>
			</form>
		</ModalDialog>
	);
}
