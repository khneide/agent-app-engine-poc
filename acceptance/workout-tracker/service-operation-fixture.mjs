export const workoutMcpPath = "/workout-mcp";

const exerciseList = `
const weeklyExercises = {
    name: "weeklyExercises",
    description: "List exercises with working sets in the given week.",
    annotations: { readOnlyHint: true },
    inputSchema: weeklyTotals.inputSchema,
    outputSchema: {
        type: "object", required: ["exercises"], additionalProperties: false,
        properties: { exercises: { type: "array", items: { type: "string" } } },
    },
};
`;

// Reuse the workout app and its record operations. These tools and the dispatch
// trace are fixture-only so the standalone reference keeps its documented surface.
export async function addGatewayFixture(workspace, {
  revised = false, declareWrite = true, receiptCases = false, receipts = true, declareReplay = receipts,
  browser = true, listExercises = revised,
} = {}) {
  const path = "pb_hooks/mcp.js";
  const minimumExercise = revised ? 2 : 1;
  if (receiptCases) {
    await workspace.replaceSource("pb_hooks/workouts.js", "    app.save(record);", "    app.save(record);\n    return record;");
  }
  for (const method of ["GET", "POST"]) {
    await workspace.replaceSource("pb_hooks/main.pb.js", `routerAdd("${method}", "/mcp",`,
      `routerAdd("${method}", "${workoutMcpPath}",`);
  }
  await workspace.writeSource("pb_hooks/app-surfaces.json", JSON.stringify({
    ...(browser && { browser: { path: "/" } }), mcp: { path: workoutMcpPath },
  }));
  await workspace.replaceSource(path, '    inputSchema: {', `    inputSchema: {
        $id: "https://workout.example/operation-input",
        $schema: "http://json-schema.org/draft-07/schema#",`);
  await workspace.replaceSource(path, "\nfunction rpcError(", `
const recordWorkoutSet = {
    name: "recordWorkoutSet",
    description: "Log a working set without a weight.",
    ${declareWrite ? `annotations: { readOnlyHint: false, idempotentHint: ${declareReplay} },` : ""}
    inputSchema: {
        $id: "https://workout.example/operation-input",
        type: "object", required: ["date", "exercise", "repetitions"], unevaluatedProperties: false,
        $defs: { repetitions: { type: "integer", minimum: 1 } },
        properties: {
            date: { type: "string", format: "date" },
            exercise: { type: "string", minLength: ${minimumExercise} },
            repetitions: { $ref: "#/$defs/repetitions" },
            weightUnit: false,
        },
    },
    outputSchema: {
        type: "object", required: ["saved"${receiptCases ? ', "id"' : ""}], additionalProperties: false,
        properties: { saved: { const: true }${receiptCases ? ', id: { type: "string" }' : ""} },
    },
};
${listExercises ? exerciseList : ""}
function logCall(app, params) {
    const path = app.dataDir() + "/mcp-dispatch.json";
    let calls = [];
    try { calls = JSON.parse(toString($os.readFile(path))); } catch {}
    calls.push({ name: params.name, requestId: params._meta?.["app-engine/requestId"] });
    $os.writeFile(path, JSON.stringify(calls), 384);
}

function toolResult(value) {
    return { structuredContent: value, content: [{ type: "text", text: JSON.stringify(value) }] };
}

function toolError(message) {
    return { isError: true, content: [{ type: "text", text: message }] };
}

function rpcError(`);
  await workspace.replaceSource(path, "            result = { tools: [weeklyTotals] };", `
            result = params?.cursor === "remaining"
                ? { tools: [recordWorkoutSet${listExercises ? ", weeklyExercises" : ""}] }
                : { tools: [weeklyTotals], nextCursor: "remaining" };`);
  await workspace.replaceSource(path, "            const { workingSets } = workouts.weeklyReport", `
            if (args.weekStarting === "2026-12-07") {
                result = toolResult({ workingSets: "0" });
                break;
            }
            const { workingSets } = workouts.weeklyReport`);
  await workspace.replaceSource(path, '        case "tools/call": {', `        case "tools/call": {
            logCall(event.app, params);
            if (params.name === recordWorkoutSet.name) {
                ${receipts ? 'const writes = require(__hooks + "/app-engine-write.js");' : ""}
                const write = (app, args) => {
                    const form = {
                        date: args.date, exercise: args.exercise, repetitions: String(args.repetitions),
                        setType: "working", weight: "", weightUnit: "",
                    };
                    const problem = workouts.setError(form);
                    if (problem || form.exercise.length < ${minimumExercise}) {
                        throw new Error(problem || "Enter a longer exercise name.");
                    }
                    ${receiptCases ? 'const record = ' : ""}workouts.saveSet(app, form);
                    ${receiptCases ? 'if (args.exercise === "rollback fixture") throw new Error("Fixture failed after saving.");' : ""}
                    return { saved: true${receiptCases ? ", id: record.id" : ""} };
                };
                try {
                    result = ${receipts ? "writes.apply(event.app, params, write)" : "toolResult(write(event.app, params.arguments ?? {}))"};
                } catch (error) {
                    result = toolError(error.message);
                }
                ${receiptCases ? `const receipt = result._meta?.["app-engine/writeReceipt"];
                if (receipt?.requestId === "lost-reply" && !receipt.replayed) {
                    // The transaction finished; deliberately cut the reply short.
                    event.response.header().set("Content-Length", "1000");
                    return event.blob(200, "application/json", toBytes('{"jsonrpc":"2.0",'));
                }` : ""}
                break;
            }
${listExercises ? `            if (params.name === weeklyExercises.name) {
                const week = params.arguments?.weekStarting;
                if (!workouts.isMonday(week)) {
                    result = toolError("Provide a Monday date.");
                    break;
                }
                const exercises = new Set(workouts.weeklyReport(event.app, week).entries
                    .filter(entry => entry.setType === "working").map(entry => entry.exercise));
                result = toolResult({ exercises: Array.from(exercises).sort() });
                break;
            }
` : ""}`);
}
