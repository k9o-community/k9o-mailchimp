/**
 * Collection sync: pages the Mailchimp API through the sender and upserts rows into this extension's own tables
 * (`subscribers`, `campaigns`, `segments`; migrations/). Plain on-demand functions; the schedule (`full_sync_cadence`) is platform
 * work that does not exist yet, so nothing here schedules itself.
 *
 * Each upsert conflicts on the table's primary key, so a repeated run updates rows and adds none. Settings are an argument
 * (default: the spec defaults, src/settings.ts) and are never taken from a request. The only request input is an optional
 * `since` (ISO 8601) that narrows an incremental run.
 */
import { ExtensionError, MailchimpErrorCode } from "./error.ts";
import {
  getCampaignReport,
  listAudiences,
  listCampaigns,
  listMembers,
  listSegments,
  type AuthenticatedSender,
} from "./outbound.ts";
import { MAILCHIMP_SETTINGS, type MailchimpSettings } from "./settings.ts";

export const SUBSCRIBERS_TABLE = "subscribers";
export const CAMPAIGNS_TABLE = "campaigns";
export const SEGMENTS_TABLE = "segments";

/** The one tables call the syncs make; the extension client's `tables` namespace satisfies it. */
export type SyncTables = {
  upsert(table: string, values: Record<string, unknown> | Record<string, unknown>[], opts: { conflictTarget: string[] }): Promise<unknown>;
};

export type SyncOptions = {
  /** Only changes at or after this ISO 8601 time. Subscribers: `since_last_changed`. Campaigns: `since_send_time`, never earlier than the rolling window. */
  since?: string;
  now?: () => Date;
};

export type SyncResult = { upserted: number; skippedAudiences: string[] };

/** Rows per request and per upsert. */
export const PAGE_SIZE = 200;
/** A hard stop on one run, so a misbehaving total cannot loop forever. */
const MAX_PAGES = 5000;

const DAY_MS = 86_400_000;

function iso(since: unknown): string | undefined {
  if (since === undefined) return undefined;
  if (typeof since !== "string" || !/^\d{4}-\d{2}-\d{2}T/.test(since) || Number.isNaN(Date.parse(since))) {
    throw new ExtensionError(MailchimpErrorCode.VALIDATION_ERROR, "since must be an ISO 8601 date-time.");
  }
  return since;
}

/** The audiences to sync: the setting's ids, or every audience when it is empty. */
async function audienceIdsToSync(settings: MailchimpSettings, sender: AuthenticatedSender): Promise<string[]> {
  if (settings.audienceIds.length > 0) return [...settings.audienceIds];
  const ids: string[] = [];
  for (let page = 0, offset = 0; page < MAX_PAGES; page++, offset += PAGE_SIZE) {
    const r = await listAudiences({ count: PAGE_SIZE, offset }, sender);
    for (const a of r.audiences) if (a.id !== "") ids.push(a.id);
    if (r.audiences.length === 0 || offset + PAGE_SIZE >= r.totalItems) break;
  }
  return ids;
}

function isNotFound(e: unknown): boolean {
  return e instanceof ExtensionError && e.code === MailchimpErrorCode.NOT_FOUND;
}

/** sync_subscribers: every member of each declared audience (or changed since `since`) -> `subscribers`, keyed by (audience_id, email_hash). */
export async function syncSubscribers(
  sender: AuthenticatedSender,
  tables: SyncTables,
  settings: MailchimpSettings = MAILCHIMP_SETTINGS,
  opts: SyncOptions = {},
): Promise<SyncResult> {
  const since = iso(opts.since);
  const now = (opts.now ?? (() => new Date()))().toISOString();
  const result: SyncResult = { upserted: 0, skippedAudiences: [] };
  for (const audienceId of await audienceIdsToSync(settings, sender)) {
    try {
      for (let page = 0, offset = 0; page < MAX_PAGES; page++, offset += PAGE_SIZE) {
        const r = await listMembers(audienceId, { count: PAGE_SIZE, offset, ...(since !== undefined ? { sinceLastChanged: since } : {}) }, sender);
        const rows = r.members
          .filter((m) => m.id !== "")
          .map((m) => ({
            email_hash: m.id,
            // Trimmed and lower-cased so per-subject erasure matches by exact email; email_hash stays Mailchimp's own id (MD5 of the lower-cased address).
            email: m.emailAddress.trim().toLowerCase(),
            status: m.status,
            tags: JSON.stringify(m.tags),
            merge_fields: JSON.stringify(m.mergeFields),
            audience_id: audienceId,
            updated_at: m.lastChanged ?? now,
          }));
        if (rows.length > 0) {
          await tables.upsert(SUBSCRIBERS_TABLE, rows, { conflictTarget: ["audience_id", "email_hash"] });
          result.upserted += rows.length;
        }
        if (r.members.length === 0 || offset + PAGE_SIZE >= r.totalItems) break;
      }
    } catch (e) {
      // An audience that no longer exists is skipped; the others continue (spec section 15).
      if (!isNotFound(e)) throw e;
      result.skippedAudiences.push(audienceId);
    }
  }
  return result;
}

/** sync_segments: the segments of each declared audience -> `segments`, keyed by segment_id. */
export async function syncSegments(
  sender: AuthenticatedSender,
  tables: SyncTables,
  settings: MailchimpSettings = MAILCHIMP_SETTINGS,
  opts: SyncOptions = {},
): Promise<SyncResult> {
  const now = (opts.now ?? (() => new Date()))().toISOString();
  const result: SyncResult = { upserted: 0, skippedAudiences: [] };
  for (const audienceId of await audienceIdsToSync(settings, sender)) {
    try {
      for (let page = 0, offset = 0; page < MAX_PAGES; page++, offset += PAGE_SIZE) {
        const r = await listSegments(audienceId, { count: PAGE_SIZE, offset }, sender);
        const rows = r.segments
          .filter((s) => s.id !== "")
          .map((s) => ({
            segment_id: s.id,
            audience_id: audienceId,
            name: s.name,
            type: s.type,
            member_count: s.memberCount,
            updated_at: s.updatedAt ?? now,
          }));
        if (rows.length > 0) {
          await tables.upsert(SEGMENTS_TABLE, rows, { conflictTarget: ["segment_id"] });
          result.upserted += rows.length;
        }
        if (r.segments.length === 0 || offset + PAGE_SIZE >= r.totalItems) break;
      }
    } catch (e) {
      if (!isNotFound(e)) throw e;
      result.skippedAudiences.push(audienceId);
    }
  }
  return result;
}

/** The start of the campaign window: the rolling `syncCampaignsDays` window, or `since` when that is later. */
export function campaignWindowStart(settings: MailchimpSettings, now: Date, since?: string): string {
  const windowStart = now.getTime() - settings.syncCampaignsDays * DAY_MS;
  const sinceMs = since !== undefined ? Date.parse(since) : Number.NEGATIVE_INFINITY;
  return new Date(Math.max(windowStart, sinceMs)).toISOString();
}

/**
 * sync_campaigns: campaigns sent inside the rolling window -> `campaigns`, keyed by campaign_id. Opens, clicks and bounces come
 * from each sent campaign's report; a campaign with no report yet keeps null counts. `roas` is always null: Mailchimp reports
 * revenue but not ad spend, so there is nothing to divide by.
 */
export async function syncCampaigns(
  sender: AuthenticatedSender,
  tables: SyncTables,
  settings: MailchimpSettings = MAILCHIMP_SETTINGS,
  opts: SyncOptions = {},
): Promise<SyncResult> {
  const since = iso(opts.since);
  const nowDate = (opts.now ?? (() => new Date()))();
  const now = nowDate.toISOString();
  const sinceSendTime = campaignWindowStart(settings, nowDate, since);
  const result: SyncResult = { upserted: 0, skippedAudiences: [] };
  for (let page = 0, offset = 0; page < MAX_PAGES; page++, offset += PAGE_SIZE) {
    const r = await listCampaigns({ count: PAGE_SIZE, offset, sinceSendTime }, sender);
    const rows: Record<string, unknown>[] = [];
    for (const c of r.campaigns) {
      if (c.id === "") continue;
      let opens: number | null = null;
      let clicks: number | null = null;
      let bounces: number | null = null;
      let recipients: number | null = c.emailsSent;
      if (c.status === "sent") {
        try {
          const rep = await getCampaignReport(c.id, sender);
          opens = rep.opens;
          clicks = rep.clicks;
          bounces = rep.hardBounces === null && rep.softBounces === null ? null : (rep.hardBounces ?? 0) + (rep.softBounces ?? 0);
          recipients = rep.emailsSent ?? recipients;
        } catch (e) {
          if (!isNotFound(e)) throw e;
        }
      }
      rows.push({
        campaign_id: c.id,
        subject: c.subjectLine,
        send_time: c.sendTime,
        type: c.type,
        status: c.status,
        opens,
        clicks,
        bounces,
        recipients,
        roas: null,
        updated_at: now,
      });
    }
    if (rows.length > 0) {
      await tables.upsert(CAMPAIGNS_TABLE, rows, { conflictTarget: ["campaign_id"] });
      result.upserted += rows.length;
    }
    if (r.campaigns.length === 0 || offset + PAGE_SIZE >= r.totalItems) break;
  }
  return result;
}
