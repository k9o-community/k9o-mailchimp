import { describe, expect, test } from "bun:test";
import { handlers, type HandlerDeps } from "../src/handlers.ts";
import { MAILCHIMP_API_ROLE, type AuthenticatedSender, type SenderRequest } from "../src/outbound.ts";

type Call = { role: string; req: SenderRequest };

function deps(body: unknown = {}): { deps: HandlerDeps; calls: Call[]; upserts: string[] } {
  const calls: Call[] = [];
  const upserts: string[] = [];
  const sender: AuthenticatedSender = {
    async send(role, req) {
      calls.push({ role, req });
      return { status: 200, headers: {}, body: JSON.stringify(body) };
    },
  };
  return { deps: { sender, tables: { async upsert(t) { upserts.push(t); } } }, calls, upserts };
}

const LIST = "a1b2c3d4e5";

describe("each function dispatches to its operation", () => {
  test("list_audiences: GET /3.0/lists with the page", async () => {
    const d = deps({ lists: [], total_items: 0 });
    await handlers.list_audiences({ count: 5, offset: 10 }, d.deps);
    expect(d.calls[0]!.role).toBe(MAILCHIMP_API_ROLE);
    expect(d.calls[0]!.req.method).toBe("GET");
    expect(d.calls[0]!.req.url).toStartWith("/3.0/lists?count=5&offset=10");
  });

  test("list_members: GET members of the audience with status and since", async () => {
    const d = deps({ members: [], total_items: 0 });
    await handlers.list_members({ audienceId: LIST, status: "pending", sinceLastChanged: "2026-11-01T00:00:00Z" }, d.deps);
    expect(d.calls[0]!.req.url).toStartWith(`/3.0/lists/${LIST}/members?`);
    expect(d.calls[0]!.req.url).toContain("status=pending");
    expect(d.calls[0]!.req.url).toContain("since_last_changed=");
  });

  test("subscribe: PUT /members/{hash} with status_if_new", async () => {
    const d = deps({ id: "x", email_address: "a@b.co", status: "pending" });
    const r = await handlers.subscribe({ audienceId: LIST, email: "a@b.co", statusIfNew: "pending", mergeFields: { FNAME: "A" } }, d.deps);
    expect(r.status).toBe("pending");
    expect(d.calls[0]!.req.method).toBe("PUT");
    expect(JSON.parse(d.calls[0]!.req.body!)).toMatchObject({ status_if_new: "pending", merge_fields: { FNAME: "A" } });
  });

  test("unsubscribe: PATCH status unsubscribed", async () => {
    const d = deps({});
    await handlers.unsubscribe({ audienceId: LIST, email: "a@b.co" }, d.deps);
    expect(d.calls[0]!.req.method).toBe("PATCH");
    expect(JSON.parse(d.calls[0]!.req.body!)).toEqual({ status: "unsubscribed" });
  });

  test("update_tags: POST /tags with active and inactive", async () => {
    const d = deps({});
    const r = await handlers.update_tags({ audienceId: LIST, email: "a@b.co", add: ["x"], remove: ["y"] }, d.deps);
    expect(r).toEqual({ added: ["x"], removed: ["y"] });
    expect(d.calls[0]!.req.url).toEndWith("/tags");
    expect(JSON.parse(d.calls[0]!.req.body!).tags).toEqual([{ name: "x", status: "active" }, { name: "y", status: "inactive" }]);
  });

  test("list_campaigns: GET /3.0/campaigns with status and send time", async () => {
    const d = deps({ campaigns: [], total_items: 0 });
    await handlers.list_campaigns({ status: "sent", sinceSendTime: "2026-11-01T00:00:00Z" }, d.deps);
    expect(d.calls[0]!.req.url).toStartWith("/3.0/campaigns?");
    expect(d.calls[0]!.req.url).toContain("status=sent");
  });

  test("campaign_report: GET /3.0/reports/{id}", async () => {
    const d = deps({ id: "camp0001", emails_sent: 5 });
    const r = await handlers.campaign_report({ campaignId: "camp0001" }, d.deps);
    expect(r.emailsSent).toBe(5);
    expect(d.calls[0]!.req.url).toBe("/3.0/reports/camp0001");
  });

  test("sync_subscribers, sync_campaigns and sync_segments write to their own tables", async () => {
    const a = deps({ lists: [{ id: "aud00001", name: "A" }], members: [{ id: "h1", email_address: "a@b.co", status: "subscribed" }], total_items: 1 });
    await handlers.sync_subscribers({}, a.deps);
    expect(a.upserts).toEqual(["subscribers"]);
    const b = deps({ lists: [{ id: "aud00001", name: "A" }], segments: [{ id: 5, name: "S", type: "static" }], total_items: 1 });
    await handlers.sync_segments({}, b.deps);
    expect(b.upserts).toEqual(["segments"]);
    const c = deps({ campaigns: [{ id: "camp0009", type: "regular", status: "save" }], total_items: 1 });
    await handlers.sync_campaigns({}, c.deps);
    expect(c.upserts).toEqual(["campaigns"]);
  });

  test("a missing payload is an empty one: validation answers, not a crash", async () => {
    const d = deps();
    await expect(handlers.list_members(undefined, d.deps)).rejects.toMatchObject({ code: "MAILCHIMP_VALIDATION_ERROR" });
    await expect(handlers.campaign_report(null, d.deps)).rejects.toMatchObject({ code: "MAILCHIMP_VALIDATION_ERROR" });
    expect(d.calls).toHaveLength(0);
  });
});
