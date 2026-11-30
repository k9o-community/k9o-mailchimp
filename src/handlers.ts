/**
 * The payload-to-operation mapping for each sandbox function, kept apart from background.ts so it can be tested without
 * starting the invoke server. Each handler calls the matching operation with the sender and tables it is given.
 *
 * Settings (`full_sync_cadence`, `audience_ids`, `sync_campaigns_days`) are never read from a payload: a handler passes
 * `deps.settings`, which is the spec default unless a test injects one. The sync functions read `since` from the payload and nothing else.
 */
import {
  getCampaignReport,
  listAudiences,
  listCampaigns,
  listMembers,
  subscribe,
  unsubscribe,
  updateTags,
  type AuthenticatedSender,
  type ListCampaignsOptions,
  type ListMembersOptions,
  type Page,
  type SubscribeOptions,
  type UnsubscribeOptions,
  type UpdateTagsOptions,
} from "./outbound.ts";
import { MAILCHIMP_SETTINGS, type MailchimpSettings } from "./settings.ts";
import { syncCampaigns, syncSegments, syncSubscribers, type SyncTables } from "./sync.ts";

export type HandlerDeps = {
  sender: AuthenticatedSender;
  tables: SyncTables;
  settings?: MailchimpSettings;
  now?: () => Date;
};

type Payload = Record<string, unknown>;

function body(payload: unknown): Payload {
  return (payload ?? {}) as Payload;
}

function syncOpts(p: Payload, deps: HandlerDeps) {
  return { ...(p["since"] !== undefined ? { since: p["since"] as string } : {}), ...(deps.now ? { now: deps.now } : {}) };
}

export const handlers = {
  list_audiences: (payload: unknown, deps: HandlerDeps) => listAudiences(body(payload) as Page, deps.sender),
  list_members: (payload: unknown, deps: HandlerDeps) => {
    const { audienceId, ...rest } = body(payload);
    return listMembers(audienceId as string, rest as ListMembersOptions, deps.sender);
  },
  subscribe: (payload: unknown, deps: HandlerDeps) => subscribe(body(payload) as SubscribeOptions, deps.sender),
  unsubscribe: (payload: unknown, deps: HandlerDeps) => unsubscribe(body(payload) as UnsubscribeOptions, deps.sender),
  update_tags: (payload: unknown, deps: HandlerDeps) => updateTags(body(payload) as UpdateTagsOptions, deps.sender),
  list_campaigns: (payload: unknown, deps: HandlerDeps) => listCampaigns(body(payload) as ListCampaignsOptions, deps.sender),
  campaign_report: (payload: unknown, deps: HandlerDeps) => getCampaignReport(body(payload)["campaignId"] as string, deps.sender),
  sync_subscribers: (payload: unknown, deps: HandlerDeps) => syncSubscribers(deps.sender, deps.tables, deps.settings ?? MAILCHIMP_SETTINGS, syncOpts(body(payload), deps)),
  sync_campaigns: (payload: unknown, deps: HandlerDeps) => syncCampaigns(deps.sender, deps.tables, deps.settings ?? MAILCHIMP_SETTINGS, syncOpts(body(payload), deps)),
  sync_segments: (payload: unknown, deps: HandlerDeps) => syncSegments(deps.sender, deps.tables, deps.settings ?? MAILCHIMP_SETTINGS, syncOpts(body(payload), deps)),
} as const;

export type FunctionName = keyof typeof handlers;
