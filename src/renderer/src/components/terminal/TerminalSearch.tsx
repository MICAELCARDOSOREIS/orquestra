import type { SearchAddon } from "@xterm/addon-search";
import { ChevronDown, ChevronUp, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";

const DECORATIONS = {
	matchBackground: "#614a19",
	matchOverviewRuler: "#fbbf24",
	activeMatchBackground: "#b45309",
	activeMatchColorOverviewRuler: "#fbbf24",
};

export function TerminalSearch({ addon, onClose }: { addon: SearchAddon; onClose: () => void }) {
	const [query, setQuery] = useState("");
	const [result, setResult] = useState({ resultIndex: -1, resultCount: 0 });
	const inputRef = useRef<HTMLInputElement>(null);

	useEffect(() => {
		inputRef.current?.focus();
		const sub = addon.onDidChangeResults(setResult);
		return () => {
			sub.dispose();
			addon.clearDecorations();
		};
	}, [addon]);

	const find = (text: string, back: boolean, incremental = false) => {
		if (!text) {
			addon.clearDecorations();
			setResult({ resultIndex: -1, resultCount: 0 });
			return;
		}
		if (back) addon.findPrevious(text, { decorations: DECORATIONS });
		else addon.findNext(text, { decorations: DECORATIONS, incremental });
	};

	return (
		<div className="terminal-search" role="search" onPointerDown={(e) => e.stopPropagation()} onClick={(e) => e.stopPropagation()}>
			<input
				ref={inputRef}
				className="orq-input"
				aria-label="Buscar no terminal"
				placeholder="Buscar no terminal"
				spellCheck={false}
				value={query}
				onChange={(e) => {
					setQuery(e.target.value);
					find(e.target.value, false, true);
				}}
				onKeyDown={(e) => {
					e.stopPropagation();
					if (e.key === "Enter") {
						e.preventDefault();
						find(query, e.shiftKey);
					} else if (e.key === "Escape") {
						e.preventDefault();
						onClose();
					}
				}}
			/>
			<span role="status" className="terminal-search-count">
				{!query ? "" : result.resultCount === 0 ? "Nada" : result.resultIndex < 0 ? `${result.resultCount}+` : `${result.resultIndex + 1}/${result.resultCount}`}
			</span>
			<button type="button" className="card-mini-btn" aria-label="Resultado anterior" disabled={!query} onClick={() => find(query, true)}>
				<ChevronUp size={13} />
			</button>
			<button type="button" className="card-mini-btn" aria-label="Próximo resultado" disabled={!query} onClick={() => find(query, false)}>
				<ChevronDown size={13} />
			</button>
			<button type="button" className="card-mini-btn" aria-label="Fechar busca" onClick={onClose}>
				<X size={13} />
			</button>
		</div>
	);
}
