import assert from "node:assert/strict";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { checkDeclaredSurfaces, legacySurfacesFromChecks, surfaceDeclarationPath } from "./app-surfaces.mjs";

const plan = {
  cases: [
    { steps: [{ action: "open", path: "/items?week=2026-11-30" }] },
    {
      baseSteps: [{ action: "call", endpoint: "/old-mcp" }],
      candidateSteps: [{ action: "call", endpoint: "/new-mcp" }],
    },
  ],
};

test("candidate surface declarations match the independently checked paths", async t => {
  const root = await mkdtemp(join(tmpdir(), "engine-surfaces-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  await mkdir(join(root, "pb_hooks"));
  const manifest = join(root, surfaceDeclarationPath);
  const browser = { path: "/items" };
  await writeFile(manifest, JSON.stringify({ browser, mcp: { path: "/new-mcp" } }));
  await checkDeclaredSurfaces(root, plan);

  await writeFile(manifest, JSON.stringify({ browser, mcp: { path: "/old-mcp" } }));
  await assert.rejects(checkDeclaredSurfaces(root, plan), /MCP path.*endpoint exercised/);
  await writeFile(manifest, JSON.stringify({ browser: { path: "/" }, mcp: { path: "/new-mcp" } }));
  await assert.rejects(checkDeclaredSurfaces(root, plan), /browser entry.*app page exercised/);
  await writeFile(manifest, JSON.stringify({ browser: { path: "/\\example.invalid" } }));
  await assert.rejects(checkDeclaredSurfaces(root, plan), /Invalid pb_hooks\/app-surfaces.json/);
});

test("legacy surface discovery ignores base-only actions and rejects multiple MCP endpoints", () => {
  assert.deepEqual(legacySurfacesFromChecks(plan), {
    browser: { path: "/items" }, mcp: { path: "/new-mcp" },
  });
  assert.deepEqual(legacySurfacesFromChecks({ cases: [{
    baseSteps: [{ action: "open", path: "/" }],
    candidateSteps: [{ action: "call" }],
  }] }), { mcp: { path: "/mcp" } });
  assert.throws(() => legacySurfacesFromChecks({ cases: [
    ...plan.cases, { steps: [{ action: "call" }] },
  ] }), /multiple MCP endpoints/);
});
