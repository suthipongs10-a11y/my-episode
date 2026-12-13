import { Registry } from "../core/registry";
import { echoJobType } from "./echo";
import { planJobType } from "./plan";
import { promptBatchJobType } from "./prompt_batch";
import { sceneJobType } from "./scene";
import { spriteJobType } from "./sprite";

/** The one place job types are plugged in. Core never imports a job type. */
export function buildRegistry(): Registry {
  return new Registry().register(echoJobType).register(promptBatchJobType).register(sceneJobType).register(planJobType).register(spriteJobType);
}
