import test from "node:test";
import assert from "node:assert/strict";
import * as fs from "node:fs/promises";
import path from "node:path";
import os from "node:os";
import { moveNote } from "../src/main/move-note.ts";

test("Nota vinculada preserva origem em erro e recusa colisão, links e destinos externos", async t => {
	const root = await fs.mkdtemp(path.join(os.tmpdir(),"orq-nota-"));
	t.after(() => fs.rm(root,{recursive:true,force:true}));
	const source = path.join(root,"página.md");
	const dir = path.join(root,"notas");
	const dest = path.join(dir,"página.md");
	await fs.mkdir(dir);
	await fs.writeFile(source,"Olá");
	const save = async () => {};
	await assert.rejects(moveNote(source, os.tmpdir(), [root],"Olá",save), /fora das raízes/);
	await assert.rejects(moveNote(source,dir,[root],"antiga",save), /mudou/);
	await fs.symlink(source, path.join(root,"atalho.md"));
	await assert.rejects(moveNote(path.join(root,"atalho.md"),dir,[root],"Olá",save), /regular/);
	await assert.rejects(moveNote(source,dir,[root],"Olá",async()=>{throw Error("falha")}),/falha/);
	await assert.rejects(fs.stat(dest),{code:"ENOENT"});
	await fs.writeFile(dest,"Outra");
	await assert.rejects(moveNote(source,dir,[root],"Olá",save),{code:"EEXIST"});
	assert.equal(await fs.readFile(source,"utf8"),"Olá");
	assert.equal(await fs.readFile(dest,"utf8"),"Outra");
});

test("Nota vinculada muda de pasta e preserva o conteúdo",async t=>{
	const root = await fs.mkdtemp(path.join(os.tmpdir(),"orq-mover-"));
	t.after(() => fs.rm(root,{recursive:true,force:true}));
	const source = path.join(root,"olá.txt");
	const dir = path.join(root,"novo");
	await fs.mkdir(dir);
	await fs.writeFile(source,"ação");
	let saved = "";
	const dest = await moveNote(source,dir,[root],"ação",async newPath=>{saved=newPath;});
	assert.equal(saved,path.join(dir,"olá.txt"));
	assert.equal(await fs.readFile(dest,"utf8"),"ação");
	await assert.rejects(fs.stat(source),{code:"ENOENT"});
});
