import { describe, expect, test } from "bun:test";
import { createRouteSender } from "../src/route-sender.ts";
import { listAudiences, subscribe, MAILCHIMP_API_ROLE } from "../src/outbound.ts";

const CTX = { baseUrl: "https://gw.example.test", projectSlug: "proj", extensionSlug: "mailchimp", pluginToken: "tok-plugin-abc" };

function fakeFetch(reply: { ok?: boolean; status?: number; body: unknown }) {
  const calls: { url: string; init: { method: string; headers: Record<string, string>; body: string } }[] = [];
  const f = async (url: string, init: { method: string; headers: Record<string, string>; body: string }) => {
    calls.push({ url, init });
    return { ok: reply.ok ?? true, status: reply.status ?? 200, text: async () => (typeof reply.body === "string" ? reply.body : JSON.stringify(reply.body)) };
  };
  return { f, calls };
}
const b64 = (s: string) => Buffer.from(s, "utf8").toString("base64");

describe("createRouteSender", () => {
  test("posts the path to the credential route for the api-key role with the plugin token, and decodes the reply", async () => {
    const { f, calls } = fakeFetch({ body: { data: { status: 200, headers: {}, body: b64('{"lists":[{"id":"a1b2c3","name":"News","stats":{"member_count":3}}],"total_items":1}'), bodyEncoding: "base64" } } });
    const out = await listAudiences(undefined, createRouteSender(CTX, f));
    expect(out.audiences).toEqual([{ id: "a1b2c3", name: "News", memberCount: 3 }]);
    expect(calls).toHaveLength(1);
    expect(calls[0]!.url).toBe(`https://gw.example.test/@proj/extensions/mailchimp/credentials/${MAILCHIMP_API_ROLE}/send`);
    expect(calls[0]!.url).toContain("/credentials/mailchimp-api-key/send");
    expect(calls[0]!.init.headers.authorization).toBe("Bearer tok-plugin-abc");
    const sent = JSON.parse(calls[0]!.init.body);
    expect(sent).toMatchObject({ method: "GET" });
    expect(sent.path.startsWith("/3.0/lists?")).toBe(true);
    expect(sent).not.toHaveProperty("url");
    expect(JSON.stringify(sent.headers ?? {}).toLowerCase()).not.toContain("authorization");
  });

  test("a subscribe body travels as the request body; the api key is in no request field", async () => {
    const { f, calls } = fakeFetch({ body: { data: { status: 200, headers: {}, body: '{"id":"h","email_address":"a@b.co","status":"subscribed"}' } } });
    await subscribe({ audienceId: "a1b2c3", email: "a@b.co" }, createRouteSender(CTX, f));
    const sent = JSON.parse(calls[0]!.init.body);
    expect(sent.method).toBe("PUT");
    expect(JSON.parse(sent.body)).toMatchObject({ email_address: "a@b.co", status_if_new: "subscribed" });
    expect(JSON.stringify(sent).toLowerCase()).not.toMatch(/api_?key|apikey/);
  });

  test.each(["https://evil.test/3.0/lists", "//evil.test/x", "3.0/lists", "/a/../b", "/a/./b", "/a\\b", "/a\nb", ""])("refuses target %j before any call", async (target) => {
    const { f, calls } = fakeFetch({ body: {} });
    await expect(createRouteSender(CTX, f).send(MAILCHIMP_API_ROLE, { method: "GET", url: target })).rejects.toMatchObject({ code: "MAILCHIMP_CREDENTIAL_BROKER_UNAVAILABLE" });
    expect(calls).toHaveLength(0);
  });

  test("a platform refusal carries its status and code only, not its message", async () => {
    const { f } = fakeFetch({ ok: false, status: 403, body: { error: { code: "K9O_DESTINATION_REFUSED", message: "leaks tok-plugin-abc" } } });
    const err = await createRouteSender(CTX, f).send(MAILCHIMP_API_ROLE, { method: "GET", url: "/3.0/lists" }).catch((e) => e);
    expect(err.code).toBe("MAILCHIMP_CREDENTIAL_BROKER_UNAVAILABLE");
    expect(err.details).toEqual({ platformStatus: 403, platformCode: "K9O_DESTINATION_REFUSED" });
    expect(JSON.stringify(err.details) + err.message).not.toContain("tok-plugin-abc");
  });

  test("an unreadable reply is refused", async () => {
    const { f } = fakeFetch({ body: "<html>" });
    await expect(createRouteSender(CTX, f).send(MAILCHIMP_API_ROLE, { method: "GET", url: "/3.0/lists" })).rejects.toMatchObject({ code: "MAILCHIMP_CREDENTIAL_BROKER_UNAVAILABLE" });
  });

  test("an upstream 401 reaches the operation's own error mapping", async () => {
    const { f } = fakeFetch({ body: { data: { status: 401, headers: {}, body: b64("Forbidden"), bodyEncoding: "base64" } } });
    await expect(listAudiences(undefined, createRouteSender(CTX, f))).rejects.toMatchObject({ code: "MAILCHIMP_AUTH_FAILED", details: { status: 401 } });
  });
});
