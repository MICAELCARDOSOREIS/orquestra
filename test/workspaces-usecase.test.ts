import assert from "node:assert/strict";
import test from "node:test";
import { createDefaultState } from "../src/main/store.ts";
import { MemoryWorkspaceDataSource } from "../src/renderer/src/features/workspaces/infra/MemoryWorkspaceDataSource.ts";
import { WorkspaceUseCases } from "../src/renderer/src/features/workspaces/usecase/WorkspaceUseCases.ts";
import { DomainError, ValidationError } from "../src/renderer/src/shared/errors/domain-errors.ts";

test("WorkspaceUseCases cria, renomeia, cria espaço e bloqueia exclusão do último workspace", async () => {
	const initial = createDefaultState("/home/teste");
	const ds = new MemoryWorkspaceDataSource(initial, "/home/teste");
	const useCases = new WorkspaceUseCases(ds);

	const boot = await useCases.bootstrap();
	assert.equal(boot.state.workspaces.length, 1);

	assert.throws(
		() => useCases.createWorkspace(boot.state, { name: "  ", rootDir: "/tmp" }),
		ValidationError,
	);
	await assert.rejects(
		() => useCases.deleteWorkspace(boot.state, boot.state.workspaces[0]!.id),
		DomainError,
	);

	const { state: s1, created } = useCases.createWorkspace(boot.state, {
		name: "Backend",
		rootDir: "/home/teste/backend",
		groupName: "Projetos",
	});
	assert.equal(s1.workspaces.length, 2);
	assert.equal(created.floors.length, 1);
	assert.equal(created.floors[0]?.isGround, true);
	assert.equal(created.groupName, "Projetos");

	const s2 = useCases.renameWorkspace(s1, created.id, "Backend v2");
	assert.equal(s2.workspaces.find((w) => w.id === created.id)?.name, "Backend v2");

	ds.activePtys["term-x"] = { workspaceId: created.id, pid: 777 };
	const s3 = await useCases.deleteWorkspace(s2, created.id);
	assert.equal(s3.workspaces.length, 1);
	assert.deepEqual(ds.unloadedWorkspaces, [created.id]);
});
