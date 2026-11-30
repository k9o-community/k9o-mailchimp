/**
 * Effective install settings for mailchimp.
 *
 * The platform offers no install-settings reader to an extension yet, so the SPEC DEFAULT applies and no request value is read
 * (settings are never read from the request body; a caller must not decide the install's
 * configuration). Defaults are from the functional specification, section 14 (Feature flags). A datacenter is never a setting.
 * Sync code takes the settings as an argument so a test can inject a value; the deployed functions pass nothing and get these.
 */
export interface MailchimpSettings {
  /** Full audience + campaign sync schedule. Spec section 14: "daily". The schedule itself is platform work. */
  readonly fullSyncCadence: "daily" | "weekly" | "manual";
  /** Mailchimp audience ids to sync; empty means every audience. Spec section 14: []. At most 50. */
  readonly audienceIds: readonly string[];
  /** Rolling window, in days, for the campaign sync. Spec section 14: 90. 1 to 730. */
  readonly syncCampaignsDays: number;
}

export const MAILCHIMP_SETTINGS: MailchimpSettings = Object.freeze({
  fullSyncCadence: "daily",
  audienceIds: Object.freeze([]) as readonly string[],
  syncCampaignsDays: 90,
});
