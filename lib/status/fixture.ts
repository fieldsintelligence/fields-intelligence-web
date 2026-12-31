import {
  FIXTURE_NOW_ISO,
  inventedHealth,
  uptimeRobotFixture,
} from "./invented-fixture";
import { mapUptimeRobotToPage, type StatusPageModel } from "./map";
import { parseGetMonitorsResponse } from "./schema";

function fixturePayloadAt(now: Date): unknown {
  const newest = Math.floor(now.getTime() / 1000);
  const fixtureNewest = Date.parse(FIXTURE_NOW_ISO) / 1000;
  const shift = newest - fixtureNewest;
  if (shift === 0) return uptimeRobotFixture;
  return {
    ...uptimeRobotFixture,
    monitors: uptimeRobotFixture.monitors.map((monitor) => ({
      ...monitor,
      response_times: monitor.response_times.map((sample) => ({
        ...sample,
        datetime: sample.datetime + shift,
      })),
    })),
  };
}

export function fixturePageModel(now = new Date(FIXTURE_NOW_ISO)): StatusPageModel {
  const parsed = parseGetMonitorsResponse(fixturePayloadAt(now));
  if (!parsed) throw new Error("status unavailable");
  return mapUptimeRobotToPage(parsed, {
    now,
    health: inventedHealth,
    stale: false,
    source: "fixture",
  });
}
