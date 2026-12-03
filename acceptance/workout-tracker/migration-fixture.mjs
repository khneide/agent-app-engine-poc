import { rename, writeFile } from "node:fs/promises";
import { join } from "node:path";

export async function installMigrationFixture(candidateDir) {
  await writeFile(join(candidateDir, "pb_migrations", "1796238902_change_fixture_repetitions.js"), `
migrate((app) => {
    for (const set of app.findRecordsByFilter("workout_sets", "exercise = 'migration squat'", "", 0, 0)) {
        set.set("repetitions", set.getInt("repetitions") + 1);
        app.save(set);
        console.log("Changed existing repetitions to " + set.getInt("repetitions"));
    }
}, (app) => {
    for (const set of app.findRecordsByFilter("workout_sets", "exercise = 'migration squat'", "", 0, 0)) {
        set.set("repetitions", set.getInt("repetitions") - 1);
        app.save(set);
    }
});
`);
  await rename(join(candidateDir, "start"), join(candidateDir, "start-pocketbase"));
  await writeFile(join(candidateDir, "start"), `#!/bin/sh
set -eu
package="$(dirname "$0")"
data="$4"
if [ -f "$data/fixture-startup" ]; then
  "$package/runtime/pocketbase" migrate up --dir="$data" --migrationsDir="$package/pb_migrations"
  if [ "$(cat "$data/fixture-startup")" = fail ]; then
    echo "Fixture stopped after migration" >&2
    exit 23
  fi
  exec node "$package/hold.cjs" "$data"
fi
exec "$package/start-pocketbase" "$@"
`, { mode: 0o700 });
  await writeFile(join(candidateDir, "hold.cjs"), `
const { writeFileSync } = require("node:fs");
const { join } = require("node:path");
process.on("SIGTERM", () => process.exit(0));
writeFileSync(join(process.argv[2], "fixture-pid"), String(process.pid));
setInterval(() => {}, 100);
`);
}
