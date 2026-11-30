import { describe, expect, test } from "bun:test";
import { handlers, type HandlerDeps } from "../src/handlers.ts";
import { MAILCHIMP_SETTINGS, type MailchimpSettings } from "../src/settings.ts";
import { PAGE_SIZE, campaignWindowStart, syncCampaigns, syncSegments, syncSubscribers, type SyncTables } from "../src/sync.ts";
import type { AuthenticatedSender, SenderRequest } from "../src/outbound.ts";

const NOW = new Date("2026-11-11T12:00:00.000Z");
const now = () => NOW;
const DAY = 86_400_000;

type Upsert = { table: string; rows: Record<string, unknown>[]; conflictTarget: string[] };

function fakeTables() {
  const upserts: Upsert[] = [];
  const store = new Map<string, Map<string, Record<string, unknown>>>();
  const tables: SyncTables = {
    async upsert(table, values, opts) {
      const rows = Array.isArray(values) ? values : [values];
      upserts.push({ table, rows, conflictTarget: opts.conflictTarget });
      const t = store.get(table) ?? new Map();
      store.set(table, t);
      for (const r of rows) t.set(opts.conflictTarget.map((c) => String(r[c])).join("|"), { ...r });
    },
  };
  return { tables, upserts, store };
}

/** A fake Mailchimp: routes a path-relative request to a handler returning JSON. */
function fakeMailchimp(route: (url: URL, req: SenderRequest) => { status?: number; json?: unknown }) {
  const requests: SenderRequest[] = [];
  const sender: AuthenticatedSender = {
    async send(_role, req) {
      requests.push(req);
      const r = route(new URL(req.url, "https://x.invalid"), req);
      return { status: r.status ?? 200, headers: {}, body: JSON.stringify(r.json ?? {}) };
    },
  };
  return { sender, requests };
}

const member = (i: number, over: Record<string, unknown> = {}) => ({
  id: `h${String(i).padStart(4, "0")}`,
  email_address: `u${i}@acme.test`,
  status: "subscribed",
  merge_fields: { FNAME: `U${i}` },
  tags: [{ id: 1, name: "vip" }],
  last_changed: "2026-11-01T08:00:00+00:00",
  ...over,
});

describe("syncSubscribers", () => {
  test("upserts into subscribers, conflict target (audience_id, email_hash), with the spec fields; pages through every page", async () => {
    const total = PAGE_SIZE * 2 + 5;
    const m = fakeMailchimp((url) => {
      const offset = Number(url.searchParams.get("offset"));
      const count = Number(url.searchParams.get("count"));
      const items = Array.from({ length: Math.max(0, Math.min(count, total - offset)) }, (_, k) => member(offset + k));
      return { json: { members: items, total_items: total } };
    });
    const t = fakeTables();
    const r = await syncSubscribers(m.sender, t.tables, { ...MAILCHIMP_SETTINGS, audienceIds: ["aud12345"] }, { now });
    expect(r).toEqual({ upserted: total, skippedAudiences: [] });
    expect(m.requests.map((q) => new URL(q.url, "https://x.invalid").searchParams.get("offset"))).toEqual(["0", String(PAGE_SIZE), String(PAGE_SIZE * 2)]);
    expect(t.upserts).toHaveLength(3);
    for (const u of t.upserts) {
      expect(u.table).toBe("subscribers");
      expect(u.conflictTarget).toEqual(["audience_id", "email_hash"]);
    }
    expect(t.upserts[0]!.rows[0]).toEqual({
      email_hash: "h0000",
      email: "u0@acme.test",
      status: "subscribed",
      tags: '["vip"]',
      merge_fields: '{"FNAME":"U0"}',
      audience_id: "aud12345",
      updated_at: "2026-11-01T08:00:00+00:00",
    });
    expect(t.store.get("subscribers")!.size).toBe(total);
  });

  test("subscribers.email is stored trimmed and lower-cased; email_hash is left as Mailchimp's id", async () => {
    const m = fakeMailchimp(() => ({ json: { members: [member(1, { email_address: "  Mixed.Case@Acme.TEST \t", id: "abc123hash" })], total_items: 1 } }));
    const t = fakeTables();
    await syncSubscribers(m.sender, t.tables, { ...MAILCHIMP_SETTINGS, audienceIds: ["aud12345"] }, { now });
    expect(t.upserts[0]!.rows[0]).toMatchObject({ email: "mixed.case@acme.test", email_hash: "abc123hash" });
    expect(t.store.get("subscribers")!.get("aud12345|abc123hash")!["email"]).toBe("mixed.case@acme.test");
  });

  test("a second run updates the same rows and adds none", async () => {
    const m = fakeMailchimp(() => ({ json: { members: [member(1), member(2)], total_items: 2 } }));
    const t = fakeTables();
    const s = { ...MAILCHIMP_SETTINGS, audienceIds: ["aud12345"] };
    await syncSubscribers(m.sender, t.tables, s, { now });
    await syncSubscribers(m.sender, t.tables, s, { now });
    expect(t.store.get("subscribers")!.size).toBe(2);
  });

  test("an incremental run passes since as since_last_changed; none passes nothing", async () => {
    const m = fakeMailchimp(() => ({ json: { members: [], total_items: 0 } }));
    const s = { ...MAILCHIMP_SETTINGS, audienceIds: ["aud12345"] };
    await syncSubscribers(m.sender, fakeTables().tables, s, { now, since: "2026-11-10T00:00:00Z" });
    await syncSubscribers(m.sender, fakeTables().tables, s, { now });
    expect(new URL(m.requests[0]!.url, "https://x.invalid").searchParams.get("since_last_changed")).toBe("2026-11-10T00:00:00Z");
    expect(new URL(m.requests[1]!.url, "https://x.invalid").searchParams.has("since_last_changed")).toBe(false);
    await expect(syncSubscribers(m.sender, fakeTables().tables, s, { since: "yesterday" })).rejects.toMatchObject({ code: "MAILCHIMP_VALIDATION_ERROR" });
  });

  test("an empty audience_ids syncs every audience (paged); a missing audience is skipped and the others continue", async () => {
    const m = fakeMailchimp((url) => {
      if (url.pathname === "/3.0/lists") return { json: { lists: [{ id: "aud00001", name: "A" }, { id: "aud00002", name: "B" }, { id: "aud00003", name: "C" }], total_items: 3 } };
      if (url.pathname.startsWith("/3.0/lists/aud00002/")) return { status: 404, json: { title: "Resource Not Found" } };
      return { json: { members: [member(Number(url.pathname.split("/")[3]!.slice(-1)))], total_items: 1 } };
    });
    const t = fakeTables();
    const r = await syncSubscribers(m.sender, t.tables, MAILCHIMP_SETTINGS, { now });
    expect(r).toEqual({ upserted: 2, skippedAudiences: ["aud00002"] });
    expect(t.upserts.map((u) => u.rows[0]!["audience_id"])).toEqual(["aud00001", "aud00003"]);
  });

  test("any other failure stops the run", async () => {
    const m = fakeMailchimp(() => ({ status: 429, json: {} }));
    await expect(syncSubscribers(m.sender, fakeTables().tables, { ...MAILCHIMP_SETTINGS, audienceIds: ["aud12345"] }, { now })).rejects.toMatchObject({ code: "MAILCHIMP_RATE_LIMITED" });
  });
});

describe("syncSegments", () => {
  test("upserts into segments, conflict target segment_id, with the spec fields; pages through every page", async () => {
    const total = PAGE_SIZE + 1;
    const m = fakeMailchimp((url) => {
      const offset = Number(url.searchParams.get("offset"));
      const n = Math.min(PAGE_SIZE, total - offset);
      return { json: { segments: Array.from({ length: n }, (_, k) => ({ id: 1000 + offset + k, name: `S${offset + k}`, type: "saved", member_count: 10, updated_at: "2026-11-02T00:00:00+00:00" })), total_items: total } };
    });
    const t = fakeTables();
    const r = await syncSegments(m.sender, t.tables, { ...MAILCHIMP_SETTINGS, audienceIds: ["aud12345"] }, { now });
    expect(r.upserted).toBe(total);
    expect(t.upserts).toHaveLength(2);
    expect(t.upserts[0]!.table).toBe("segments");
    expect(t.upserts[0]!.conflictTarget).toEqual(["segment_id"]);
    expect(t.upserts[0]!.rows[0]).toEqual({ segment_id: "1000", audience_id: "aud12345", name: "S0", type: "saved", member_count: 10, updated_at: "2026-11-02T00:00:00+00:00" });
    expect(m.requests[0]!.url.startsWith("/3.0/lists/aud12345/segments?")).toBe(true);
  });
});

describe("syncCampaigns", () => {
  const campaigns = [
    { id: "camp0001", type: "regular", status: "sent", send_time: "2026-11-05T09:00:00+00:00", emails_sent: 100, settings: { subject_line: "Hello" } },
    { id: "camp0002", type: "regular", status: "save", send_time: "", emails_sent: 0, settings: { subject_line: "Draft" } },
  ];
  const route = (url: URL) => {
    if (url.pathname === "/3.0/campaigns") return { json: { campaigns, total_items: 2 } };
    if (url.pathname === "/3.0/reports/camp0001") return { json: { id: "camp0001", emails_sent: 98, opens: { opens_total: 40 }, clicks: { clicks_total: 12 }, bounces: { hard_bounces: 1, soft_bounces: 2 } } };
    return { status: 404, json: {} };
  };

  test("upserts into campaigns, conflict target campaign_id; sent campaigns carry report counts, others null; roas is null", async () => {
    const m = fakeMailchimp(route);
    const t = fakeTables();
    const r = await syncCampaigns(m.sender, t.tables, MAILCHIMP_SETTINGS, { now });
    expect(r.upserted).toBe(2);
    expect(t.upserts).toHaveLength(1);
    expect(t.upserts[0]!.table).toBe("campaigns");
    expect(t.upserts[0]!.conflictTarget).toEqual(["campaign_id"]);
    expect(t.upserts[0]!.rows).toEqual([
      { campaign_id: "camp0001", subject: "Hello", send_time: "2026-11-05T09:00:00+00:00", type: "regular", status: "sent", opens: 40, clicks: 12, bounces: 3, recipients: 98, roas: null, updated_at: NOW.toISOString() },
      { campaign_id: "camp0002", subject: "Draft", send_time: "", type: "regular", status: "save", opens: null, clicks: null, bounces: null, recipients: 0, roas: null, updated_at: NOW.toISOString() },
    ]);
    // Only the sent campaign has its report read.
    expect(m.requests.filter((q) => q.url.startsWith("/3.0/reports/")).map((q) => q.url)).toEqual(["/3.0/reports/camp0001"]);
  });

  test("a sent campaign whose report is missing keeps null counts and does not stop the run", async () => {
    const m = fakeMailchimp((url) => (url.pathname.startsWith("/3.0/reports/") ? { status: 404, json: {} } : route(url)));
    const t = fakeTables();
    await syncCampaigns(m.sender, t.tables, MAILCHIMP_SETTINGS, { now });
    expect(t.upserts[0]!.rows[0]).toMatchObject({ campaign_id: "camp0001", opens: null, clicks: null, bounces: null, recipients: 100 });
  });

  test("the rolling window: since_send_time is now minus sync_campaigns_days", async () => {
    const m = fakeMailchimp(route);
    await syncCampaigns(m.sender, fakeTables().tables, { ...MAILCHIMP_SETTINGS, syncCampaignsDays: 30 }, { now });
    const q = new URL(m.requests[0]!.url, "https://x.invalid").searchParams;
    expect(q.get("since_send_time")).toBe(new Date(NOW.getTime() - 30 * DAY).toISOString());
    const d = fakeMailchimp(route);
    await syncCampaigns(d.sender, fakeTables().tables, MAILCHIMP_SETTINGS, { now });
    expect(new URL(d.requests[0]!.url, "https://x.invalid").searchParams.get("since_send_time")).toBe(new Date(NOW.getTime() - 90 * DAY).toISOString());
  });

  test("campaignWindowStart: a later since narrows the window; an earlier since never widens it", () => {
    const s: MailchimpSettings = { ...MAILCHIMP_SETTINGS, syncCampaignsDays: 10 };
    expect(campaignWindowStart(s, NOW)).toBe(new Date(NOW.getTime() - 10 * DAY).toISOString());
    expect(campaignWindowStart(s, NOW, "2026-11-10T00:00:00.000Z")).toBe("2026-11-10T00:00:00.000Z");
    expect(campaignWindowStart(s, NOW, "2020-01-01T00:00:00.000Z")).toBe(new Date(NOW.getTime() - 10 * DAY).toISOString());
  });

  test("pages through multiple campaign pages", async () => {
    const total = PAGE_SIZE + 3;
    const m = fakeMailchimp((url) => {
      if (url.pathname !== "/3.0/campaigns") return { status: 404 };
      const offset = Number(url.searchParams.get("offset"));
      const n = Math.min(PAGE_SIZE, total - offset);
      return { json: { campaigns: Array.from({ length: n }, (_, k) => ({ id: `c${String(offset + k).padStart(5, "0")}`, type: "regular", status: "save", settings: {} })), total_items: total } };
    });
    const t = fakeTables();
    const r = await syncCampaigns(m.sender, t.tables, MAILCHIMP_SETTINGS, { now });
    expect(r.upserted).toBe(total);
    expect(t.upserts).toHaveLength(2);
  });
});

describe("settings", () => {
  test("the spec defaults", () => {
    expect(MAILCHIMP_SETTINGS).toEqual({ fullSyncCadence: "daily", audienceIds: [], syncCampaignsDays: 90 });
    expect(Object.isFrozen(MAILCHIMP_SETTINGS)).toBe(true);
  });

  test("injected settings are used (audience ids and the window)", async () => {
    const m = fakeMailchimp(() => ({ json: { members: [], campaigns: [], total_items: 0 } }));
    const deps: HandlerDeps = { sender: m.sender, tables: fakeTables().tables, settings: { fullSyncCadence: "manual", audienceIds: ["inj00001"], syncCampaignsDays: 7 }, now };
    await handlers.sync_subscribers({}, deps);
    await handlers.sync_campaigns({}, deps);
    expect(m.requests[0]!.url.startsWith("/3.0/lists/inj00001/members?")).toBe(true);
    expect(new URL(m.requests[1]!.url, "https://x.invalid").searchParams.get("since_send_time")).toBe(new Date(NOW.getTime() - 7 * DAY).toISOString());
  });

  test("a request body that carries settings changes nothing: defaults apply", async () => {
    const hostile = { audience_ids: ["evil0001"], audienceIds: ["evil0002"], sync_campaigns_days: 1, syncCampaignsDays: 1, full_sync_cadence: "manual", fullSyncCadence: "manual", datacenter: "us1", dc: "us1", settings: { audienceIds: ["evil0003"], syncCampaignsDays: 1 } };
    const m = fakeMailchimp((url) => (url.pathname === "/3.0/lists" ? { json: { lists: [{ id: "real0001", name: "R" }], total_items: 1 } } : { json: { members: [], campaigns: [], segments: [], total_items: 0 } }));
    const deps: HandlerDeps = { sender: m.sender, tables: fakeTables().tables, now };
    await handlers.sync_subscribers(hostile, deps);
    await handlers.sync_segments(hostile, deps);
    await handlers.sync_campaigns(hostile, deps);
    const paths = m.requests.map((q) => q.url);
    expect(paths.some((p) => p.includes("evil"))).toBe(false);
    expect(paths.filter((p) => p.startsWith("/3.0/lists/real0001/"))).toHaveLength(2);
    const camp = paths.find((p) => p.startsWith("/3.0/campaigns"))!;
    expect(new URL(camp, "https://x.invalid").searchParams.get("since_send_time")).toBe(new Date(NOW.getTime() - 90 * DAY).toISOString());
    expect(m.requests.every((q) => !/us1/.test(q.url))).toBe(true);
  });
});
