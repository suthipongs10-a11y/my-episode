import { Registry } from "../core/registry";
import { echoJobType } from "./echo";

/** The one place job types are plugged in. Core never imports a job type. */
export function buildRegistry(): Registry {
  return new Registry().register(echoJobType);
}
