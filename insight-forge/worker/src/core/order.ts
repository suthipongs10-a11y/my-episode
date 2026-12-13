import { usdToMicro } from "./money";
import type { FieldError, JobOrder, Registry } from "./registry";

const REPO_RE = /^[A-Za-z0-9](?:[A-Za-z0-9-]{0,38})\/[A-Za-z0-9._-]{1,100}$/;
const REF_RE = /^(?!\/)(?!.*\.\.)(?!.*\/\/)[A-Za-z0-9._\/-]{1,200}$/;

/** Validates the order header (SPEC section 5), then the job type's own params. */
export function validateOrder(
  input: unknown,
  registry: Registry,
  allowedRepos: readonly string[],
  opts: { owner?: boolean } = {},
): { order: JobOrder | null; errors: FieldError[] } {
  const errors: FieldError[] = [];
  if (typeof input !== "object" || input === null || Array.isArray(input)) {
    return { order: null, errors: [{ field: "", message: "order must be a JSON object" }] };
  }
  const o = input as Record<string, unknown>;
  const str = (field: string, max: number) => {
    const v = o[field];
    if (typeof v !== "string" || v.trim() === "") errors.push({ field, message: "required, non-empty string" });
    else if (v.length > max) errors.push({ field, message: `must be at most ${max} characters` });
  };
  str("type", 64);
  str("title", 200);
  str("repo", 140);
  str("ref", 200);
  str("requested_by", 64);

  const known = new Set(["type", "title", "repo", "ref", "requested_by", "max_cost_usd", "params"]);
  for (const k of Object.keys(o)) if (!known.has(k)) errors.push({ field: k, message: "unknown field" });

  if (typeof o.repo === "string" && o.repo !== "") {
    if (!REPO_RE.test(o.repo)) errors.push({ field: "repo", message: 'must look like "owner/name"' });
    else if (!allowedRepos.some((r) => r.toLowerCase() === (o.repo as string).toLowerCase())) {
      errors.push({ field: "repo", message: "repo is not in the owner's allowed list (PWA settings)" });
    }
  }
  if (typeof o.ref === "string" && o.ref !== "" && !REF_RE.test(o.ref)) {
    errors.push({ field: "ref", message: "not a valid branch name or commit" });
  }
  if (usdToMicro(o.max_cost_usd) === null) {
    errors.push({ field: "max_cost_usd", message: "required, a non-negative number of USD" });
  }
  if (typeof o.params !== "object" || o.params === null || Array.isArray(o.params)) {
    errors.push({ field: "params", message: "required, an object" });
  }

  const found = typeof o.type === "string" ? registry.get(o.type) : undefined;
  const type = found && !found.internal && (!found.ownerOnly || opts.owner) ? found : undefined;
  if (typeof o.type === "string" && o.type !== "" && !type) {
    errors.push({
      field: "type",
      message: `unknown job type. Available: ${registry.listPublic().map((t) => t.id).join(", ")}`,
    });
  }
  if (errors.length > 0 || !type) return { order: null, errors };

  const order = o as unknown as JobOrder;
  const typeErrors = type.validate(order).map((e) => ({ ...e, field: e.field.startsWith("params") ? e.field : `params.${e.field}` }));
  return typeErrors.length > 0 ? { order: null, errors: typeErrors } : { order, errors: [] };
}
