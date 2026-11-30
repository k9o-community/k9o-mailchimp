# Mailchimp usage guide

Tasks in the order you do them. For orientation, see the [README](README.md); for every field and error, see the [API reference](api-reference.md). Placeholders are listed in the README.

For: integrators and operators.

## Contents

1. [List your audiences](#1-list-your-audiences)
2. [Read the contacts of an audience](#2-read-the-contacts-of-an-audience)
3. [Subscribe a contact](#3-subscribe-a-contact)
4. [Unsubscribe a contact](#4-unsubscribe-a-contact)
5. [Tag a contact](#5-tag-a-contact)
6. [Sync subscribers and segments into your tables](#6-sync-subscribers-and-segments-into-your-tables)
7. [Read campaign metrics](#7-read-campaign-metrics)
8. [Rotate the API key](#8-rotate-the-api-key)
9. [Stop it and remove its data](#9-stop-it-and-remove-its-data)
10. [Follow the data end to end](#10-follow-the-data-end-to-end)

A function is called with a JSON body. The gateway supplies the URL and the token for each function; the extension names neither. Every snippet below reads the token from the environment and takes the URL as a placeholder.

## 1. List your audiences

**Goal**: Read the ids of the audiences in the connected Mailchimp account.

**Before you start**: The extension is installed in the project. The operator has entered the Mailchimp API key and the datacenter origin for the role `mailchimp-api-key`. You have the URL and a token for the function `list_audiences`. No snippet belongs to this task: the call is the body `{ "count": 100, "offset": 0 }` sent to that URL, and both fields are optional.

1. Send the body to `list_audiences`.
2. Read the response: `audiences`, an array of `{ id, name, memberCount }`, and `totalItems`.
3. Keep the `id` of the audience you work with. It is the `<audience-id>` the other tasks take.

**Check**: `audiences` holds the audiences you see in Mailchimp. `memberCount` is null when Mailchimp reports none.

**When it goes wrong**:

- `MAILCHIMP_CREDENTIAL_BROKER_UNAVAILABLE`: the platform's send did not complete. Ask the operator to check the credential.
- `MAILCHIMP_AUTH_FAILED`: Mailchimp refused the key. The operator enters a valid key for the datacenter that issued it.
- `MAILCHIMP_VALIDATION_ERROR`: `count` is not an integer from 1 to 1000, or `offset` is negative.

**Next**: read the contacts (task 2).

## 2. Read the contacts of an audience

**Goal**: Read one page of the contacts of an audience, filtered by status.

**Before you start**: Task 1 gave you an `<audience-id>`, and you hold the URL and a token for the function `list_members`.

1. Fill the placeholders and run the snippet. It sends `status`, `count` and `offset`; `sinceLastChanged` is the other filter.

`snippets/illustrative/list-members.ts`

Illustrative: shows the shape of the call. Replace the placeholders for your project.

```ts
// Read one page of contacts from an audience with the function `list_members`.
// The URL and the token are the ones the gateway gives you for the function; the token is read from the environment.

const functionUrl = "<function-url>";
const token = process.env["K9O_FUNCTION_TOKEN"];

const response = await fetch(functionUrl, {
  method: "POST",
  headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
  body: JSON.stringify({ audienceId: "<audience-id>", status: "subscribed", count: 100, offset: 0 }),
});
const body = await response.json();

if (response.ok) {
  // { members: [{ id, emailAddress, status, mergeFields, tags, lastChanged }], totalItems }
  for (const member of body.members) console.log(member.id, member.status, member.tags);
  console.log("total", body.totalItems);
} else if (body.code === "MAILCHIMP_NOT_FOUND") {
  // The audience id does not exist in the connected account.
  console.error(body.message);
} else {
  console.error(response.status, body.code, body.message);
}
```

**Check**: `members` lists contacts with `id` (the subscriber hash), `emailAddress`, `status`, `mergeFields`, `tags` (names) and `lastChanged`. `totalItems` counts every match, so page with `offset` until `offset + count` reaches it.

**When it goes wrong**:

- `MAILCHIMP_VALIDATION_ERROR`: `audienceId` is not 4 to 32 letters or digits, `status` is not one of `subscribed`, `unsubscribed`, `cleaned`, `pending`, `transactional`, `archived`, or `sinceLastChanged` is not an ISO 8601 date-time.
- `MAILCHIMP_NOT_FOUND`: the audience does not exist in the account.

**Next**: subscribe a contact (task 3).

## 3. Subscribe a contact

**Goal**: Add a contact to an audience, with merge fields and the opt-in details.

**Before you start**: You hold an `<audience-id>` and the URL and a token for the function `subscribe`. Decide the status for a new contact: `subscribed`, or `pending`, where Mailchimp sends the confirmation email (double opt-in). The default is `subscribed`.

1. Fill the placeholders and run the snippet. The extension lower-cases the address and sends a `PUT` for the contact's subscriber hash with `status_if_new`.

`snippets/illustrative/subscribe-contact.ts`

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

`optIn.ipOpt` and `optIn.timestampOpt` go to Mailchimp, which records them. The extension makes no statement about consent from them.

**Check**: The response is `{ id, emailAddress, status }`. For a new contact `status` is the `statusIfNew` you sent. Call `list_members` to see the contact.

**When it goes wrong**:

- The contact was unsubscribed and stays unsubscribed: the update applies `status_if_new` only, so an existing contact keeps its status. The contact re-subscribes through Mailchimp.
- `MAILCHIMP_VALIDATION_ERROR`: the address is not valid, `statusIfNew` is not `subscribed` or `pending`, a merge field key is not 1 to 50 letters, digits or underscores, a value is not a string, number, boolean or null, or `optIn` is malformed.
- `MAILCHIMP_API_ERROR`: Mailchimp refused the contact, for example a merge field it requires. The message holds Mailchimp's answer.

**Next**: unsubscribe a contact (task 4).

## 4. Unsubscribe a contact

**Goal**: Set a contact's status in one audience to `unsubscribed`.

**Before you start**: The contact is in the audience. You hold the URL and a token for the function `unsubscribe`.

1. Fill the placeholders and run the snippet. The contact stays in the audience with the status `unsubscribed`.

`snippets/illustrative/unsubscribe-contact.ts`

Illustrative: shows the shape of the call. Replace the placeholders for your project.

```ts
// Set a contact's status in an audience to unsubscribed with the function `unsubscribe`.
// The URL and the token are the ones the gateway gives you for the function; the token is read from the environment.

const functionUrl = "<function-url>";
const token = process.env["K9O_FUNCTION_TOKEN"];

const response = await fetch(functionUrl, {
  method: "POST",
  headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
  body: JSON.stringify({ audienceId: "<audience-id>", email: "<contact-email>" }),
});
const body = await response.json();

if (response.ok) {
  // { id, emailAddress, status } with status "unsubscribed".
  console.log(body.status);
} else if (body.code === "MAILCHIMP_NOT_FOUND") {
  // The contact is not in this audience.
  console.error(body.message);
} else {
  console.error(response.status, body.code, body.message);
}
```

**Check**: The response is `{ id, emailAddress, status }` with `status` `unsubscribed`.

**When it goes wrong**:

- `MAILCHIMP_NOT_FOUND`: the contact is not in that audience. The same address in another audience is a separate contact; call the function once per audience.
- `MAILCHIMP_VALIDATION_ERROR`: the address or the audience id is not valid.

**Next**: tag the contact (task 5).

## 5. Tag a contact

**Goal**: Add and remove tags on one contact.

**Before you start**: The contact is in the audience. You hold the URL and a token for the function `update_tags`.

1. Fill the placeholders and run the snippet. Send at least one name in `add` or `remove`, at most 100 together.

`snippets/illustrative/update-tags.ts`

Illustrative: shows the shape of the call. Replace the placeholders for your project.

```ts
// Add and remove tags on one contact with the function `update_tags`.
// The URL and the token are the ones the gateway gives you for the function; the token is read from the environment.

const functionUrl = "<function-url>";
const token = process.env["K9O_FUNCTION_TOKEN"];

const response = await fetch(functionUrl, {
  method: "POST",
  headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
  body: JSON.stringify({
    audienceId: "<audience-id>",
    email: "<contact-email>",
    add: ["<tag-to-add>"],
    remove: ["<tag-to-remove>"],
  }),
});
const body = await response.json();

if (response.ok) {
  // { added: string[], removed: string[] }: the names that were sent, trimmed.
  console.log(body.added, body.removed);
} else {
  console.error(response.status, body.code, body.message);
}
```

**Check**: The response is `{ added, removed }`, the names the extension sent. It is not a read of the contact's tags: call `list_members` to see them.

**When it goes wrong**:

- `MAILCHIMP_VALIDATION_ERROR`: no tag was sent, more than 100 were sent, or a name is empty or longer than 100 characters.
- `MAILCHIMP_NOT_FOUND`: the contact is not in the audience.

**Next**: sync into your tables (task 6).

## 6. Sync subscribers and segments into your tables

**Goal**: Fill `subscribers` and `segments` from Mailchimp and read them.

**Before you start**: You hold the URL and a token for each of `sync_subscribers`, `sync_segments` and `sync_campaigns`. The syncs read every audience of the account, because the audience list is empty by default and no install can change it. Nothing runs them on a timer.

1. Run the snippet. It calls the three functions in turn. `since` is optional: it limits `sync_subscribers` to contacts changed at or after that time and `sync_campaigns` to campaigns sent at or after it, never earlier than the 90-day window. `sync_segments` ignores it.

`snippets/illustrative/run-sync.ts`

Illustrative: shows the shape of the call. Replace the placeholders for your project.

```ts
// Run the three syncs one after another. Each is an on-demand function; nothing runs them on a timer.
// The URLs and the token are the ones the gateway gives you for the functions; the token is read from the environment.

const token = process.env["K9O_FUNCTION_TOKEN"];
const functions = [
  { name: "sync_subscribers", url: "<sync-subscribers-function-url>" },
  { name: "sync_segments", url: "<sync-segments-function-url>" },
  { name: "sync_campaigns", url: "<sync-campaigns-function-url>" },
];

for (const fn of functions) {
  const response = await fetch(fn.url, {
    method: "POST",
    headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
    // `since` is optional and narrows a run to changes at or after that time.
    body: JSON.stringify({ since: "<since-time>" }),
  });
  const body = await response.json();

  if (response.ok) {
    // { upserted: number, skippedAudiences: string[] }
    console.log(fn.name, body.upserted, body.skippedAudiences);
  } else if (body.code === "MAILCHIMP_RATE_LIMITED") {
    // details.retryAfter holds the Retry-After header value from Mailchimp. Run the function again after that pause.
    console.error(fn.name, body.message);
  } else {
    console.error(fn.name, response.status, body.code, body.message);
  }
}
```

2. Read the synced rows.

`snippets/illustrative/read-synced-subscribers.ts`

Illustrative: shows the shape of the call. Replace the placeholders for your project.

```ts
// Read synced subscriber rows for one audience with the extension client.
// Run it inside a function or script that holds a plugin token for the project, with the extension's own tables granted to it.

import { createExtensionClient } from "@k9o/extensions";

const k9o = createExtensionClient({
  context: {
    pluginToken: process.env["K9O_PLUGIN_TOKEN"] ?? "",
    baseUrl: "<gateway-url>",
    projectId: "<project-id>",
    projectSlug: "<project-slug>",
  },
});

const { rows } = await k9o.tables.query("subscribers", { audience_id: "<audience-id>", status: "unsubscribed" }, { limit: 50 });
for (const row of rows) {
  console.log(row["email_hash"], row["status"], row["updated_at"]);
}
```

**Check**: Each sync returns `{ upserted, skippedAudiences }`. A second run with the same data reports the same `upserted` and adds no rows: the tables hold one row per `(audience_id, email_hash)` and one per segment id. `updated_at` is Mailchimp's `last_changed` for a contact, and the sync time when Mailchimp gives none.

**When it goes wrong**:

- `skippedAudiences` names an audience: Mailchimp answered 404 for it. The other audiences were synced.
- `MAILCHIMP_RATE_LIMITED`: the run stopped part way. Rows already upserted stay. Run it again after `details.retryAfter`.
- A contact removed in Mailchimp is still a row: a sync deletes no row.

**Next**: read campaign metrics (task 7).

## 7. Read campaign metrics

**Goal**: Read the opens, clicks and bounces of the campaigns sent in the last 90 days.

**Before you start**: You hold the URL and a token for `sync_campaigns` (task 6) and, for one campaign live, `campaign_report`.

1. Run `sync_campaigns`. It lists campaigns sent in the window, reads the report of each campaign whose status is `sent`, and upserts `campaigns`. `bounces` is hard plus soft bounces; `roas` is null.
2. Read the rows.

`snippets/illustrative/read-synced-campaigns.ts`

Illustrative: shows the shape of the call. Replace the placeholders for your project.

```ts
// Read synced campaign rows with the extension client.
// Run it inside a function or script that holds a plugin token for the project, with the extension's own tables granted to it.

import { createExtensionClient } from "@k9o/extensions";

const k9o = createExtensionClient({
  context: {
    pluginToken: process.env["K9O_PLUGIN_TOKEN"] ?? "",
    baseUrl: "<gateway-url>",
    projectId: "<project-id>",
    projectSlug: "<project-slug>",
  },
});

const { rows } = await k9o.tables.query("campaigns", { status: "sent" }, { limit: 50 });
for (const row of rows) {
  // opens, clicks and bounces are null for a campaign that is not sent or whose report was not found.
  console.log(row["campaign_id"], row["subject"], row["opens"], row["clicks"], row["bounces"], row["recipients"]);
}
```

For one campaign now, call `campaign_report` with `{ "campaignId": "<campaign-id>" }`. It returns `emailsSent`, `opens`, `uniqueOpens`, `clicks`, `uniqueClicks`, `hardBounces`, `softBounces` and `unsubscribed`, each a number or null.

**Check**: Each sent campaign has a row with its counts. A campaign that is not sent has null `opens`, `clicks` and `bounces`.

**When it goes wrong**:

- Counts are null for a sent campaign: its report returned 404. Run the sync again later.
- A campaign sent more than 90 days ago has no row: call `list_campaigns` with `sinceSendTime` for that range.

**Next**: rotate the key (task 8).

## 8. Rotate the API key

**Goal**: Replace the Mailchimp API key.

**Before you start**: You are the operator and hold the new key. No snippet belongs to this task.

1. Create the new key in Mailchimp.
2. Enter it for the role `mailchimp-api-key`, with the datacenter origin, where the platform holds credentials. The extension stores nothing and needs no change.
3. Call `list_audiences`.
4. Delete the old key in Mailchimp.

**Check**: `list_audiences` returns the account's audiences.

**When it goes wrong**:

- `MAILCHIMP_AUTH_FAILED`: the new key does not match the datacenter origin entered with it.
- `MAILCHIMP_CREDENTIAL_BROKER_UNAVAILABLE`: the platform did not complete the send. See the README troubleshooting table.

**Next**: remove the data (task 9).

## 9. Stop it and remove its data

**Goal**: Stop the calls and remove the synced rows.

**Before you start**: You are the operator.

1. Stop calling the functions. Nothing else calls them.
2. Delete the Mailchimp API key in Mailchimp, and remove the credential for `mailchimp-api-key`.
3. Uninstall the extension. The down migration drops `subscribers`, `campaigns` and `segments`, which holds every synced address, merge field and tag.

**Check**: The three tables no longer exist in the project.

**When it goes wrong**:

- Rows remain after you stop: they stay until the tables are dropped or you delete the rows. To remove one contact, delete its row; the extension has no erasure function.

## 10. Follow the data end to end

1. You call a function. The extension validates the body and builds a path under `/3.0/`.
2. The extension posts the method, path, headers and body to the platform's send route for the role `mailchimp-api-key`, with the call's plugin token.
3. The platform adds the API key and sends the request to `<dc>.api.mailchimp.com`.
4. Mailchimp answers. A 401 or 403 becomes `MAILCHIMP_AUTH_FAILED`, a 404 `MAILCHIMP_NOT_FOUND`, a 429 `MAILCHIMP_RATE_LIMITED`, any other non-2xx status `MAILCHIMP_API_ERROR`.
5. A list, subscribe, unsubscribe, tag or report function returns the mapped result to you and stores nothing.
6. A sync function pages Mailchimp 200 rows at a time and upserts each page into its table. The rows are the only copy the extension keeps.
