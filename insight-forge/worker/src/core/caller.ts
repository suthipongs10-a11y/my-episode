/**
 * Who is asking for a state change.
 *
 *  - owner:  the PWA API behind Cloudflare Access. Built only in api/auth.ts.
 *  - mcp:    a tool call from Claude through the MCP server.
 *  - system: the Worker itself (cron, the job runner, the Claude gateway).
 *  - schedule: the scheduler acting on a schedule the owner created.
 *
 * Only `owner` may approve, reject, change a ceiling or change settings. A
 * `schedule` caller may approve only a run of its own schedule, through the
 * schedule approval in core/jobs.ts, within the ceiling the owner set on it.
 */
export type Caller =
  | { kind: "owner"; email: string }
  | { kind: "mcp"; client: string }
  | { kind: "system"; component: string }
  | { kind: "schedule"; scheduleId: string };

export function describeCaller(c: Caller): string {
  switch (c.kind) {
    case "owner":
      return `owner:${c.email}`;
    case "mcp":
      return `mcp:${c.client}`;
    case "system":
      return `system:${c.component}`;
    case "schedule":
      return `schedule:${c.scheduleId}`;
  }
}
