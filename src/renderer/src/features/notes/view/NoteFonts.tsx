import { useEffect, useMemo, useState } from "react";
import { Check } from "lucide-react";
import { NoteMenu } from "./NoteMenu.tsx";

const fallback = ["Adwaita Mono", "Adwaita Sans", "Archivo", "DejaVu Sans", "Liberation Serif", "Noto Sans"];
const PAGE_SIZE = 40;
let cache: Promise<string[]> | undefined;
export const fontStyle = (name: string) => name ? JSON.stringify(name) + ", monospace" : "monospace";

export function NoteFonts({ font, change }: {font:string; change:(name:string)=>void}) {
	return <NoteMenu label="Fonte da nota" icon={<span>Aa</span>}>
		{close => <FontList font={font} select={name=>{change(name);close();}}/>}
	</NoteMenu>;
}

function FontList({font,select}:{font:string;select:(name:string)=>void}) {
	const [families,setFamilies] = useState(fallback);
	const [query,setQuery] = useState("");
	const [visibleCount,setVisibleCount] = useState(PAGE_SIZE);
	useEffect(()=>{
		cache ??= window.orquestra.listFontFamilies?.().catch(()=>[]) ?? Promise.resolve([]);
		void cache.then(list=>{if(list.length) setFamilies(list);});
	},[]);
	useEffect(()=>{
		setVisibleCount(PAGE_SIZE);
	},[query]);
	const filtered = useMemo(()=>{
		const q = query.toLowerCase().trim();
		if (!q) return families;
		return families.filter(s=>s.toLowerCase().includes(q));
	},[families,query]);
	const visible = useMemo(()=>{
		const slice = filtered.slice(0, visibleCount);
		if (font && filtered.includes(font) && !slice.includes(font)) {
			return [font, ...slice.slice(0, Math.max(0, visibleCount - 1))];
		}
		return slice;
	},[filtered,visibleCount,font]);
	const remaining = Math.max(0, filtered.length - visible.length);
	const item = (name:string) => <button type="button" role="menuitemradio" key={name} aria-checked={font===name}
		className="hud-submenu-item" style={{fontFamily:fontStyle(name)}} onClick={()=>select(name)}>
		<span>{name || "Padrão (monoespaçada)"}</span>{font===name && <Check size={13}/>}
	</button>;
	return <div className="note-font-list">
		<input type="search" autoFocus spellCheck={false} placeholder="Buscar fontes" aria-label="Buscar fontes" value={query}
			onChange={e=>setQuery(e.target.value)}
			onKeyDown={e=>{
				if(e.key==="Enter" && filtered[0]) { e.preventDefault();select(filtered[0]); }
				if(!["Escape","ArrowDown","ArrowUp"].includes(e.key)) e.stopPropagation();
			}}/>
		<div className="note-font-options">
			{!query.trim() && item("")}
			<div className="hud-submenu-header">
				{query.trim() ? `Resultados (${filtered.length})` : `Todas as fontes (${families.length})`}
			</div>
			{visible.map(item)}
			{remaining > 0 && (
				<button type="button" className="hud-submenu-item note-font-more"
					onClick={()=>setVisibleCount(c=>c+PAGE_SIZE)}>
					Mostrar mais ({remaining} restantes)
				</button>
			)}
			{!filtered.length && <div role="status" className="hud-submenu-meta">Nenhuma fonte encontrada</div>}
		</div>
	</div>;
}
