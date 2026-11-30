/**
 * k9o-mailchimp: install handling RETIRED from the start.
 *
 * No extension holds a vendor credential, at install, at rest or at use. The Mailchimp API key is entered by the operator and held
 * by the platform under the `mailchimp-api-key` role; the platform attaches it to outbound calls inside its own boundary
 * (src/route-sender.ts), so there is nothing for this package to take at install.
 *
 * The package stores rows in its own tables (migrations/) only through the sync functions (src/sync.ts).
 */

import { ExtensionError, MailchimpErrorCode } from "./error.ts";

/** Why every credential-handling entry point refuses. */
export const RETIRED_MESSAGE =
  "This extension takes no credential at install. An extension may not hold a vendor key, so the operator enters the Mailchimp API key for the mailchimp-api-key role and the platform holds it and attaches it to each call (ruling 2026-10-10).";

export {
  listAudiences,
  listMembers,
  subscribe,
  unsubscribe,
  updateTags,
  listCampaigns,
  listSegments,
  getCampaignReport,
  subscriberHash,
  refusingSender,
  MAILCHIMP_API_ROLE,
  type Audience,
  type AudiencePage,
  type Member,
  type MemberPage,
  type MemberResult,
  type MemberStatus,
  type SubscribeStatus,
  type SubscribeOptions,
  type UnsubscribeOptions,
  type UpdateTagsOptions,
  type ListMembersOptions,
  type ListCampaignsOptions,
  type Segment,
  type SegmentPage,
  type Campaign,
  type CampaignPage,
  type CampaignReport,
  type MergeFieldValue,
  type OptInRecord,
  type Page,
  type AuthenticatedSender,
  type SenderRequest,
  type SenderResponse,
} from "./outbound.ts";

/** Retired: refuses. See RETIRED_MESSAGE. */
export async function install(..._args: unknown[]): Promise<never> {
  throw new ExtensionError(MailchimpErrorCode.CREDENTIAL_BROKER_UNAVAILABLE, RETIRED_MESSAGE);
}

/** Nothing is held, so there is nothing to clear. */
export function uninstall(): void {}

export { createRouteSender, type RouteSenderContext } from "./route-sender.ts";
export { MAILCHIMP_SETTINGS, type MailchimpSettings } from "./settings.ts";
export { syncSubscribers, syncCampaigns, syncSegments, campaignWindowStart, type SyncResult, type SyncOptions, type SyncTables } from "./sync.ts";
export { handlers, type HandlerDeps, type FunctionName } from "./handlers.ts";
