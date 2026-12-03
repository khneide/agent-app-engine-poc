import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { z } from "zod";

export const surfaceDeclarationPath = "pb_hooks/app-surfaces.json";
const appOrigin = "http://127.0.0.1";
const route = z.string().refine(value => /^\/(?!\/)/.test(value) && !/[\\\s?#\p{Cc}]/u.test(value)
  && new URL(value, appOrigin).pathname === value, "Use a normalized absolute app path without a query or fragment.");
const surface = z.strictObject({ path: route });
const surfaceDeclaration = z.strictObject({ browser: surface.optional(), mcp: surface.optional() })
  .refine(value => value.browser || value.mcp, "Declare at least one app surface.");

export async function readSurfaceDeclaration(packageDir) {
  let bytes;
  try {
    bytes = await readFile(join(packageDir, surfaceDeclarationPath), "utf8");
  } catch (error) {
    if (error.code === "ENOENT") return;
    throw error;
  }
  try {
    return surfaceDeclaration.parse(JSON.parse(bytes));
  } catch (error) {
    throw new Error("Invalid " + surfaceDeclarationPath + ". " + error.message, { cause: error });
  }
}

function observedPaths(plan) {
  const browser = new Set();
  const mcp = new Set();
  for (const item of plan.cases) {
    for (const step of item.steps ?? item.candidateSteps) {
      if (step.action === "open") browser.add(new URL(step.path, appOrigin).pathname);
      if (step.action === "call") mcp.add(step.endpoint ?? "/mcp");
    }
  }
  return { browser, mcp };
}

export async function checkDeclaredSurfaces(packageDir, plan) {
  const declaration = await readSurfaceDeclaration(packageDir);
  if (!declaration) return;
  const { browser, mcp } = observedPaths(plan);
  if (declaration.browser ? !browser.has(declaration.browser.path) : browser.size > 0) {
    throw new Error("The browser entry in " + surfaceDeclarationPath + " must match an app page exercised by the acceptance checks.");
  }
  if (declaration.mcp ? mcp.size !== 1 || !mcp.has(declaration.mcp.path) : mcp.size > 0) {
    throw new Error("The MCP path in " + surfaceDeclarationPath + " must match the endpoint exercised by the acceptance checks.");
  }
}

export function legacySurfacesFromChecks(plan) {
  const { browser, mcp } = observedPaths(plan);
  if (mcp.size > 1) {
    throw new Error("The verified checks use multiple MCP endpoints. The app service requires a single declared MCP endpoint.");
  }
  const paths = {
    ...(browser.size > 0 && { browser: { path: browser.has("/") ? "/" : browser.values().next().value } }),
    ...(mcp.size > 0 && { mcp: { path: mcp.values().next().value } }),
  };
  if (Object.keys(paths).length === 0) return;
  return surfaceDeclaration.parse(paths);
}
