import assert from "node:assert/strict";
import test from "node:test";
import { arrangeColumns, arrangeTwoByTwo, snapshot, tile, splitBox, neighborCard } from "../src/shared/layout.ts";
import { createDefaultState, sanitizeState } from "../src/main/store.ts";
import { zoomAtPoint } from "../src/shared/canvas-math.ts";

const stage = {width:1500,height:920};
const view = {x:80,y:-50,zoom:1};
const node = createDefaultState("/home/teste").workspaces[0]!.nodes[0]!;
test("grade mantém posições bloqueadas sem cobrir outros cartões", () => {
	const nodes = Array.from({length:5},(_,i)=>({...node,id:String(i),positionLocked:i===0}));
	const before = snapshot(nodes);
	const result = tile(nodes,stage,view);
	assert.equal(result.size,4);
	assert.ok(!result.has("0"));
	const boxes = [nodes[0]!,...result.values()];
	for (const [i,a] of boxes.entries()) for (const b of boxes.slice(i+1)) {
		assert.ok(a.x+a.width<=b.x || b.x+b.width<=a.x || a.y+a.height<=b.y || b.y+b.height<=a.y);
	}
	assert.deepEqual(snapshot(nodes),before);
});
test("as duas orientações de divisão preservam um intervalo e respeitam a câmera",()=>{
	for(const zoom of [.7,1,1.25]) {
		const camera={...view,zoom};
		const left=splitBox("left",stage,camera), right=splitBox("right",stage,camera);
		const top=splitBox("top",stage,camera), bottom=splitBox("bottom",stage,camera);
		assert.ok(left.x+left.width<right.x && top.y+top.height<bottom.y);
		assert.ok(Math.abs(left.x*zoom+view.x-16)<1);
		assert.ok(Math.abs(top.y*zoom+view.y-132)<1);
	}
});
test("zoom livre, tamanho da fonte e bloqueio sobrevivem à restauração",()=>{
	const state=createDefaultState("/home/teste");
	const ws=state.workspaces[0]!;
	ws.viewport=zoomAtPoint(view,.12,{x:100,y:100});
	assert.equal(ws.viewport.zoom,.12);
	const camera={...ws.viewport};
	// Limites gravados por versões antigas deixam de valer.
	Object.assign(ws.viewport,{limits:[.7,1.25]});
	const first=ws.nodes[0]!;
	if(first.kind!=="terminal") throw new Error("Terminal inicial ausente");
	first.terminalFont=21;
	first.positionLocked=true;
	const clean=sanitizeState(state,"/home/teste").workspaces[0]!;
	assert.deepEqual(clean.viewport,camera);
	const saved=clean.nodes[0]!;
	assert.ok(saved.kind==="terminal" && saved.positionLocked && saved.terminalFont===21);
});

test("neighborCard navega nas quatro direções e dá volta circular no modo foco",()=>{
	const cards = [
		{id:"a",x:0,y:0,width:400,height:300},
		{id:"b",x:500,y:0,width:400,height:300},
		{id:"c",x:0,y:400,width:400,height:300},
		{id:"d",x:500,y:400,width:400,height:300},
	];
	assert.equal(neighborCard(cards[0]!,cards,"right")?.id,"b");
	assert.equal(neighborCard(cards[0]!,cards,"down")?.id,"c");
	assert.equal(neighborCard(cards[3]!,cards,"left")?.id,"c");
	assert.equal(neighborCard(cards[3]!,cards,"up")?.id,"b");
	assert.equal(neighborCard(cards[1]!,cards,"right")?.id,"c");
	assert.equal(neighborCard(cards[0]!,cards,"left")?.id,"d");
	assert.equal(neighborCard(cards[2]!,cards,"down")?.id,"b");
	assert.equal(neighborCard(cards[0]!,cards,"up")?.id,"d");
	assert.equal(neighborCard(cards[0]!,cards.slice(0,1),"right"),null);
});

test("arrangeColumns e arrangeTwoByTwo respeitam gap e cartões bloqueados",()=>{
	const locked = {...node,id:"c0",positionLocked:true,x:-500,y:-500,width:300,height:200};
	const nodes = [locked,...Array.from({length:3},(_,i)=>({...node,id:`c${i+1}`,positionLocked:false,x:0,y:0,width:400,height:300}))];
	const cols = arrangeColumns(nodes,stage,view,48);
	assert.equal(cols.size,3);
	assert.ok(!cols.has("c0"));
	const c1 = cols.get("c1")!;
	const c2 = cols.get("c2")!;
	const c3 = cols.get("c3")!;
	assert.equal(c1.y,c2.y);
	assert.equal(c2.y,c3.y);
	assert.ok(c2.x - (c1.x + c1.width) >= 48);

	const grid2 = arrangeTwoByTwo(nodes,stage,view,16);
	assert.equal(grid2.size,3);
	const g1 = grid2.get("c1")!;
	const g2 = grid2.get("c2")!;
	const g3 = grid2.get("c3")!;
	assert.equal(g1.y,g2.y);
	assert.ok(g3.y > g1.y);
	assert.ok(g2.x - (g1.x + g1.width) >= 16);

	// Quando um cartão bloqueado ocupa a origem, nenhum cartão móvel deve sobrepor ele.
	const blocking = {...node,id:"blk",positionLocked:true,x:0,y:0,width:400,height:300};
	const avoided = arrangeColumns([blocking,...nodes.slice(1)],stage,view,28);
	for (const box of avoided.values()) {
		assert.ok(
			box.x + box.width <= blocking.x ||
			blocking.x + blocking.width <= box.x ||
			box.y + box.height <= blocking.y ||
			blocking.y + blocking.height <= box.y,
		);
	}

	const tiledTight = tile(nodes.slice(1),stage,view,16);
	const tiledWide = tile(nodes.slice(1),stage,view,48);
	assert.ok(tiledWide.get("c2")!.width < tiledTight.get("c2")!.width);
});
