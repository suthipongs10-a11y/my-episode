import { Registry } from "../core/registry";
import { echoJobType } from "./echo";
import { planJobType } from "./plan";
import { promptBatchJobType } from "./prompt_batch";
import { sceneJobType } from "./scene";
import { spriteJobType } from "./sprite";
import { imageJobType } from "./image";
import { voiceJobType } from "./voice";
import { propJobType } from "./prop";
import { seoJobType } from "./seo";
import { trendJobType } from "./trend";
import { promoJobType } from "./promo";

/** The one place job types are plugged in. Core never imports a job type. */
export function buildRegistry(): Registry {
  return new Registry().register(echoJobType).register(promptBatchJobType).register(sceneJobType).register(planJobType).register(spriteJobType)
    .register(imageJobType)
    .register(voiceJobType)
    .register(propJobType)
    .register(seoJobType)
    .register(trendJobType)
    .register(promoJobType);
}
