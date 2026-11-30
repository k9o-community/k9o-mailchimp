/**
 * k9o-mailchimp: outbound Mailchimp Marketing API (v3) operations behind the credential seam.
 *
 * No code in this file reads, stores, decrypts, signs with or forwards a vendor
 * credential. Every request is handed to an injected `AuthenticatedSender`, which mirrors
 * the platform oracle verb `authenticated_send(role, request)`: the extension builds the
 * canonical request (method, path-relative url, non-secret headers, body); the platform
 * attaches the API key (HTTP Basic) inside its own boundary, sends the request to the
 * destination the install binds (the account's datacenter host, `<dc>.api.mailchimp.com`,
 * which the extension never names) and returns only the downstream response.
 *
 * The production sender is the route sender (src/route-sender.ts), built per call in
 * src/background.ts. `refusingSender` is the default when none is given: it refuses every
 * call with MAILCHIMP_CREDENTIAL_BROKER_UNAVAILABLE and performs no network I/O.
 *
 * Operations (role `mailchimp-api-key`):
 *   listAudiences    GET   /3.0/lists
 *   listMembers      GET   /3.0/lists/{list_id}/members
 *   listSegments     GET   /3.0/lists/{list_id}/segments
 *   subscribe        PUT   /3.0/lists/{list_id}/members/{subscriber_hash}   (status_if_new)
 *   unsubscribe      PATCH /3.0/lists/{list_id}/members/{subscriber_hash}   (status unsubscribed)
 *   updateTags       POST  /3.0/lists/{list_id}/members/{subscriber_hash}/tags
 *   listCampaigns    GET   /3.0/campaigns
 *   getCampaignReport GET  /3.0/reports/{campaign_id}
 *
 * Vendor facts NOT verified against a live call (published documentation only): the
 * tags request body shape `{ tags: [{ name, status }] }` and its 204 response, the field names
 * read from the campaign report (`emails_sent`, `opens`, `clicks`, `bounces`), the 429 status
 * on the connection limit, the `ip_opt` / `timestamp_opt` consent fields, and the segment
 * fields (`id`, `name`, `type`, `member_count`, `updated_at`).
 */

import { ExtensionError, MailchimpErrorCode } from "./error.ts";
import { md5Hex } from "./md5.ts";

// ---------------------------------------------------------------------------
// Seam
// ---------------------------------------------------------------------------

/**
 * Credential role the operator binds for Mailchimp calls: the API key, sent by the platform as HTTP Basic. The OAuth role
 * `mailchimp-api` is not declared (see manifest.ts), so every operation sends under this role.
 */
export const MAILCHIMP_API_ROLE = "mailchimp-api-key";

export type SenderRequest = {
  method: string;
  /** Path-relative request target (e.g. `/3.0/lists`). The host is bound by the install; a sender must ignore any host. */
  url: string;
  headers?: Record<string, string>;
  body?: string;
};

export type SenderResponse = {
  status: number;
  headers: Record<string, string>;
  body: string;
};

/** Mirrors the oracle verb `authenticated_send(role, request)`. */
export interface AuthenticatedSender {
  send(role: string, request: SenderRequest): Promise<SenderResponse>;
}

/** Default when no sender is given: refuses, makes no request. The deployed functions pass the route sender instead. */
export const refusingSender: AuthenticatedSender = {
  async send(): Promise<SenderResponse> {
    throw new ExtensionError(
      MailchimpErrorCode.CREDENTIAL_BROKER_UNAVAILABLE,
      "No authenticated sender was supplied, so the call was not made. " +
        "No request was made.",
    );
  },
};

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

export type MemberStatus = "subscribed" | "unsubscribed" | "cleaned" | "pending" | "transactional" | "archived";
const MEMBER_STATUSES: readonly string[] = ["subscribed", "unsubscribed", "cleaned", "pending", "transactional", "archived"];

/** A new member is created `subscribed`, or `pending` (Mailchimp sends the confirmation email: double opt-in). */
export type SubscribeStatus = "subscribed" | "pending";

export type MergeFieldValue = string | number | boolean | null;

/** What the caller can pass on a subscribe about the opt-in; sent to Mailchimp, recorded by it. No compliance claim is made here. */
export type OptInRecord = {
  /** IP address the contact opted in from. */
  ipOpt?: string;
  /** ISO 8601 UTC time of the opt-in. */
  timestampOpt?: string;
};

export type Page = { count?: number; offset?: number };

export type Audience = { id: string; name: string; memberCount: number | null };
export type AudiencePage = { audiences: Audience[]; totalItems: number };

export type Member = {
  id: string;
  emailAddress: string;
  status: string;
  mergeFields: Record<string, unknown>;
  tags: string[];
  lastChanged: string | null;
};
export type MemberPage = { members: Member[]; totalItems: number };

export type Segment = { id: string; name: string; type: string; memberCount: number | null; updatedAt: string | null };
export type SegmentPage = { segments: Segment[]; totalItems: number };

export type MemberResult = { id: string; emailAddress: string; status: string };

export type Campaign = {
  id: string;
  type: string;
  status: string;
  subjectLine: string | null;
  sendTime: string | null;
  emailsSent: number | null;
};
export type CampaignPage = { campaigns: Campaign[]; totalItems: number };

export type CampaignReport = {
  campaignId: string;
  emailsSent: number | null;
  opens: number | null;
  uniqueOpens: number | null;
  clicks: number | null;
  uniqueClicks: number | null;
  hardBounces: number | null;
  softBounces: number | null;
  unsubscribed: number | null;
};

// ---------------------------------------------------------------------------
// Validation helpers
// ---------------------------------------------------------------------------

const MAX_ERROR_BODY = 500;
const API_ID = /^[A-Za-z0-9]{4,32}$/;
const EMAIL = /^[^\s@<>()[\]\\,;:"]+@[^\s@<>()[\]\\,;:"]+\.[^\s@<>()[\]\\,;:"]{2,}$/;
const MERGE_TAG = /^[A-Za-z0-9_]{1,50}$/;
const MAX_TAGS = 100;
const MAX_TAG_LEN = 100;
const JSON_HEADERS = { Accept: "application/json", "Content-Type": "application/json" };

function invalid(message: string): ExtensionError {
  return new ExtensionError(MailchimpErrorCode.VALIDATION_ERROR, message);
}

function truncate(text: string): string {
  return text.length > MAX_ERROR_BODY ? `${text.slice(0, MAX_ERROR_BODY)}...` : text;
}

function apiId(value: unknown, name: string): string {
  if (typeof value !== "string" || !API_ID.test(value)) {
    throw invalid(`${name} must be 4-32 letters or digits.`);
  }
  return value;
}

/** The Mailchimp subscriber_hash: MD5 of the lower-cased email address. Also validates the address. */
export function subscriberHash(email: unknown): string {
  if (typeof email !== "string") throw invalid("email must be a string.");
  const e = email.trim().toLowerCase();
  if (e.length === 0 || e.length > 254 || !EMAIL.test(e)) throw invalid("email is not a valid address.");
  return md5Hex(e);
}

function pageParams(page: Page | undefined, extra: Record<string, string | undefined>): string {
  const q = new URLSearchParams();
  const count = page?.count ?? 100;
  const offset = page?.offset ?? 0;
  if (!Number.isInteger(count) || count < 1 || count > 1000) throw invalid("count must be an integer from 1 to 1000.");
  if (!Number.isInteger(offset) || offset < 0) throw invalid("offset must be a non-negative integer.");
  q.set("count", String(count));
  q.set("offset", String(offset));
  for (const [k, v] of Object.entries(extra)) if (v !== undefined) q.set(k, v);
  return q.toString();
}

function isoOrThrow(value: unknown, name: string): string {
  if (typeof value !== "string" || Number.isNaN(Date.parse(value)) || !/^\d{4}-\d{2}-\d{2}T/.test(value)) {
    throw invalid(`${name} must be an ISO 8601 date-time.`);
  }
  return value;
}

function isRecord(v: unknown): v is Record<string, unknown> {
  return v !== null && typeof v === "object" && !Array.isArray(v);
}

function num(v: unknown): number | null {
  return typeof v === "number" && Number.isFinite(v) ? v : null;
}

function str(v: unknown): string | null {
  return typeof v === "string" ? v : null;
}

// ---------------------------------------------------------------------------
// Transport
// ---------------------------------------------------------------------------

async function call(
  sender: AuthenticatedSender,
  method: string,
  path: string,
  body?: unknown,
): Promise<{ status: number; json: unknown }> {
  const req: SenderRequest = { method, url: path, headers: JSON_HEADERS };
  if (body !== undefined) req.body = JSON.stringify(body);
  const res = await sender.send(MAILCHIMP_API_ROLE, req);

  const status = res.status;
  if (status === 401 || status === 403) {
    throw new ExtensionError(MailchimpErrorCode.AUTH_FAILED, `Mailchimp rejected the request (${status}).`, { status, path });
  }
  if (status === 404) {
    throw new ExtensionError(MailchimpErrorCode.NOT_FOUND, "Mailchimp resource not found.", { status, path });
  }
  if (status === 429) {
    const ra = Object.entries(res.headers ?? {}).find(([k]) => k.toLowerCase() === "retry-after")?.[1];
    throw new ExtensionError(
      MailchimpErrorCode.RATE_LIMITED,
      `Mailchimp rate limit reached; retry after ${ra ?? "unknown"}`,
      { status, retryAfter: ra ?? null, path },
    );
  }
  if (status < 200 || status >= 300) {
    const text = truncate(res.body ?? "");
    throw new ExtensionError(MailchimpErrorCode.API_ERROR, `Mailchimp API error ${status}: ${text}`, {
      status,
      path,
      body: text,
    });
  }
  const raw = res.body ?? "";
  if (raw.trim() === "") return { status, json: null };
  try {
    return { status, json: JSON.parse(raw) };
  } catch {
    throw new ExtensionError(MailchimpErrorCode.API_ERROR, `Mailchimp returned a non-JSON response (${status}).`, { status, path });
  }
}

// ---------------------------------------------------------------------------
// Operations
// ---------------------------------------------------------------------------

/** listAudiences: the account's audiences (lists), one page. */
export async function listAudiences(page?: Page, sender: AuthenticatedSender = refusingSender): Promise<AudiencePage> {
  const q = pageParams(page, { fields: "lists.id,lists.name,lists.stats.member_count,total_items" });
  const { json } = await call(sender, "GET", `/3.0/lists?${q}`);
  const j = isRecord(json) ? json : {};
  const lists = Array.isArray(j["lists"]) ? j["lists"] : [];
  return {
    audiences: lists.filter(isRecord).map((l) => ({
      id: String(l["id"] ?? ""),
      name: String(l["name"] ?? ""),
      memberCount: isRecord(l["stats"]) ? num(l["stats"]["member_count"]) : null,
    })),
    totalItems: num(j["total_items"]) ?? lists.length,
  };
}

export type ListMembersOptions = Page & {
  status?: MemberStatus;
  /** Only members changed at or after this ISO 8601 time (`since_last_changed`). */
  sinceLastChanged?: string;
};

/** listMembers: the contacts of one audience, one page. */
export async function listMembers(
  audienceId: string,
  opts: ListMembersOptions = {},
  sender: AuthenticatedSender = refusingSender,
): Promise<MemberPage> {
  const id = apiId(audienceId, "audienceId");
  if (opts.status !== undefined && !MEMBER_STATUSES.includes(opts.status)) {
    throw invalid(`status must be one of ${MEMBER_STATUSES.join(", ")}.`);
  }
  const since = opts.sinceLastChanged !== undefined ? isoOrThrow(opts.sinceLastChanged, "sinceLastChanged") : undefined;
  const q = pageParams(opts, {
    status: opts.status,
    since_last_changed: since,
    fields:
      "members.id,members.email_address,members.status,members.merge_fields,members.tags,members.last_changed,total_items",
  });
  const { json } = await call(sender, "GET", `/3.0/lists/${id}/members?${q}`);
  const j = isRecord(json) ? json : {};
  const members = Array.isArray(j["members"]) ? j["members"] : [];
  return {
    members: members.filter(isRecord).map((m) => ({
      id: String(m["id"] ?? ""),
      emailAddress: String(m["email_address"] ?? ""),
      status: String(m["status"] ?? ""),
      mergeFields: isRecord(m["merge_fields"]) ? m["merge_fields"] : {},
      tags: Array.isArray(m["tags"])
        ? m["tags"].filter(isRecord).map((t) => String(t["name"] ?? "")).filter((t) => t !== "")
        : [],
      lastChanged: str(m["last_changed"]),
    })),
    totalItems: num(j["total_items"]) ?? members.length,
  };
}

/** listSegments: the saved and static segments of one audience, one page. */
export async function listSegments(audienceId: string, page?: Page, sender: AuthenticatedSender = refusingSender): Promise<SegmentPage> {
  const id = apiId(audienceId, "audienceId");
  const q = pageParams(page, {
    fields: "segments.id,segments.name,segments.type,segments.member_count,segments.updated_at,total_items",
  });
  const { json } = await call(sender, "GET", `/3.0/lists/${id}/segments?${q}`);
  const j = isRecord(json) ? json : {};
  const segments = Array.isArray(j["segments"]) ? j["segments"] : [];
  return {
    segments: segments.filter(isRecord).map((s) => ({
      id: String(s["id"] ?? ""),
      name: String(s["name"] ?? ""),
      type: String(s["type"] ?? ""),
      memberCount: num(s["member_count"]),
      updatedAt: str(s["updated_at"]),
    })),
    totalItems: num(j["total_items"]) ?? segments.length,
  };
}

export type SubscribeOptions = {
  audienceId: string;
  email: string;
  /** Status if the contact is new. An existing contact's status is NOT changed (`status_if_new`). Default `subscribed`. */
  statusIfNew?: SubscribeStatus;
  mergeFields?: Record<string, MergeFieldValue>;
  optIn?: OptInRecord;
};

/**
 * subscribe: add the contact to the audience, or update its merge fields. Uses `status_if_new`,
 * never `status`, so an existing unsubscribed or cleaned contact is not re-subscribed by a sync.
 */
export async function subscribe(opts: SubscribeOptions, sender: AuthenticatedSender = refusingSender): Promise<MemberResult> {
  const id = apiId(opts.audienceId, "audienceId");
  const hash = subscriberHash(opts.email);
  const statusIfNew = opts.statusIfNew ?? "subscribed";
  if (statusIfNew !== "subscribed" && statusIfNew !== "pending") {
    throw invalid('statusIfNew must be "subscribed" or "pending".');
  }
  const body: Record<string, unknown> = {
    email_address: opts.email.trim().toLowerCase(),
    status_if_new: statusIfNew,
  };
  if (opts.mergeFields !== undefined) {
    if (!isRecord(opts.mergeFields)) throw invalid("mergeFields must be an object.");
    for (const [k, v] of Object.entries(opts.mergeFields)) {
      if (!MERGE_TAG.test(k)) throw invalid(`mergeFields key '${k}' is not a valid merge tag.`);
      if (v !== null && typeof v !== "string" && typeof v !== "number" && typeof v !== "boolean") {
        throw invalid(`mergeFields '${k}' must be a string, number, boolean or null.`);
      }
    }
    body["merge_fields"] = opts.mergeFields;
  }
  if (opts.optIn !== undefined) {
    if (!isRecord(opts.optIn)) throw invalid("optIn must be an object.");
    if (opts.optIn.ipOpt !== undefined) {
      if (typeof opts.optIn.ipOpt !== "string" || opts.optIn.ipOpt.length === 0 || opts.optIn.ipOpt.length > 45) {
        throw invalid("optIn.ipOpt must be an IP address string.");
      }
      body["ip_opt"] = opts.optIn.ipOpt;
    }
    if (opts.optIn.timestampOpt !== undefined) {
      body["timestamp_opt"] = isoOrThrow(opts.optIn.timestampOpt, "optIn.timestampOpt");
    }
  }
  const { json } = await call(sender, "PUT", `/3.0/lists/${id}/members/${hash}`, body);
  const j = isRecord(json) ? json : {};
  return { id: String(j["id"] ?? hash), emailAddress: String(j["email_address"] ?? body["email_address"]), status: String(j["status"] ?? "") };
}

export type UnsubscribeOptions = { audienceId: string; email: string };

/** unsubscribe: set the contact's status to `unsubscribed` (PATCH). The contact stays on the audience. */
export async function unsubscribe(opts: UnsubscribeOptions, sender: AuthenticatedSender = refusingSender): Promise<MemberResult> {
  const id = apiId(opts.audienceId, "audienceId");
  const hash = subscriberHash(opts.email);
  const { json } = await call(sender, "PATCH", `/3.0/lists/${id}/members/${hash}`, { status: "unsubscribed" });
  const j = isRecord(json) ? json : {};
  return { id: String(j["id"] ?? hash), emailAddress: String(j["email_address"] ?? opts.email.trim().toLowerCase()), status: String(j["status"] ?? "unsubscribed") };
}

export type UpdateTagsOptions = {
  audienceId: string;
  email: string;
  add?: readonly string[];
  remove?: readonly string[];
};

/** updateTags: add and/or remove tags on one contact. Resolves with the tag names sent. */
export async function updateTags(
  opts: UpdateTagsOptions,
  sender: AuthenticatedSender = refusingSender,
): Promise<{ added: string[]; removed: string[] }> {
  const id = apiId(opts.audienceId, "audienceId");
  const hash = subscriberHash(opts.email);
  const check = (names: readonly string[] | undefined, what: string): string[] => {
    if (names === undefined) return [];
    if (!Array.isArray(names)) throw invalid(`${what} must be an array of tag names.`);
    for (const n of names) {
      if (typeof n !== "string" || n.trim().length === 0 || n.length > MAX_TAG_LEN) {
        throw invalid(`${what} entries must be non-empty strings of at most ${MAX_TAG_LEN} characters.`);
      }
    }
    return names.map((n) => n.trim());
  };
  const add = check(opts.add, "add");
  const remove = check(opts.remove, "remove");
  if (add.length + remove.length === 0) throw invalid("updateTags needs at least one tag to add or remove.");
  if (add.length + remove.length > MAX_TAGS) throw invalid(`updateTags accepts at most ${MAX_TAGS} tags per call.`);
  const tags = [
    ...add.map((name) => ({ name, status: "active" })),
    ...remove.map((name) => ({ name, status: "inactive" })),
  ];
  await call(sender, "POST", `/3.0/lists/${id}/members/${hash}/tags`, { tags });
  return { added: add, removed: remove };
}

export type ListCampaignsOptions = Page & {
  status?: "save" | "paused" | "schedule" | "sending" | "sent";
  /** Only campaigns sent at or after this ISO 8601 time (`since_send_time`). */
  sinceSendTime?: string;
};

const CAMPAIGN_STATUSES = ["save", "paused", "schedule", "sending", "sent"];

/** listCampaigns: campaigns, one page. */
export async function listCampaigns(
  opts: ListCampaignsOptions = {},
  sender: AuthenticatedSender = refusingSender,
): Promise<CampaignPage> {
  if (opts.status !== undefined && !CAMPAIGN_STATUSES.includes(opts.status)) {
    throw invalid(`status must be one of ${CAMPAIGN_STATUSES.join(", ")}.`);
  }
  const since = opts.sinceSendTime !== undefined ? isoOrThrow(opts.sinceSendTime, "sinceSendTime") : undefined;
  const q = pageParams(opts, {
    status: opts.status,
    since_send_time: since,
    fields:
      "campaigns.id,campaigns.type,campaigns.status,campaigns.send_time,campaigns.emails_sent,campaigns.settings.subject_line,total_items",
  });
  const { json } = await call(sender, "GET", `/3.0/campaigns?${q}`);
  const j = isRecord(json) ? json : {};
  const campaigns = Array.isArray(j["campaigns"]) ? j["campaigns"] : [];
  return {
    campaigns: campaigns.filter(isRecord).map((c) => ({
      id: String(c["id"] ?? ""),
      type: String(c["type"] ?? ""),
      status: String(c["status"] ?? ""),
      subjectLine: isRecord(c["settings"]) ? str(c["settings"]["subject_line"]) : null,
      sendTime: str(c["send_time"]),
      emailsSent: num(c["emails_sent"]),
    })),
    totalItems: num(j["total_items"]) ?? campaigns.length,
  };
}

/** getCampaignReport: opens, clicks and bounces of one sent campaign. */
export async function getCampaignReport(campaignId: string, sender: AuthenticatedSender = refusingSender): Promise<CampaignReport> {
  const id = apiId(campaignId, "campaignId");
  const { json } = await call(sender, "GET", `/3.0/reports/${id}`);
  const j = isRecord(json) ? json : {};
  const opens = isRecord(j["opens"]) ? j["opens"] : {};
  const clicks = isRecord(j["clicks"]) ? j["clicks"] : {};
  const bounces = isRecord(j["bounces"]) ? j["bounces"] : {};
  return {
    campaignId: String(j["id"] ?? id),
    emailsSent: num(j["emails_sent"]),
    opens: num(opens["opens_total"]),
    uniqueOpens: num(opens["unique_opens"]),
    clicks: num(clicks["clicks_total"]),
    uniqueClicks: num(clicks["unique_clicks"]),
    hardBounces: num(bounces["hard_bounces"]),
    softBounces: num(bounces["soft_bounces"]),
    unsubscribed: num(j["unsubscribed"]),
  };
}
