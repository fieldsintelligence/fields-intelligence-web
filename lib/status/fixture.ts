import {
  FIXTURE_NOW_ISO,
  inventedHealth,
  uptimeRobotFixture,
} from "../../src/fixtures/uptimerobot-status.fixture";
import { mapUptimeRobotToPage, type StatusPageModel } from "./map";
import { parseGetMonitorsResponse } from "./schema";

export function fixturePageModel(now = new Date(FIXTURE_NOW_ISO)): StatusPageModel {
  const parsed = parseGetMonitorsResponse(uptimeRobotFixture);
  if (!parsed) throw new Error("status unavailable");
  return mapUptimeRobotToPage(parsed, {
    now,
    health: inventedHealth,
    stale: false,
    source: "fixture",
  });
}
