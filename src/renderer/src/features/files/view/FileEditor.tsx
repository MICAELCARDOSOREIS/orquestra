import { useState } from "react";
import type { IFileExplorerUseCases } from "../usecase/IFileExplorerUseCases.ts";
import { useFileEditor } from "../viewmodel/useFileEditor.ts";

export interface FileEditorProps {
	path: string;
	useCases?: IFileExplorerUseCases;
	onClose: () => void;
}

export function FileEditor({ path, useCases, onClose }: FileEditorProps) {
	const vm = useFileEditor(path, useCases);
	const [confirming, setConfirming] = useState(false);
	const name = path.split("/").at(-1) ?? path;

	const close = () => {
		if (vm.dirty && !confirming) {
			setConfirming(true);
			return;
		}
		vm.discard();
		onClose();
	};

	return (
		<div
			className="file-editor"
			onKeyDown={(e) => {
				if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "s") {
					e.preventDefault();
					e.stopPropagation();
					if (vm.dirty) void vm.save();
				}
			}}
		>
			<div className="file-tree-bar">
				<span className="file-editor-name" title={path}>
					{name}
					{vm.dirty && " · não salvo"}
				</span>
				{confirming ? (
					<>
						<span>Descartar alterações?</span>
						<button type="button" className="btn btn-sm danger" onClick={close}>Descartar</button>
						<button type="button" className="btn btn-sm" autoFocus onClick={() => setConfirming(false)}>Continuar</button>
					</>
				) : (
					<>
						<button type="button" className="btn btn-sm" onClick={close}>Fechar</button>
						<button type="button" className="btn btn-sm accent" disabled={!vm.dirty || vm.saving} onClick={() => void vm.save()}>
							{vm.saving ? "Salvando…" : "Salvar"}
						</button>
					</>
				)}
			</div>
			{vm.error && (
				<div role="alert" className="file-tree-error">
					{vm.error}{" "}
					{vm.conflict && (
						<button type="button" className="btn btn-sm" onClick={() => void vm.reload()}>
							Recarregar e perder o que escrevi
						</button>
					)}
				</div>
			)}
			{vm.text !== null && (
				<textarea
					className="file-editor-text"
					aria-label={`Editar ${name}`}
					spellCheck={false}
					wrap="off"
					value={vm.text}
					onChange={(e) => {
						setConfirming(false);
						vm.setText(e.target.value);
					}}
				/>
			)}
		</div>
	);
}
