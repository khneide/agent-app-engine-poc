import { withScenario } from "./lifecycle.mjs";
import {
  expectBrowserBreakdown, expectBrowserTotal, expectHistory, expectMcpTotal,
  inBrowser, logSets, mixed, nextWeek, viewWeek, week,
} from "./workouts.mjs";

const baseCounts = { squat: 1, row: 1 };
const extraSquat = ["2026-12-02", "squat", "6", "working", "65 kg"];
const warmUp = [nextWeek, "deadlift", "8", "warm-up", "0 lb"];

async function expectBrowserReport(page, monday, sets, count, countsByExercise) {
  await viewWeek(page, monday);
  await expectHistory(page, monday, sets, { exactText: true });
  await expectBrowserTotal(page, monday, count);
  await expectBrowserBreakdown(page, monday, countsByExercise);
}

export async function logBaseWorkout(baseURL, phase = "before upgrade") {
  await inBrowser(baseURL, phase, async page => {
    await logSets(page, mixed);
    await expectBrowserTotal(page, week, 2);
  });
  await expectMcpTotal(baseURL, week, 2, phase);
}

export async function expectUpgradedWorkout(baseURL, phase = "after upgrade") {
  await inBrowser(baseURL, phase, page => expectBrowserReport(page, week, mixed, 2, baseCounts));
  await expectMcpTotal(baseURL, week, 2, phase, baseCounts);
}

export async function runWorkoutUpdateChecks(basePackageDir, packageDir) {
  await withScenario(basePackageDir, "Workout update over stored data", async ({ baseURL, restart }) => {
    await logBaseWorkout(baseURL);
    await restart(packageDir);
    await expectUpgradedWorkout(baseURL);
    await restart();
    await expectUpgradedWorkout(baseURL, "after restarting the upgraded app");
    console.log("PASS Review records logged before the summary was added");

    const extraSquatPhase = "after logging another squat working set";
    const counts = { squat: 2, row: 1 };
    await inBrowser(baseURL, extraSquatPhase, async page => {
      await logSets(page, [extraSquat], { existing: mixed });
      await expectBrowserReport(page, week, [...mixed, extraSquat], 3, counts);
    });
    await expectMcpTotal(baseURL, week, 3, extraSquatPhase, counts);
    console.log("PASS A later working set contributes to the same exercise");

    const emptyPhase = "in the empty week";
    await inBrowser(baseURL, emptyPhase, page => expectBrowserReport(page, nextWeek, [], 0, {}));
    await expectMcpTotal(baseURL, nextWeek, 0, emptyPhase, {});

    const warmUpPhase = "in the week containing only a warm-up";
    await inBrowser(baseURL, warmUpPhase, async page => {
      await logSets(page, [warmUp], { monday: nextWeek });
      await expectBrowserReport(page, nextWeek, [warmUp], 0, {});
    });
    await expectMcpTotal(baseURL, nextWeek, 0, warmUpPhase, {});
    console.log("PASS A week has no working sets");
  });
}
