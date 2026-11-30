# Mailchimp

The Mailchimp extension reads Mailchimp audiences, contacts, segments and campaign reports, subscribes, unsubscribes and tags contacts, and syncs subscribers, segments and campaigns into three tables in your project. It connects to the Mailchimp Marketing API (version 3) with an API key that the operator enters and the platform holds; the extension never sees the key.

For: evaluators (sections 2 and 3), integrators (sections 1 and 4 and the usage guide), operators (sections 5 to 7 and the API reference).

## Contents

1. [Quick start](#1-quick-start)
2. [What it does and does not do](#2-what-it-does-and-does-not-do)
3. [Requirements](#3-requirements)
4. [Install and configure](#4-install-and-configure)
5. [Troubleshooting](#5-troubleshooting)
6. [What it stores and where it sends data](#6-what-it-stores-and-where-it-sends-data)
7. [Limits](#7-limits)
8. [Placeholders](#8-placeholders)
9. [Where to go next](#9-where-to-go-next)

## 1. Quick start

The extension has no quick start that runs from a clean project, because every call needs an installed extension, a Mailchimp API key that the operator enters for the role `mailchimp-api-key`, and a function URL and token from your gateway.

Before you start, you need:

1. The extension installed in a project.
2. The API key and the datacenter origin entered by the operator for `mailchimp-api-key`.
3. The URL and a token for the function `list_audiences`.

The first task of the [usage guide](usage-guide.md) lists your audiences and reads the ids the other functions take.

### Example

This adds one contact to an audience with the function `subscribe`. Replace the placeholders with your own values. It is `snippets/illustrative/subscribe-contact.ts`.

Illustrative: shows the shape of the call. Replace the placeholders for your project.

```ts
// Add a contact to an audience, or update its merge fields, with the function `subscribe`.
// The URL and the token are the ones the gateway gives you for the function; the token is read from the environment.

const functionUrl = "<function-url>";
const token = process.env["K9O_FUNCTION_TOKEN"];

const response = await fetch(functionUrl, {
  method: "POST",
  headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
  body: JSON.stringify({
    audienceId: "<audience-id>",
    email: "<contact-email>",
    statusIfNew: "pending",
    mergeFields: { FNAME: "<first-name>" },
    optIn: { ipOpt: "<opt-in-ip>", timestampOpt: "<opt-in-time>" },
  }),
});
const body = await response.json();

if (response.ok) {
  // { id, emailAddress, status }. An existing contact keeps its status.
  console.log(body.id, body.status);
} else if (body.code === "MAILCHIMP_VALIDATION_ERROR") {
  // A field failed the checks before any call was made. The message names the field.
  console.error(body.message);
} else {
  console.error(response.status, body.code, body.message);
}
```

For tasks in order, read the [usage guide](usage-guide.md). For ready-to-adapt code, see the [snippets](snippets/illustrative/).

## 2. What it does and does not do

Mailchimp declares ten functions in the manifest's background logic. Seven call Mailchimp and three sync.

- `list_audiences`: lists the audiences of the connected account, one page.
- `list_members`: lists the contacts of one audience, one page, filtered by status or by change time.
- `subscribe`: adds a contact to an audience, or updates its merge fields. A contact that exists keeps its status, so an unsubscribed contact is not re-subscribed.
- `unsubscribe`: sets a contact's status in an audience to `unsubscribed`.
- `update_tags`: adds and removes tags on one contact.
- `list_campaigns`: lists campaigns, one page, filtered by status or send time.
- `campaign_report`: reads the opens, clicks, bounces and unsubscribes of one campaign.
- `sync_subscribers`, `sync_segments`, `sync_campaigns`: page Mailchimp and upsert rows into the tables `subscribers`, `segments` and `campaigns`.

The syncs run when you call them. Each call upserts on the table's key, so a repeated run updates rows and adds none.

Mailchimp does not:

- Send email. It declares no email-send function. A message goes out through Mailchimp itself or through another extension.
- Connect through OAuth. The one credential role is the API key, `mailchimp-api-key`.
- Run a sync on a schedule. No timer calls `sync_subscribers`, `sync_segments` or `sync_campaigns`; you call each one. The value `full_sync_cadence` has no effect.
- Write audit events. It writes none.
- Receive Mailchimp webhooks. It declares no webhook ingress, so subscribe, unsubscribe, bounce and complaint changes reach your tables only when a sync reads them.
- Write your tables back to Mailchimp. Data moves from Mailchimp into the tables; a row you edit in a table changes nothing in Mailchimp.
- Delete rows. A contact, segment or campaign removed in Mailchimp keeps its row until you remove the row or the tables are dropped.
- Record which event changed a consent state. A row holds the status Mailchimp reports at the time of the sync and the time Mailchimp last changed the contact.
- Read settings from the install or from a request. Section 4 lists the fixed values.
- Show a Console page. The manifest declares no Console surface and no route surface.
- Call another extension.

## 3. Requirements

| Need | Detail |
|---|---|
| Project | A project with the extension installed and consent given for the permissions in section 4. |
| Mailchimp account | A Mailchimp account and an API key for it. |
| Credential role | `mailchimp-api-key`, issuer `operator-endpoint`, shape `http_basic`. The operator enters the API key and the datacenter origin (`<dc>.api.mailchimp.com`) for the role. Mailchimp accepts HTTP Basic with any username and the API key as the password; the platform builds the header. |
| Function access | A token and a URL for each function, as the gateway supplies them. The manifest declares no route prefix, so the extension does not name the URL. |
| Table access | A plugin token for the project with the extension's own tables granted, to read synced rows. |

The extension holds no vendor credential, no Vault secret of its own and no webhook secret.

## 4. Install and configure

Permissions the install asks you to consent to:

| Permission | Why |
|---|---|
| `egress` `authenticated_send` for `mailchimp-api-key` | Every Mailchimp call goes through the platform's authenticated send under this role. |
| `tables` create, schema, read and write on `_self` | The extension creates and fills `subscribers`, `campaigns` and `segments`. |

Settings. The manifest declares no setting field. The code carries three fixed values and reads no install setting and no request field for them. A value in a request body is ignored, and no install can change them.

| Name | Type | Default | Range | Effect of the default |
|---|---|---|---|---|
| `full_sync_cadence` | `daily`, `weekly` or `manual` | `daily` | the three values | None. No schedule exists, so you call the sync functions. |
| `audience_ids` | array of string | `[]` | at most 50 ids | An empty list syncs every audience of the account. |
| `sync_campaigns_days` | integer | `90` | 1 to 730 | `sync_campaigns` reads campaigns sent in the last 90 days. |

The datacenter is not a setting. The operator binds it with the credential.

## 5. Troubleshooting

| You see | Cause | Fix |
|---|---|---|
| `MAILCHIMP_CREDENTIAL_BROKER_UNAVAILABLE` | The platform's authenticated send did not complete. No Mailchimp response was received. `details` carry `platformStatus` and `platformCode` when the platform answered with an error. | Check that the operator entered the key and the datacenter origin for `mailchimp-api-key` and that the install holds the `egress` permission. A retry sends the same call. |
| `MAILCHIMP_CREDENTIAL_BROKER_UNAVAILABLE` with `bad_target` in the message | The request path is not path-relative. | The extension builds its own paths; report it if you see this. |
| `MAILCHIMP_AUTH_FAILED` | Mailchimp answered 401 or 403. | The operator enters a valid key for the datacenter that issued it. |
| `MAILCHIMP_NOT_FOUND` | Mailchimp answered 404: the audience, campaign or contact does not exist. | Check the id. In a sync, a missing audience is skipped and listed in `skippedAudiences`. |
| `MAILCHIMP_RATE_LIMITED` | Mailchimp answered 429. `details.retryAfter` holds the `Retry-After` value or null. | Wait that long and call again. |
| `MAILCHIMP_API_ERROR` | Mailchimp answered another non-2xx status, or a body that is not JSON. | Read the message: it holds the status and the first 500 characters of the body. |
| `MAILCHIMP_VALIDATION_ERROR` | A field failed the checks before any call. | The message names the field; see the API reference. |
| A contact stays `unsubscribed` after `subscribe` | `subscribe` sends `status_if_new`, which applies to a new contact only. | A contact who unsubscribed re-subscribes through Mailchimp. |
| A tag change is not in the table | The tables change only when a sync runs. | Call `sync_subscribers`. |
| A removed contact is still in `subscribers` | A sync adds and updates rows and deletes none. | Delete the row. |
| `campaigns.opens` is null | The campaign is not `sent`, or its report returned 404. | Call `sync_campaigns` after the send. |
| Fewer campaigns than expected | `sync_campaigns` reads campaigns sent in the last 90 days. | Use `list_campaigns` with `sinceSendTime` for an older range. |
| `skippedAudiences` is not empty | An audience id returned 404. | Check the id. |

## 6. What it stores and where it sends data

Tables, created by the migration in the project's own schema:

**`subscribers`**: one row per audience and contact, keyed by `(audience_id, email_hash)`. It holds the address (`email`), the status, the tags as a JSON array of names, the merge fields as JSON, and `updated_at`. `email_hash` is the Mailchimp subscriber id, an unkeyed MD5 of the lower-case address. The same address in two audiences has two rows. The migration records `email`, `merge_fields`, `tags` and `email_hash` as personal data. The extension has no erasure function; a row is removed whole.

**`campaigns`**: one row per campaign id with subject, send time, type, status, opens, clicks, bounces, recipients, `roas` and `updated_at`. `roas` is always null.

**`segments`**: one row per segment id with audience id, name, type, member count and `updated_at`.

Only the sync functions write these tables. There is no retention job; rows stay until you delete them or the down migration drops the tables.

Where it sends data: the extension makes one kind of network call. It posts the request to the platform's own route, `<gateway-url>/@<project-slug>/extensions/mailchimp/credentials/mailchimp-api-key/send`, with the call's plugin token in an `Authorization` header. The body is the method, a path starting `/3.0/`, the headers `Accept` and `Content-Type` (`application/json`) and, for a write, a JSON body. The platform adds the API key and sends the request to the origin the operator bound, `<dc>.api.mailchimp.com`. If your network restricts outbound traffic from the platform, allow that host.

What leaves for Mailchimp: audience and campaign ids, the contact address (in the path as its MD5 hash and, on a subscribe, in the body), merge fields, the opt-in IP address and time, tag names, status values and paging parameters. A request whose path names a host, a scheme, a backslash, a control character or a dot segment is refused before any call.

The extension does not cache. Every call reaches Mailchimp.

Audit events: the extension writes none.

## 7. Limits

| Limit | Value |
|---|---|
| Page size of a list function | `count` 1 to 1000, default 100; `offset` 0 or more, default 0 |
| Page size inside a sync | 200 rows per request and per upsert |
| Pages per sync run, per audience or campaign list | 5000 |
| Audience and campaign id | 4 to 32 letters or digits |
| Email address | 1 to 254 characters, trimmed and lower-cased |
| Merge field key | 1 to 50 letters, digits or underscores; values are string, number, boolean or null |
| Tags per `update_tags` call | 100 in `add` and `remove` together; each name 1 to 100 characters |
| `optIn.ipOpt` | 1 to 45 characters |
| Retries | none; a failed call returns its error |
| Rate limit | none of its own; a Mailchimp 429 returns `MAILCHIMP_RATE_LIMITED` |

## 8. Placeholders

| Placeholder | Meaning |
|---|---|
| `<function-url>` | The URL the gateway gives the function you call. |
| `<sync-subscribers-function-url>`, `<sync-segments-function-url>`, `<sync-campaigns-function-url>` | The same, for each sync function. |
| `<gateway-url>` | The base URL of the project's gateway. |
| `<project-slug>` | The project's slug. |
| `<project-id>` | The project's id. |
| `<audience-id>` | A Mailchimp audience (list) id: 4 to 32 letters or digits. |
| `<contact-email>` | A contact's email address. |
| `<first-name>` | A value for the merge field `FNAME`. |
| `<opt-in-ip>` | The IP address the contact opted in from. |
| `<opt-in-time>` | The opt-in time as an ISO 8601 date-time. |
| `<since-time>` | An ISO 8601 date-time that narrows a sync. |
| `<tag-to-add>`, `<tag-to-remove>` | Tag names. |
| `<dc>` | The Mailchimp datacenter label of the account, one label. |

A token is read from the environment (`K9O_FUNCTION_TOKEN`, `K9O_PLUGIN_TOKEN`) and never written in a file.

## 9. Where to go next

- [Usage guide](usage-guide.md): list audiences, subscribe, unsubscribe and tag, sync into your tables, read campaign metrics, remove the data.
- [API reference](api-reference.md): every function, table, setting and error.
- [snippets/illustrative](snippets/illustrative/): code for each function or route, with placeholders for your own values.
