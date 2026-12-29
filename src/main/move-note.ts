import * as fs from "node:fs/promises";
import path from "node:path";
import { assertInsideAllowedRoots } from "./fs-git.ts";

/** Publica o destino sem sobrescrever outro arquivo. Só retira a origem após salvar o vínculo. */
export async function moveNote(source: string, folder: string, roots: string[], content: string,
	persist: (destination: string) => Promise<void>) {
	if (!roots.length || !/\.(md|txt|markdown)$/i.test(source)) throw new Error("Arquivo de nota inválido.");
	const original = await assertInsideAllowedRoots(source, roots);
	const directory = await assertInsideAllowedRoots(folder, roots);
	if (!(await fs.lstat(source)).isFile()) throw new Error("Selecione um arquivo regular.");
	const destination = path.join(directory, path.basename(original));
	if (destination === original) return destination;
	const info = await fs.stat(original);
	if (info.size > 64000 || !(await fs.readFile(original)).equals(Buffer.from(content))) {
		throw new Error("O arquivo mudou ou a sincronização ainda não terminou. Confira a nota antes de mover.");
	}
	// link é exclusivo e falha sem alterar a origem entre sistemas de arquivos.
	await fs.link(original, destination);
	try {
		await persist(destination);
	} catch (err) {
		await fs.unlink(destination);
		throw err;
	}
	const current = await fs.lstat(original);
	if (current.ino !== info.ino || current.dev !== info.dev) throw new Error("Origem alterada. Confira os dois caminhos.");
	await fs.unlink(original);
	return destination;
}
