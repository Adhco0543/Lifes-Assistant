import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { viewportScenarios, scenarioLabel } from "./viewport-scenarios.mjs";

for (const scenario of viewportScenarios) {
  console.info(`SIGNED-IN SMOKE ${scenarioLabel(scenario)}`);
  const result = spawnSync(process.execPath, ["tests/migration-smoke.mjs"], {
    stdio: "inherit", env: { ...process.env, APP_TEST_WIDTH: String(scenario.width), APP_TEST_HEIGHT: String(scenario.height), APP_TEST_PHONE: String(scenario.touch), APP_TEST_TEXT_ZOOM: String(Boolean(scenario.textZoom)) },
  });
  assert.equal(result.status, 0, `Signed-in smoke failed at ${scenarioLabel(scenario)}`);
}
