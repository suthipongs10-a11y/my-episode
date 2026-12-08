import { messageText } from "./claude/client";
import { getSettings } from "./core/budget";
import { ForgeError, invalid } from "./core/errors";
import { finish, getJob } from "./core/jobs";
import { microToUsd } from "./core/money";
import type { Estimate, JobOrder } from "./core/registry";
import type { Services } from "./context";
import { draftParams, MAX_REQUEST_CHARS, parseDraft, PLAN_CAP_MICRO, PLAN_TYPE_ID, planRequestParams, type PlanDraft } from "./jobtypes/plan";

/**
 * The order page: the owner types a request in the Forge app, a planning call
 * drafts an order for TARGET_TYPE, and the owner edits and runs it.
 *
 * The planning call is a small job of its own. This module only prepares it
 * and runs it: proposing and approving it is done by the owner API route,
 * which is the only place approval may happen (CLAUDE.md rule 1).
 */

export const TARGET_TYPE = "prompt.batch";

export interface PlanJob {
  order: JobOrder;
  estimate: Estimate;
  capMicro: number;
  /** Runs the approved, running plan job and returns the draft for the app. */
  execute(jobId: string): Promise<unknown>;
}

export async function preparePlan(svc: Services, request: unknown): Promise<PlanJob> {
  if (typeof request !== "string" || request.trim() === "") throw invalid("พิมพ์สิ่งที่ต้องการก่อน");
  if (request.length > MAX_REQUEST_CHARS) throw invalid(`คำขอยาวเกิน ${MAX_REQUEST_CHARS} ตัวอักษร`);
  const target = svc.registry.get(TARGET_TYPE);
  const planType = svc.registry.get(PLAN_TYPE_ID);
  if (!target || !planType) throw new ForgeError("not_configured", "the planner is not set up", 503);
  const repo = (await getSettings(svc.db)).allowed_repos[0];
  if (!repo) throw invalid("เพิ่ม repo อย่างน้อยหนึ่งรายการในหน้าตั้งค่าก่อน");

  const order: JobOrder = {
    type: PLAN_TYPE_ID,
    title: `ร่างใบสั่งงาน: ${request.trim().replace(/\s+/g, " ").slice(0, 80)}`,
    repo,
    ref: "main",
    requested_by: "forge-app",
    max_cost_usd: microToUsd(PLAN_CAP_MICRO),
    params: { request },
  };

  return {
    order,
    estimate: planType.estimate(order, { pricing: svc.pricing }),
    capMicro: PLAN_CAP_MICRO,
    async execute(jobId) {
      let draft: PlanDraft;
      try {
        const message = await svc.gateway.messages(jobId, planRequestParams(request, target, svc.pricing), {});
        if (message.stop_reason === "refusal") throw new ForgeError("refused", "โมเดลปฏิเสธคำขอนี้ ลองเขียนคำขอใหม่", 422);
        if (message.stop_reason === "max_tokens") throw new ForgeError("plan_failed", "ร่างยาวเกินกำหนด ลองแบ่งคำขอให้เล็กลง", 422);
        try {
          draft = parseDraft(messageText(message));
        } catch {
          throw new ForgeError("plan_failed", "ร่างใบสั่งงานไม่สำเร็จ ลองใหม่อีกครั้ง", 502);
        }
      } catch (e) {
        try {
          await finish(svc.db, jobId, { status: "failed", error: e instanceof Error ? e.message : "planning failed" }, svc.now());
        } catch {
          // Already ended, e.g. stopped by a ceiling.
        }
        throw e;
      }
      await finish(svc.db, jobId, { status: "succeeded", result: { summary: `${draft.items.length} items drafted for ${TARGET_TYPE} with ${draft.model}` } }, svc.now());
      const done = await getJob(svc.db, jobId);
      return {
        plan_job_id: jobId,
        plan_cost_usd: microToUsd(done.spent_micro),
        feasible: draft.feasible && draft.items.length > 0,
        warnings: draft.warnings,
        order: { type: TARGET_TYPE, title: draft.title, repo, ref: "main", requested_by: "forge-app", max_cost_usd: 0, params: draftParams(draft) },
      };
    },
  };
}
