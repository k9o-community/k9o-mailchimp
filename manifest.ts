/**
 * k9o-mailchimp: Mailchimp audiences, contacts, tags and campaign metrics, synced into the project's tables. Circuit,
 * `function_category: crm-support` (the reclassification from Anchor stands). The core is
 * the contacts job (audiences in, subscribe and unsubscribe write-back, tags) plus the collection sync of subscribers, campaigns
 * and segments (spec sections 6, 8-10). The spec wins everywhere except the classification.
 *
 * This package holds NO vendor credential. Every operation (src/outbound.ts) is handed to an
 * AuthenticatedSender; in the deployed functions that is the route sender (src/route-sender.ts), which asks the platform to send
 * the request with the credential it holds for a role.
 *
 * CONNECTION: API key by direct entry (spec section 5 fallback). `requires` declares the role `mailchimp-api-key`
 * (issuer operator-endpoint, shape http_basic): Mailchimp accepts HTTP Basic with any username and the API key as the password.
 * The operator binds the key and the datacenter origin `<dc>.api.mailchimp.com` (one variable label under the fixed suffix,
 * https only); requests are path-relative (`/3.0/...`) and the extension never names the host. Every operation sends under
 * this role (MAILCHIMP_API_ROLE).
 *
 * OAUTH ROLE NOT DECLARED: the spec's Connect-to-Mailchimp role is `mailchimp-api` (oauth2_authorization_code, provider
 * `mailchimp`), but the platform's OAuth provider registry has no mailchimp entry, so declaring it would be a requirement
 * nothing can satisfy. It is added next to the API-key role when the provider exists:
 *   { role: "mailchimp-api", shape: "oauth2_authorization_code", provider: "mailchimp" }
 *   - the token exchange needs the client secret, so the platform holds it; Mailchimp tokens do not expire and have no refresh
 *     token; the host comes from the OAuth metadata call (`api_endpoint`); the token is used as `Authorization: Bearer`.
 *   - scopes: the spec lists audiences:read, campaigns:read, campaigns:write; Mailchimp OAuth has no scope list (spec 17, open).
 *
 * EMAIL SEND (spec section 6 `email.send`, MAILCHIMP_SEND_DISABLED 422) IS NOT BUILT AND NO email_send FUNCTION IS DECLARED. It is a
 * spec requirement that waits on the platform: Mandrill authenticates with its API key inside the JSON request body, and the
 * platform's credential shapes cannot inject a key into a body (the same missing shape as JSON-body routing keys); an extension
 * may not hold the key. When a body-key credential shape exists, the Mandrill credential is a separate `requires` role and
 * `email_send` is declared with it in the same change. The error code is defined (src/error.ts) and nothing emits it yet.
 * Not built either, and each missing: the audit events (section 8-10), the personal-data column declarations and erasure
 * fan-out, the `email` channel provider obligations (section 6, an owner decision), the scheduled run of the syncs
 * (`full_sync_cadence`; the sync functions are plain on-demand functions), and install settings read from the platform (the
 * spec defaults apply, src/settings.ts).
 *
 * Stored in the project's own tables (migrations/): subscribers, campaigns, segments. Written only by the sync functions.
 *
 * No `hooks` and no `webhookIngress` declared: the validator refuses hooks without surfaces.runtime_api.function, and the spec
 * has no webhook receive (section 13; sync is polling).
 */

import type { Manifest } from "@k9o/extension-manifest";
import { MANIFEST_VERSION_V2_LAUNCH } from "@k9o/extension-manifest";

type ListingExtension = {
  listing: {
    tagline: string;
    summary: string;
    description: string;
    appIconUrl?: string;
    bannerUrl?: string;
    previewUrls?: readonly string[];
    categories_secondary: readonly string[];
    keywords: readonly string[];
    // appIconUrl, bannerUrl and previewUrls are not declared: the validator requires an https:// URL and the
    // `/brand/extensions/mailchimp/...` paths are not one. Declare them with the real asset host once it exists.
  };
};

export const manifest: Manifest & ListingExtension = {
  manifest_version: MANIFEST_VERSION_V2_LAUNCH,
  slug: "mailchimp",
  name: "Mailchimp",
  version: "0.1.6",
  publisher: {
    name: "Kilimanjaro",
    url: "https://kilimanjaro.dev",
  },
  description:
    "Mailchimp audiences and contacts in Pathmaker Workflows: list audiences and members, subscribe and unsubscribe contacts with opt-in details, manage tags, read campaign metrics, and sync subscribers, campaigns and segments into your project's tables.",
  permissions: [
    { domain: "egress", action: "authenticated_send", qualifier: ["mailchimp-api-key"] },
    { domain: "tables", action: "schema", qualifier: "_self" },
    { domain: "tables", action: "read", qualifier: "_self" },
    { domain: "tables", action: "write", qualifier: "_self" },
  ],
  requires: [
    {
      role: "mailchimp-api-key",
      issuer: "operator-endpoint",
      shape: "http_basic",
      purpose:
        "Reads audiences, contacts, segments and campaign metrics; subscribes, unsubscribes and tags contacts. HTTP Basic, API key as password; the operator binds the <dc>.api.mailchimp.com origin.",
    },
  ],
  surfaces: {
    console: null,
    runtime_api: null,
    background_logic: {
      runtime_tier: "wasm",
      functions: [
        {
          name: "list_audiences",
          runtime: "bun",
          tier: "sandbox",
          entry_point: "src/background.ts",
          description: "Lists the audiences (lists) of the connected Mailchimp account, one page.",
        },
        {
          name: "list_members",
          runtime: "bun",
          tier: "sandbox",
          entry_point: "src/background.ts",
          description: "Lists the contacts of one audience, one page, optionally by status or change time.",
        },
        {
          name: "subscribe",
          runtime: "bun",
          tier: "sandbox",
          entry_point: "src/background.ts",
          description: "Adds a contact to an audience or updates its merge fields; an existing unsubscribed contact is not re-subscribed.",
        },
        {
          name: "unsubscribe",
          runtime: "bun",
          tier: "sandbox",
          entry_point: "src/background.ts",
          description: "Sets a contact's status in an audience to unsubscribed.",
        },
        {
          name: "update_tags",
          runtime: "bun",
          tier: "sandbox",
          entry_point: "src/background.ts",
          description: "Adds and removes tags on one contact.",
        },
        {
          name: "list_campaigns",
          runtime: "bun",
          tier: "sandbox",
          entry_point: "src/background.ts",
          description: "Lists campaigns, one page, optionally by status or send time.",
        },
        {
          name: "campaign_report",
          runtime: "bun",
          tier: "sandbox",
          entry_point: "src/background.ts",
          description: "Reads the opens, clicks and bounces of one sent campaign.",
        },
        {
          name: "sync_subscribers",
          runtime: "bun",
          tier: "sandbox",
          entry_point: "src/background.ts",
          description: "Pages the contacts of the declared audiences (all audiences when none are declared) into the subscribers table.",
        },
        {
          name: "sync_campaigns",
          runtime: "bun",
          tier: "sandbox",
          entry_point: "src/background.ts",
          description: "Pages the campaigns sent inside the rolling window, with their report counts, into the campaigns table.",
        },
        {
          name: "sync_segments",
          runtime: "bun",
          tier: "sandbox",
          entry_point: "src/background.ts",
          description: "Pages the segments of the declared audiences into the segments table.",
        },
      ],
    },
  },
  schema: {
    tables: ["subscribers", "campaigns", "segments"],
    migrations: "./migrations/",
  },
  // the subscribers table holds contacts. Erasure deletes the whole row, never one column.
  personal_data: [
    {
      table: "subscribers",
      subject_kind: "contact",
      subject_column: "email",
      columns: [
        { name: "email", class: "contact" },
        { name: "merge_fields", class: "identifier" },
        { name: "tags", class: "content" },
        { name: "email_hash", class: "identifier" },
      ],
    },
    { table: "campaigns", no_personal_data: true },
    { table: "segments", no_personal_data: true },
  ],
  attribution: {
    built_by: "Kilimanjaro",
    function_category: "crm-support",
  },
  listing: {
    tagline: "Mailchimp audiences, contacts and campaign metrics.",
    documentation_url: "https://github.com/k9o-community/k9o-mailchimp/docs/",
    summary: "Mailchimp audiences, contacts, tags and campaign metrics from Pathmaker Workflows, synced into your project's tables.",
    description: [
      "**Keep your Mailchimp audiences in step with the rest of your stack.** Read audiences and their contacts, subscribe and unsubscribe contacts from a Workflow, tag them, and read campaign opens, clicks and bounces. Sync subscribers, campaigns and segments into tables in your project so the rest of your stack can read them.",
      "",
      "- **Audiences and contacts:** list audiences, page through a contact list, filter by status or by change time",
      "- **Subscribe and unsubscribe:** add or update a contact with merge fields; an existing unsubscribed contact is never re-subscribed by an update",
      "- **Opt-in details:** pass the opt-in IP address and time with a subscribe; Mailchimp records them",
      "- **Tags:** add and remove tags on a contact",
      "- **Campaign metrics:** list campaigns and read a campaign's opens, clicks and bounces",
      "- **Sync into your project's tables:** subscribers, campaigns (opens, clicks, bounces, recipients) and segments, updated in place on each run",
      "",
      "**Connection.** Connect with a Mailchimp API key, entered directly by your project administrator and held by the platform; the extension never sees it.",
    ].join("\n"),
    categories_secondary: ["crm", "contacts", "marketing", "mailchimp"],
    keywords: ["mailchimp", "audience", "contacts", "subscribers", "tags", "campaigns", "segments", "sync", "crm"],
  },
};
