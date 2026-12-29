import { ChoiceField } from "../../../components/ChoiceField.tsx";
import { ArrowDownToLine, ArrowUpFromLine, Ellipsis, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import type { Partitura } from "../../../../../shared/types.ts";
import { handleRovingKeyDown, plural } from "../../../shared/ui-format.ts";
import { exportLayouts, importLayouts, MAX_LAYOUT_BYTES } from "../model/layout-file.ts";

type ImportScope = Partitura["scope"];

interface Props {
	items: readonly Partitura[];
	importScope: ImportScope;
	onImportScopeChange: (scope: ImportScope) => void;
	onImport: (text: string) => boolean;
}

export function LayoutFiles({ items, importScope, onImportScopeChange, onImport }: Props) {
	const [open, setOpen] = useState(false);
	const [pending, setPending] = useState<{ text: string; names: string[] } | null>(null);
	const [error, setError] = useState("");
	const anchor = useRef<HTMLDivElement>(null);
	const trigger = useRef<HTMLButtonElement>(null);
	const input = useRef<HTMLInputElement>(null);
	const reset = () => {
		setPending(null);
		setError("");
		setOpen(false);
		trigger.current?.focus();
	};

	useEffect(() => {
		if (!open) return;
		const outside = (event: Event) => {
			if (event.target instanceof Node && !anchor.current?.contains(event.target)) {
				setOpen(false);
				setPending(null);
				setError("");
			}
		};
		document.addEventListener("pointerdown", outside, true);
		document.addEventListener("focusin", outside, true);
		return () => {
			document.removeEventListener("pointerdown", outside, true);
			document.removeEventListener("focusin", outside, true);
		};
	}, [open]);

	const read = async (file: File) => {
		try {
			if (file.size > MAX_LAYOUT_BYTES) throw new Error("O limite é de 1 MB por arquivo.");
			const text = await file.text();
			const names = importLayouts(text).map((p) => p.name);
			setPending({ text, names });
		} catch (err) {
			setError(err instanceof Error ? err.message : "Não foi possível ler o arquivo.");
		}
	};

	const download = () => {
		try {
			const blob = new Blob([exportLayouts(items)], { type: "application/json" });
			const url = URL.createObjectURL(blob);
			const link = document.createElement("a");
			link.href = url;
			link.download = "orquestra-partituras.json";
			link.click();
			window.setTimeout(() => URL.revokeObjectURL(url), 10000);
			reset();
		} catch (err) {
			setError(err instanceof Error ? err.message : "Não foi possível exportar.");
		}
	};

	return (
		<div ref={anchor} className="score-files" onKeyDown={(e) => {
			if (open && e.key === "Escape") {
				e.preventDefault();
				e.stopPropagation();
				reset();
			}
			if (open && !pending) handleRovingKeyDown(e, '[role="menuitem"]:not(:disabled)', { orientation: "vertical" });
		}}>
			<button ref={trigger} className="icon-btn" type="button" title="Importar ou exportar layouts"
				aria-label="Importar ou exportar layouts" aria-haspopup="menu" aria-expanded={open}
				onClick={() => open ? reset() : setOpen(true)}>
				<Ellipsis size={16} />
			</button>
			<input hidden ref={input} type="file" accept=".json,application/json" aria-label="Arquivo de partituras"
				onChange={(e) => {
					const file = e.target.files?.[0];
					e.target.value = "";
					setError("");
					if (file) void read(file);
				}} />
			{open && <div className="score-file-popup">
				{pending ? <>
					<strong>
						Importar {plural(pending.names.length, "partitura", "partituras")}{" "}
						{importScope === "global" ? "no escopo global" : "neste workspace"}?
					</strong>
					<ul>{pending.names.map((name, i) => <li key={i}>{name}</li>)}</ul>
					<label style={{ display: "flex", alignItems: "center", gap: 6, fontSize: 15, marginBottom: 6 }}>
						<span>Escopo:</span>
						<ChoiceField
							aria-label="Escopo ao importar"
							className="orq-select"
							style={{ minHeight: 40, fontSize: 16, flex: 1 }}
							value={importScope}
							onChange={(e) => onImportScopeChange(e.target.value as ImportScope)}
						>
							<option value="workspace">Deste workspace</option>
							<option value="global">Global</option>
						</ChoiceField>
					</label>
					<p>O canvas não será alterado. Nomes repetidos recebem um número.</p>
					<div className="orq-form-actions">
						<button autoFocus type="button" className="btn btn-sm" onClick={reset}>Cancelar</button>
						<button type="button" className="btn btn-sm accent" onClick={() => {
							onImport(pending.text);
							reset();
						}}>Importar</button>
					</div>
				</> : <>
					<div role="menu" aria-label="Arquivos de partituras">
						<button autoFocus role="menuitem" type="button" onClick={() => input.current?.click()}>
							<ArrowUpFromLine size={14} /> Importar layouts…
						</button>
						<button role="menuitem" type="button" disabled={!items.length} onClick={download}>
							<ArrowDownToLine size={14} /> Exportar resultados ({items.length})
						</button>
					</div>
					<p>O JSON inclui nomes, descrições, posições, cores e conexões. Comandos, sessões, URLs e conteúdos ficam de fora.</p>
				</>}
				{error && <div role="alert" className="orq-alert orq-alert-error">
					<span>{error}</span>
					<button className="icon-btn" aria-label="Dispensar erro" type="button" onClick={() => setError("")}>
						<X size={12} />
					</button>
				</div>}
			</div>}
		</div>
	);
}
