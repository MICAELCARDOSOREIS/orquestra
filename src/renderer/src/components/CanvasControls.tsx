import { useState } from "react";
import { Grid2X2, Hand, Magnet, Maximize2, Redo2, Undo2, Layers, Copy, Lock, Unlock, RotateCcw } from "lucide-react";
import {
	CANVAS_PREF_KEYS,
	safeReadStorageJson,
	safeWriteStorage,
} from "../../../shared/preferences.ts";
import type { CanvasNode } from "../../../shared/types.ts";
import { ModalDialog } from "./ModalDialog.tsx";
import "./CanvasControls.css";

export type Mode = "assist" | "free" | "grid";
export const defaults = {
	mode:"assist" as Mode, snap:true, guides:true, split:true, hide:false, scale:100,
	tone:"Grafite", color:"#80baff", topX:0, topY:0, bottomX:0, bottomY:0,
};
export type Preferences = typeof defaults;
export function useCanvasPreferences() {
	const [prefs,set] = useState<Preferences>(() => {
		const saved = safeReadStorageJson<Partial<Preferences>>(
			window.localStorage,
			CANVAS_PREF_KEYS.layout,
			{},
		);
		return { ...defaults, ...(typeof saved === "object" && saved !== null ? saved : {}) };
	});
	function update(patch:Partial<Preferences>) {
		const next = {...prefs,...patch};
		safeWriteStorage(window.localStorage, CANVAS_PREF_KEYS.layout, JSON.stringify(next));
		set(next);
	}
	return {prefs,update};
}

const modes = [
	["assist", "Assistido", Magnet, "Evita sobreposições ao soltar."],
	["free", "Livre", Hand, "Posicione e sobreponha à vontade."],
	["grid", "Grade", Grid2X2, "Distribui os cartões em linhas e colunas."],
	["focus", "Foco", Maximize2, "Amplia o cartão atual. Esc para voltar."],
] as const;
export function CanvasControls({prefs,update,node,close,mode,focus,limits,limit,undo,redo,lock,duplicate,layouts,group,grid,toggleGrid,font,changeFont}:{
	prefs:Preferences; update:(patch:Partial<Preferences>)=>void; node:CanvasNode|null;
	close:()=>void; mode:(name:Mode)=>void; focus:(()=>void)|undefined; limits:[number,number];
	limit:(range:[number,number])=>void; undo? :()=>void; redo?:()=>void; lock:()=>void;
	duplicate:()=>void; layouts:()=>void; group?:(name:string)=>void; grid:boolean; toggleGrid:()=>void;
	font:number; changeFont:(value:number|undefined)=>void;
}) {
	const [name,setName]=useState("");
	return <ModalDialog open title="Organização do canvas" size="lg" onClose={close} onRequestClose={close}
		footer={<button type="button" className="btn accent" onClick={close}>Concluir</button>}>
		<div className="layout-controls">
			<div className="layout-modes">{modes.map(([key,title,Icon,hint]) =>
				<button type="button" key={key} aria-pressed={prefs.mode===key} disabled={key==="focus" && !focus}
					onClick={()=>key==="focus"?focus?.():mode(key)}>
					<Icon size={21}/><strong>{title}</strong><small>{hint}</small>
				</button>)}</div>
			<div className="layout-actions">
				<button disabled={!undo} onClick={undo}><Undo2/> Desfazer</button>
				<button disabled={!redo} onClick={redo}><Redo2/> Refazer</button>
				<button onClick={layouts}><Layers/> Salvar ou aplicar layout</button>
			</div>
			{node && <section><h3>{node.name}</h3>
				<div className="layout-actions">
					<button onClick={lock}>{node.positionLocked?<Unlock/>:<Lock/>}{node.positionLocked?"Desbloquear posição":"Bloquear posição"}</button>
					{node.kind==="terminal" && <button onClick={duplicate}><Copy/> Duplicar terminal</button>}
				</div>
				{node.kind==="terminal" && <label>Fonte deste terminal
					<input type="range" min="10" max="32" value={font} onChange={e=>changeFont(+e.target.value)}/>
					<output>{font} px</output>
					<button aria-label="Usar fonte global" title="Usar fonte global" onClick={()=>changeFont(undefined)}><RotateCcw/></button>
				</label>}
			</section>}
			{group && <form onSubmit={e=>{e.preventDefault();if(name.trim())group(name.trim());}}>
				<input className="orq-input" required aria-label="Nome do projeto" placeholder="Nome do projeto" value={name} onChange={e=>setName(e.target.value)}/>
				<button type="submit">Agrupar seleção</button>
			</form>}
			<section><h3>Movimento e zoom</h3>
				<label><input type="checkbox" checked={grid} onChange={toggleGrid}/> Grade de pontos</label>
				{([["snap","Alinhamento magnético"],["guides","Linhas-guia"],["split","Dividir a tela ao arrastar um terminal até a borda"]] as const).map(([key,label])=>
					<label key={key}><input type="checkbox" disabled={prefs.mode!=="assist"} checked={prefs.mode==="assist" && prefs[key]} onChange={()=>update({[key]:!prefs[key]})}/>{label}</label>)}
				{limits.map((value,i)=><label key={i}>{i?"Zoom máximo":"Zoom mínimo"}
					<input type="range" min={i?100:25} max={i?200:100} step="5" value={Math.round(value*100)}
						onChange={e=>limit(i?[limits[0],+e.target.value/100]:[+e.target.value/100,limits[1]])}/>
					<output>{Math.round(value*100)}%</output></label>)}
			</section>
			<section><h3>Aparência e barras</h3>
				<label>Escala da interface<input type="range" value={prefs.scale} min={85} max={130} step={5} onChange={e=>update({scale:+e.target.value})}/><output>{prefs.scale}%</output></label>
				<div className="layout-actions">{["Grafite","Marinho","Ameixa"].map(tone=>
					<button key={tone} aria-pressed={prefs.tone===tone} onClick={()=>update({tone})}>{tone}</button>)}
					<label>Cor de destaque<input type="color" value={prefs.color} onChange={e=>update({color:e.target.value})}/></label></div>
				<label><input type="checkbox" checked={prefs.hide} onChange={()=>update({hide:!prefs.hide})}/> Ocultar barras inativas</label>
				<button onClick={()=>update({topX:0,topY:0,bottomX:0,bottomY:0})}><RotateCcw/> Repor posição das barras</button>
			</section>
		</div>
	</ModalDialog>;
}
