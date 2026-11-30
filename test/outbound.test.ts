import { describe, expect, test } from "bun:test";
import {
  getCampaignReport,
  listAudiences,
  listCampaigns,
  listMembers,
  listSegments,
  refusingSender,
  subscribe,
  subscriberHash,
  unsubscribe,
  updateTags,
  MAILCHIMP_API_ROLE,
  type AuthenticatedSender,
  type SenderRequest,
  type SenderResponse,
} from "../src/outbound.ts";
import { md5Hex } from "../src/md5.ts";
import { ExtensionError } from "../src/error.ts";
import { manifest } from "../manifest.ts";

type Call = { role: string; request: SenderRequest };

function fakeSender(res: Partial<SenderResponse> | ((r: SenderRequest) => Partial<SenderResponse>) = {}): {
  sender: AuthenticatedSender;
  calls: Call[];
} {
  const calls: Call[] = [];
  return {
    calls,
    sender: {
      async send(role, request) {
        calls.push({ role, request });
        const r = typeof res === "function" ? res(request) : res;
        return { status: 200, headers: {}, body: "{}", ...r };
      },
    },
  };
}

async function failure(p: Promise<unknown>): Promise<ExtensionError> {
  try {
    await p;
  } catch (e) {
    expect(e).toBeInstanceOf(ExtensionError);
    return e as ExtensionError;
  }
  throw new Error("expected rejection");
}

const LIST = "a1b2c3d4e5";
const EMAIL = "Alex.Chen@AcmeCorp.com";
const HASH = md5Hex("alex.chen@acmecorp.com");

function expectCanonical(r: SenderRequest) {
  expect(r.url.startsWith("/3.0/")).toBe(true);
  expect(r.url.includes("://")).toBe(false);
  const names = Object.keys(r.headers ?? {}).map((h) => h.toLowerCase());
  expect(names).not.toContain("authorization");
  expect(r.url.toLowerCase()).not.toContain("apikey");
  expect(r.url.toLowerCase()).not.toContain("access_token");
}

describe("role", () => {
  test("is the api-key role the manifest requires; every operation sends under it", async () => {
    expect(MAILCHIMP_API_ROLE).toBe("mailchimp-api-key");
    expect(manifest.requires?.[0]?.role).toBe(MAILCHIMP_API_ROLE);
    const { sender, calls } = fakeSender();
    await listAudiences(undefined, sender);
    await listSegments(LIST, undefined, sender);
    await getCampaignReport("c1abc", sender);
    expect(calls.map((c) => c.role)).toEqual([MAILCHIMP_API_ROLE, MAILCHIMP_API_ROLE, MAILCHIMP_API_ROLE]);
  });
});

describe("md5 and subscriber hash", () => {
  test("RFC 1321 vectors", () => {
    expect(md5Hex("")).toBe("d41d8cd98f00b204e9800998ecf8427e");
    expect(md5Hex("a")).toBe("0cc175b9c0f1b6a831c399e269772661");
    expect(md5Hex("abc")).toBe("900150983cd24fb0d6963f7d28e17f72");
    expect(md5Hex("message digest")).toBe("f96b697d7cb7938d525a2f31aaf161d0");
    expect(md5Hex("abcdefghijklmnopqrstuvwxyz")).toBe("c3fcd3d76192e4007dfb496cca67e13b");
    expect(md5Hex("12345678901234567890123456789012345678901234567890123456789012345678901234567890")).toBe(
      "57edf4a22be3c955ac49da2e2107b67a",
    );
  });

  test("UTF-8 input: a short non-ASCII address and a non-ASCII input over 64 bytes (a second block)", () => {
    expect(md5Hex('münchen.café@例え.jp')).toBe("7847fe1c610bb9403ef94a4e31bb7004");
    expect(md5Hex('Ünïcödé ✓ Ünïcödé ✓ Ünïcödé ✓ Ünïcödé ✓ Ünïcödé ✓ Ünïcödé ✓ Ünïcödé ✓ Ünïcödé ✓ ')).toBe("fc1978c532847cebbe7e9938cc8d8a3e");
  });

  test("a multi-block and a non-ASCII input", () => {
    expect(md5Hex("a".repeat(1000))).toBe("cabe45dcc9ae5b66ba86600cca6b8ba8");
    expect(md5Hex("é")).toBe("66ddcd97cfdeabb2f6fb8a999b4bc76f");
    expect(md5Hex("alex.chen@acmecorp.com")).toBe("d312c4e40c03f9069431b8d5735c4d35");
  });

  test("subscriberHash lower-cases and trims, and refuses a non-address", () => {
    expect(subscriberHash("  Alex.Chen@AcmeCorp.com ")).toBe(HASH);
    expect(subscriberHash("ALEX.CHEN@ACMECORP.COM")).toBe(HASH);
    for (const bad of ["", "no-at", "a@b", "a b@c.com", "a@@b.com", "<x@y.com>", 5, null, undefined, "a".repeat(250) + "@b.com"]) {
      expect(() => subscriberHash(bad)).toThrow(ExtensionError);
    }
  });
});

describe("listAudiences", () => {
  test("GET /3.0/lists with paging and a fields filter; maps the page", async () => {
    const { sender, calls } = fakeSender({
      body: JSON.stringify({ lists: [{ id: "x1", name: "News", stats: { member_count: 42 } }, { id: "x2", name: "VIP" }], total_items: 2 }),
    });
    const out = await listAudiences({ count: 50, offset: 10 }, sender);
    expect(out).toEqual({
      audiences: [
        { id: "x1", name: "News", memberCount: 42 },
        { id: "x2", name: "VIP", memberCount: null },
      ],
      totalItems: 2,
    });
    const c = calls[0]!;
    expect(c.role).toBe(MAILCHIMP_API_ROLE);
    expect(c.request.method).toBe("GET");
    expectCanonical(c.request);
    const u = new URL(c.request.url, "https://x.invalid");
    expect(u.pathname).toBe("/3.0/lists");
    expect(u.searchParams.get("count")).toBe("50");
    expect(u.searchParams.get("offset")).toBe("10");
    expect(c.request.body).toBeUndefined();
  });

  test("defaults and bounds on count and offset", async () => {
    const a = fakeSender();
    await listAudiences(undefined, a.sender);
    const u = new URL(a.calls[0]!.request.url, "https://x.invalid");
    expect(u.searchParams.get("count")).toBe("100");
    expect(u.searchParams.get("offset")).toBe("0");
    for (const bad of [{ count: 0 }, { count: 1001 }, { count: 1.5 }, { offset: -1 }, { offset: 1.5 }]) {
      expect((await failure(listAudiences(bad, a.sender))).code).toBe("MAILCHIMP_VALIDATION_ERROR");
    }
  });
});

describe("listMembers", () => {
  test("GET /3.0/lists/{id}/members with status and since_last_changed; maps members", async () => {
    const { sender, calls } = fakeSender({
      body: JSON.stringify({
        members: [{ id: "m1", email_address: "a@b.co", status: "subscribed", merge_fields: { FNAME: "A" }, tags: [{ id: 1, name: "vip" }], last_changed: "2026-10-01T00:00:00+00:00" }],
        total_items: 1,
      }),
    });
    const out = await listMembers(LIST, { status: "subscribed", sinceLastChanged: "2026-10-01T00:00:00Z" }, sender);
    expect(out.members).toEqual([
      { id: "m1", emailAddress: "a@b.co", status: "subscribed", mergeFields: { FNAME: "A" }, tags: ["vip"], lastChanged: "2026-10-01T00:00:00+00:00" },
    ]);
    const u = new URL(calls[0]!.request.url, "https://x.invalid");
    expect(u.pathname).toBe(`/3.0/lists/${LIST}/members`);
    expect(u.searchParams.get("status")).toBe("subscribed");
    expect(u.searchParams.get("since_last_changed")).toBe("2026-10-01T00:00:00Z");
    expectCanonical(calls[0]!.request);
  });

  test("a hostile audience id cannot add path segments or query", async () => {
    const { sender, calls } = fakeSender();
    for (const bad of ["", "a/b", "../x", "a?b=1", "a b", "x".repeat(33), "ab", 5 as never]) {
      expect((await failure(listMembers(bad, {}, sender))).code).toBe("MAILCHIMP_VALIDATION_ERROR");
    }
    expect((await failure(listMembers(LIST, { status: "bogus" as never }, sender))).code).toBe("MAILCHIMP_VALIDATION_ERROR");
    expect((await failure(listMembers(LIST, { sinceLastChanged: "yesterday" }, sender))).code).toBe("MAILCHIMP_VALIDATION_ERROR");
    expect(calls).toHaveLength(0);
  });
});

describe("subscribe", () => {
  test("PUT /members/{md5} with status_if_new, never status; merge fields and opt-in details", async () => {
    const { sender, calls } = fakeSender({ body: JSON.stringify({ id: "m9", email_address: "alex.chen@acmecorp.com", status: "subscribed" }) });
    const out = await subscribe(
      {
        audienceId: LIST,
        email: EMAIL,
        mergeFields: { FNAME: "Alex", LNAME: "Chen", AGE: 33, VIP: true, NOTE: null },
        optIn: { ipOpt: "203.0.113.7", timestampOpt: "2026-10-13T10:00:00Z" },
      },
      sender,
    );
    expect(out).toEqual({ id: "m9", emailAddress: "alex.chen@acmecorp.com", status: "subscribed" });
    const c = calls[0]!;
    expect(c.request.method).toBe("PUT");
    expect(c.request.url).toBe(`/3.0/lists/${LIST}/members/${HASH}`);
    expectCanonical(c.request);
    const body = JSON.parse(c.request.body!);
    expect(body).toEqual({
      email_address: "alex.chen@acmecorp.com",
      status_if_new: "subscribed",
      merge_fields: { FNAME: "Alex", LNAME: "Chen", AGE: 33, VIP: true, NOTE: null },
      ip_opt: "203.0.113.7",
      timestamp_opt: "2026-10-13T10:00:00Z",
    });
    expect("status" in body).toBe(false);
  });

  test("double opt-in is pending; anything else is refused", async () => {
    const { sender, calls } = fakeSender();
    await subscribe({ audienceId: LIST, email: EMAIL, statusIfNew: "pending" }, sender);
    expect(JSON.parse(calls[0]!.request.body!)["status_if_new"]).toBe("pending");
    for (const bad of ["unsubscribed", "cleaned", "", "SUBSCRIBED"]) {
      expect((await failure(subscribe({ audienceId: LIST, email: EMAIL, statusIfNew: bad as never }, sender))).code).toBe(
        "MAILCHIMP_VALIDATION_ERROR",
      );
    }
  });

  test("validation runs before any call", async () => {
    const { sender, calls } = fakeSender();
    const bads: Array<Parameters<typeof subscribe>[0]> = [
      { audienceId: "x/y", email: EMAIL },
      { audienceId: LIST, email: "nope" },
      { audienceId: LIST, email: EMAIL, mergeFields: { "BAD TAG": "x" } },
      { audienceId: LIST, email: EMAIL, mergeFields: { A: { nested: 1 } as never } },
      { audienceId: LIST, email: EMAIL, mergeFields: [] as never },
      { audienceId: LIST, email: EMAIL, optIn: { ipOpt: "" } },
      { audienceId: LIST, email: EMAIL, optIn: { timestampOpt: "tomorrow" } },
    ];
    for (const b of bads) expect((await failure(subscribe(b, sender))).code).toBe("MAILCHIMP_VALIDATION_ERROR");
    expect(calls).toHaveLength(0);
  });
});

describe("unsubscribe", () => {
  test("PATCH status unsubscribed (not DELETE, which archives)", async () => {
    const { sender, calls } = fakeSender({ body: JSON.stringify({ id: "m9", email_address: "alex.chen@acmecorp.com", status: "unsubscribed" }) });
    const out = await unsubscribe({ audienceId: LIST, email: EMAIL }, sender);
    expect(out.status).toBe("unsubscribed");
    const c = calls[0]!;
    expect(c.request.method).toBe("PATCH");
    expect(c.request.url).toBe(`/3.0/lists/${LIST}/members/${HASH}`);
    expect(JSON.parse(c.request.body!)).toEqual({ status: "unsubscribed" });
    expectCanonical(c.request);
  });
});

describe("updateTags", () => {
  test("POST /members/{md5}/tags: add is active, remove is inactive", async () => {
    const { sender, calls } = fakeSender({ status: 204, body: "" });
    const out = await updateTags({ audienceId: LIST, email: EMAIL, add: ["vip", " trial "], remove: ["lead"] }, sender);
    expect(out).toEqual({ added: ["vip", "trial"], removed: ["lead"] });
    const c = calls[0]!;
    expect(c.request.method).toBe("POST");
    expect(c.request.url).toBe(`/3.0/lists/${LIST}/members/${HASH}/tags`);
    expect(JSON.parse(c.request.body!)).toEqual({
      tags: [
        { name: "vip", status: "active" },
        { name: "trial", status: "active" },
        { name: "lead", status: "inactive" },
      ],
    });
    expectCanonical(c.request);
  });

  test("needs at least one tag, bounds the count and the name", async () => {
    const { sender, calls } = fakeSender();
    const bads = [
      { audienceId: LIST, email: EMAIL },
      { audienceId: LIST, email: EMAIL, add: [] },
      { audienceId: LIST, email: EMAIL, add: [""] },
      { audienceId: LIST, email: EMAIL, add: ["x".repeat(101)] },
      { audienceId: LIST, email: EMAIL, add: Array.from({ length: 101 }, (_, i) => `t${i}`) },
      { audienceId: LIST, email: EMAIL, add: "vip" as never },
    ];
    for (const b of bads) expect((await failure(updateTags(b, sender))).code).toBe("MAILCHIMP_VALIDATION_ERROR");
    expect(calls).toHaveLength(0);
  });
});

describe("campaigns", () => {
  test("listCampaigns: GET /3.0/campaigns with status and since_send_time; maps the page", async () => {
    const { sender, calls } = fakeSender({
      body: JSON.stringify({
        campaigns: [{ id: "c1", type: "regular", status: "sent", send_time: "2026-10-01T09:00:00+00:00", emails_sent: 1200, settings: { subject_line: "Hello" } }],
        total_items: 1,
      }),
    });
    const out = await listCampaigns({ status: "sent", sinceSendTime: "2026-09-01T00:00:00Z", count: 20 }, sender);
    expect(out.campaigns).toEqual([
      { id: "c1", type: "regular", status: "sent", subjectLine: "Hello", sendTime: "2026-10-01T09:00:00+00:00", emailsSent: 1200 },
    ]);
    const u = new URL(calls[0]!.request.url, "https://x.invalid");
    expect(u.pathname).toBe("/3.0/campaigns");
    expect(u.searchParams.get("status")).toBe("sent");
    expect(u.searchParams.get("since_send_time")).toBe("2026-09-01T00:00:00Z");
    expect((await failure(listCampaigns({ status: "bogus" as never }, sender))).code).toBe("MAILCHIMP_VALIDATION_ERROR");
  });

  test("getCampaignReport: GET /3.0/reports/{id}; maps opens, clicks, bounces", async () => {
    const { sender, calls } = fakeSender({
      body: JSON.stringify({
        id: "c1",
        emails_sent: 1200,
        unsubscribed: 3,
        opens: { opens_total: 700, unique_opens: 500 },
        clicks: { clicks_total: 90, unique_clicks: 60 },
        bounces: { hard_bounces: 4, soft_bounces: 9 },
      }),
    });
    const out = await getCampaignReport("c1abc", sender);
    expect(out).toEqual({
      campaignId: "c1",
      emailsSent: 1200,
      opens: 700,
      uniqueOpens: 500,
      clicks: 90,
      uniqueClicks: 60,
      hardBounces: 4,
      softBounces: 9,
      unsubscribed: 3,
    });
    expect(calls[0]!.request.url).toBe("/3.0/reports/c1abc");
    expect((await failure(getCampaignReport("../x", sender))).code).toBe("MAILCHIMP_VALIDATION_ERROR");
  });

  test("a report with missing sections maps to nulls, not a crash", async () => {
    const out = await getCampaignReport("c1abc", fakeSender({ body: "{}" }).sender);
    expect(out.opens).toBeNull();
    expect(out.hardBounces).toBeNull();
  });
});

describe("listSegments", () => {
  test("GET /3.0/lists/{id}/segments with paging and a fields filter; maps the page", async () => {
    const { sender, calls } = fakeSender({
      body: JSON.stringify({
        segments: [
          { id: 101, name: "VIPs", type: "saved", member_count: 42, updated_at: "2026-11-01T10:00:00+00:00" },
          { id: 102, name: "Static", type: "static" },
        ],
        total_items: 7,
      }),
    });
    const out = await listSegments(LIST, { count: 50, offset: 100 }, sender);
    expect(out).toEqual({
      segments: [
        { id: "101", name: "VIPs", type: "saved", memberCount: 42, updatedAt: "2026-11-01T10:00:00+00:00" },
        { id: "102", name: "Static", type: "static", memberCount: null, updatedAt: null },
      ],
      totalItems: 7,
    });
    const r = calls[0]!.request;
    expect(r.method).toBe("GET");
    expect(r.url.startsWith(`/3.0/lists/${LIST}/segments?`)).toBe(true);
    const q = new URLSearchParams(r.url.split("?")[1]);
    expect(q.get("count")).toBe("50");
    expect(q.get("offset")).toBe("100");
    expect(q.get("fields")).toContain("segments.member_count");
    expectCanonical(r);
  });

  test("a hostile audience id is refused before any call", async () => {
    const { sender, calls } = fakeSender();
    await failure(listSegments("x/../y", undefined, sender));
    expect(calls).toHaveLength(0);
  });
});

describe("status mapping", () => {
  const run = (res: Partial<SenderResponse>) => listAudiences(undefined, fakeSender(res).sender);

  test("401 and 403 -> auth failed; 404 -> not found", async () => {
    expect((await failure(run({ status: 401 }))).code).toBe("MAILCHIMP_AUTH_FAILED");
    expect((await failure(run({ status: 403 }))).code).toBe("MAILCHIMP_AUTH_FAILED");
    expect((await failure(run({ status: 404 }))).code).toBe("MAILCHIMP_NOT_FOUND");
  });

  test("429 -> rate limited with retry-after (any case)", async () => {
    const e = await failure(run({ status: 429, headers: { "Retry-After": "12" } }));
    expect(e.code).toBe("MAILCHIMP_RATE_LIMITED");
    expect(e.details?.["retryAfter"]).toBe("12");
  });

  test("400 and 500 -> api error with a truncated body; non-JSON 200 -> api error", async () => {
    const e = await failure(run({ status: 400, body: "y".repeat(5000) }));
    expect(e.code).toBe("MAILCHIMP_API_ERROR");
    expect(String(e.details?.["body"]).length).toBeLessThan(600);
    expect((await failure(run({ status: 500, body: "boom" }))).code).toBe("MAILCHIMP_API_ERROR");
    expect((await failure(run({ status: 200, body: "<html>" }))).code).toBe("MAILCHIMP_API_ERROR");
  });
});

describe("refusingSender (production default)", () => {
  test("every operation rejects with MAILCHIMP_CREDENTIAL_BROKER_UNAVAILABLE and makes no fetch", async () => {
    const realFetch = globalThis.fetch;
    let fetchCalls = 0;
    globalThis.fetch = (async () => {
      fetchCalls++;
      return new Response("{}");
    }) as unknown as typeof fetch;
    try {
      const direct = await failure(refusingSender.send(MAILCHIMP_API_ROLE, { method: "GET", url: "/3.0/lists" }));
      expect(direct.code).toBe("MAILCHIMP_CREDENTIAL_BROKER_UNAVAILABLE");
      expect(direct.message).toContain("No authenticated sender was supplied");
      const ops: Array<() => Promise<unknown>> = [
        () => listAudiences(),
        () => listMembers(LIST),
        () => subscribe({ audienceId: LIST, email: EMAIL }),
        () => unsubscribe({ audienceId: LIST, email: EMAIL }),
        () => updateTags({ audienceId: LIST, email: EMAIL, add: ["x"] }),
        () => listCampaigns(),
        () => getCampaignReport("c1abc"),
        () => listSegments(LIST),
      ];
      for (const op of ops) expect((await failure(op())).code).toBe("MAILCHIMP_CREDENTIAL_BROKER_UNAVAILABLE");
      expect(fetchCalls).toBe(0);
    } finally {
      globalThis.fetch = realFetch;
    }
  });
});
