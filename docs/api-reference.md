# Mailchimp API reference

Every function, table, setting, event and error of the Mailchimp extension. For orientation, see the [README](README.md).

The manifest declares ten functions under background logic and no route prefix, so the extension names no route URL. The gateway supplies the URL and the token for each function. A function takes a JSON body and returns a JSON object. Every function acts in the project it is called in, under the credential role `mailchimp-api-key`.

## Contents

1. [Functions](#1-functions)
2. [Routes and webhooks](#2-routes-and-webhooks)
3. [Tables](#3-tables)
4. [Schedules](#4-schedules)
5. [Settings](#5-settings)
6. [Events the extension writes](#6-events-the-extension-writes)
7. [Errors](#7-errors)

## 1. Functions

All ten run in one sandbox on the `bun` runtime, tier `sandbox`, entry point `src/background.ts`. The extension sets no HTTP status on an error: the error's `code` is the value in section 7, and Mailchimp's status is in `details.status` where Mailchimp answered.

Every function calls Mailchimp. None retries, none caches, and none has a rate limit of its own.

An email address is trimmed and lower-cased and must be 1 to 254 characters and match an address pattern. An audience id and a campaign id are 4 to 32 letters or digits. A field of another type than the one listed fails validation with `MAILCHIMP_VALIDATION_ERROR`. A field not listed is ignored.

### `list_audiences`

Lists the audiences of the connected account, one page.

| | |
|---|---|
| Called by | any caller the gateway admits to the function |
| Needs | the credential role `mailchimp-api-key`, bound by the operator for the project |
| Idempotent | yes (a read) |
| Limits | `count` 1 to 1000 |

**Input**

| Field | Type | Required | Default | Notes |
|---|---|---|---|---|
| `count` | integer | no | 100 | 1 to 1000. |
| `offset` | integer | no | 0 | 0 or more. |

**Output**

| Field | Type | Notes |
|---|---|---|
| `audiences` | array of object | Each `{ id: string, name: string, memberCount: integer or null }`. |
| `totalItems` | integer | Mailchimp's total, or the length of the page when Mailchimp gives none. |

**Errors**: `MAILCHIMP_VALIDATION_ERROR` for a bad `count` or `offset`; the Mailchimp and platform errors in section 7.

**Example**: none; the first task of the [usage guide](usage-guide.md) describes the call.

### `list_members`

Lists the contacts of one audience, one page.

| | |
|---|---|
| Called by | any caller the gateway admits to the function |
| Needs | the role `mailchimp-api-key` |
| Idempotent | yes (a read) |
| Limits | `count` 1 to 1000 |

**Input**

| Field | Type | Required | Default | Notes |
|---|---|---|---|---|
| `audienceId` | string | yes | | 4 to 32 letters or digits. |
| `status` | string | no | all | One of `subscribed`, `unsubscribed`, `cleaned`, `pending`, `transactional`, `archived`. |
| `sinceLastChanged` | ISO 8601 timestamp | no | | Only contacts changed at or after this time. |
| `count` | integer | no | 100 | 1 to 1000. |
| `offset` | integer | no | 0 | 0 or more. |

**Output**

| Field | Type | Notes |
|---|---|---|
| `members` | array of object | Each `{ id: string, emailAddress: string, status: string, mergeFields: object, tags: array of string, lastChanged: ISO 8601 timestamp or null }`. `id` is the subscriber hash. |
| `totalItems` | integer | Mailchimp's total, or the page length when none. |

**Errors**: `MAILCHIMP_VALIDATION_ERROR`, `MAILCHIMP_NOT_FOUND` (unknown audience), and section 7.

**Example**: `snippets/illustrative/list-members.ts`

### `subscribe`

Adds a contact to an audience, or updates its merge fields. It sends `PUT /3.0/lists/{audienceId}/members/{subscriber hash}` with `status_if_new`, never `status`.

| | |
|---|---|
| Called by | any caller the gateway admits to the function |
| Needs | the role `mailchimp-api-key` |
| Idempotent | yes: the same call writes the same contact state; the extension keeps no key |
| Limits | merge field keys 1 to 50 characters |

**Input**

| Field | Type | Required | Default | Notes |
|---|---|---|---|---|
| `audienceId` | string | yes | | 4 to 32 letters or digits. |
| `email` | string | yes | | Sent lower-case. |
| `statusIfNew` | string | no | `subscribed` | `subscribed` or `pending`. Applies only when the contact is new; an existing contact keeps its status. |
| `mergeFields` | object | no | none | Keys match `[A-Za-z0-9_]{1,50}`; values are string, number, boolean or null. |
| `optIn.ipOpt` | string | no | none | 1 to 45 characters. Sent as `ip_opt`. |
| `optIn.timestampOpt` | ISO 8601 timestamp | no | none | Sent as `timestamp_opt`. |

**Output**

| Field | Type | Notes |
|---|---|---|
| `id` | string | The subscriber hash. |
| `emailAddress` | string | The address Mailchimp holds. |
| `status` | string | The contact's status after the call. |

**Errors**: `MAILCHIMP_VALIDATION_ERROR`, `MAILCHIMP_API_ERROR` (for example a required merge field missing), and section 7.

**Example**: `snippets/illustrative/subscribe-contact.ts`

### `unsubscribe`

Sets a contact's status in an audience to `unsubscribed` with `PATCH /3.0/lists/{audienceId}/members/{subscriber hash}`. The contact stays in the audience.

| | |
|---|---|
| Called by | any caller the gateway admits to the function |
| Needs | the role `mailchimp-api-key` |
| Idempotent | yes: repeating it leaves the status `unsubscribed` |
| Limits | none of its own |

**Input**

| Field | Type | Required | Default | Notes |
|---|---|---|---|---|
| `audienceId` | string | yes | | 4 to 32 letters or digits. |
| `email` | string | yes | | |

**Output**: `{ id, emailAddress, status }` as for `subscribe`; `status` is `unsubscribed` when Mailchimp returns none.

**Errors**: `MAILCHIMP_VALIDATION_ERROR`, `MAILCHIMP_NOT_FOUND` (the contact is not in the audience), and section 7.

**Example**: `snippets/illustrative/unsubscribe-contact.ts`

### `update_tags`

Adds and removes tags on one contact with `POST /3.0/lists/{audienceId}/members/{subscriber hash}/tags`. Each added name is sent `active`, each removed name `inactive`.

| | |
|---|---|
| Called by | any caller the gateway admits to the function |
| Needs | the role `mailchimp-api-key` |
| Idempotent | yes: a tag already in the sent state stays in it |
| Limits | 100 names in `add` and `remove` together; each 1 to 100 characters |

**Input**

| Field | Type | Required | Default | Notes |
|---|---|---|---|---|
| `audienceId` | string | yes | | |
| `email` | string | yes | | |
| `add` | array of string | no | `[]` | Names are trimmed. |
| `remove` | array of string | no | `[]` | Names are trimmed. |

At least one name is required across the two.

**Output**

| Field | Type | Notes |
|---|---|---|
| `added` | array of string | The trimmed names sent as active. |
| `removed` | array of string | The trimmed names sent as inactive. |

**Errors**: `MAILCHIMP_VALIDATION_ERROR` (no tag, more than 100, a name that is not a non-empty string of at most 100 characters), `MAILCHIMP_NOT_FOUND`, and section 7.

**Example**: `snippets/illustrative/update-tags.ts`

### `list_campaigns`

Lists campaigns, one page, with `GET /3.0/campaigns`.

| | |
|---|---|
| Called by | any caller the gateway admits to the function |
| Needs | the role `mailchimp-api-key` |
| Idempotent | yes (a read) |
| Limits | `count` 1 to 1000 |

**Input**

| Field | Type | Required | Default | Notes |
|---|---|---|---|---|
| `status` | string | no | all | One of `save`, `paused`, `schedule`, `sending`, `sent`. |
| `sinceSendTime` | ISO 8601 timestamp | no | | Only campaigns sent at or after this time. |
| `count` | integer | no | 100 | 1 to 1000. |
| `offset` | integer | no | 0 | 0 or more. |

**Output**

| Field | Type | Notes |
|---|---|---|
| `campaigns` | array of object | Each `{ id: string, type: string, status: string, subjectLine: string or null, sendTime: ISO 8601 timestamp or null, emailsSent: integer or null }`. |
| `totalItems` | integer | Mailchimp's total, or the page length when none. |

**Errors**: `MAILCHIMP_VALIDATION_ERROR` and section 7.

**Example**: none.

### `campaign_report`

Reads the report of one campaign with `GET /3.0/reports/{campaignId}`.

| | |
|---|---|
| Called by | any caller the gateway admits to the function |
| Needs | the role `mailchimp-api-key` |
| Idempotent | yes (a read) |
| Limits | none of its own |

**Input**

| Field | Type | Required | Default | Notes |
|---|---|---|---|---|
| `campaignId` | string | yes | | 4 to 32 letters or digits. |

**Output**

| Field | Type | Notes |
|---|---|---|
| `campaignId` | string | |
| `emailsSent` | integer or null | |
| `opens`, `uniqueOpens` | integer or null | Total and unique opens. |
| `clicks`, `uniqueClicks` | integer or null | Total and unique clicks. |
| `hardBounces`, `softBounces` | integer or null | |
| `unsubscribed` | integer or null | |

A value Mailchimp does not return, or returns as a non-number, is null.

**Errors**: `MAILCHIMP_VALIDATION_ERROR`, `MAILCHIMP_NOT_FOUND` (no report for the id), and section 7.

**Example**: none.

### `sync_subscribers`

Pages the contacts of each audience into `subscribers`. The audiences are the setting `audience_ids`; when it is empty, every audience of the account, read 200 at a time.

| | |
|---|---|
| Called by | any caller the gateway admits to the function |
| Needs | the role `mailchimp-api-key`; the tables permission `_self` |
| Idempotent | yes: each row upserts on `(audience_id, email_hash)` |
| Limits | 200 rows per request and upsert; 5000 pages per audience |

**Input**

| Field | Type | Required | Default | Notes |
|---|---|---|---|---|
| `since` | ISO 8601 timestamp | no | none | Only contacts changed at or after this time (`since_last_changed`). A value that is not an ISO 8601 date-time fails with `MAILCHIMP_VALIDATION_ERROR`. |

Settings are never read from the body.

**Output**

| Field | Type | Notes |
|---|---|---|
| `upserted` | integer | Rows written in this run. |
| `skippedAudiences` | array of string | Audience ids for which Mailchimp answered 404. The run continues with the others. |

Row values: `email_hash` is the Mailchimp subscriber id, `email` the address, `status`, `tags` the tag names as a JSON array, `merge_fields`, `audience_id`, and `updated_at` the contact's `last_changed`, or the run time when Mailchimp gives none. A contact whose id is empty is skipped.

**Errors**: `MAILCHIMP_VALIDATION_ERROR`, and section 7. Any error other than a 404 on an audience stops the run; rows written before it stay.

**Example**: `snippets/illustrative/run-sync.ts`

### `sync_segments`

Pages the segments of each audience into `segments`, with the same audience selection as `sync_subscribers`.

| | |
|---|---|
| Called by | any caller the gateway admits to the function |
| Needs | the role `mailchimp-api-key`; the tables permission `_self` |
| Idempotent | yes: each row upserts on `segment_id` |
| Limits | 200 rows per request and upsert; 5000 pages per audience |

**Input**: the body may carry `since`, which this function does not use.

**Output**: `{ upserted, skippedAudiences }` as for `sync_subscribers`.

Row values: `segment_id`, `audience_id`, `name`, `type`, `member_count`, and `updated_at` from Mailchimp, or the run time when Mailchimp gives none.

**Errors**: as for `sync_subscribers`.

**Example**: `snippets/illustrative/run-sync.ts`

### `sync_campaigns`

Pages the campaigns sent inside the rolling window into `campaigns`, with the counts from each sent campaign's report.

| | |
|---|---|
| Called by | any caller the gateway admits to the function |
| Needs | the role `mailchimp-api-key`; the tables permission `_self` |
| Idempotent | yes: each row upserts on `campaign_id` |
| Limits | 200 rows per request and upsert; 5000 pages |

**Input**

| Field | Type | Required | Default | Notes |
|---|---|---|---|---|
| `since` | ISO 8601 timestamp | no | none | The start of the read is the later of this time and now minus 90 days (`sync_campaigns_days`). |

**Output**: `{ upserted, skippedAudiences }`; `skippedAudiences` is always empty here.

Row values: `campaign_id`, `subject`, `send_time`, `type`, `status`, `updated_at` (the run time), and for a campaign whose status is `sent`: `opens` (total opens), `clicks` (total clicks), `bounces` (hard plus soft; null when both are null) and `recipients` (the report's `emails_sent`, otherwise the list's). A campaign that is not sent has null `opens`, `clicks` and `bounces`, and `recipients` from the list. A sent campaign whose report returns 404 keeps null counts. `roas` is always null.

**Errors**: as for `sync_subscribers`, except that a 404 on a report is not an error.

**Example**: `snippets/illustrative/run-sync.ts`

## 2. Routes and webhooks

The manifest declares no route surface and no webhook ingress. The extension has no route and no webhook.

## 3. Tables

Created by the migration `20261111000001_init`, in the project's own schema for the extension. The extension's functions write them through the tables API with an upsert on the key shown. No trigger, function or grant is created. Retention: none. The down migration drops the three tables.

Who reads and writes: only the sync functions write. A caller holding a plugin token with the extension's tables granted reads them; a read returns what the platform's table API returns, with no page size set by the extension.

### `subscribers`

Primary key `(audience_id, email_hash)`. Index `idx_subscribers_audience` on `audience_id`.

| Column | Type | Null | Default | Meaning |
|---|---|---|---|---|
| `email_hash` | text | no | | The Mailchimp subscriber id: MD5 of the lower-case address, unkeyed. Personal data. |
| `email` | text | no | | The address. Personal data. |
| `status` | text | no | | Mailchimp's status string. |
| `tags` | jsonb | no | `[]` | Tag names. Personal data. |
| `merge_fields` | jsonb | no | `{}` | Merge fields. Personal data. |
| `audience_id` | text | no | | The audience. |
| `updated_at` | timestamptz | no | | The contact's last change in Mailchimp, or the sync time. |

### `campaigns`

Primary key `campaign_id`.

| Column | Type | Null | Default | Meaning |
|---|---|---|---|---|
| `campaign_id` | text | no | | Mailchimp campaign id. |
| `subject` | text | yes | | Subject line. |
| `send_time` | timestamptz | yes | | Send time. |
| `type` | text | no | | Campaign type. |
| `status` | text | no | | Campaign status. |
| `opens` | integer | yes | | Total opens. |
| `clicks` | integer | yes | | Total clicks. |
| `bounces` | integer | yes | | Hard plus soft bounces. |
| `recipients` | integer | yes | | Emails sent. |
| `roas` | numeric | yes | | Always null. |
| `updated_at` | timestamptz | no | | The sync time. |

### `segments`

Primary key `segment_id`. Index `idx_segments_audience` on `audience_id`.

| Column | Type | Null | Default | Meaning |
|---|---|---|---|---|
| `segment_id` | text | no | | Mailchimp segment id. |
| `audience_id` | text | no | | The audience. |
| `name` | text | no | | Segment name. |
| `type` | text | no | | Segment type. |
| `member_count` | integer | yes | | Members. |
| `updated_at` | timestamptz | no | | Mailchimp's update time, or the sync time. |

## 4. Schedules

The extension declares no schedule. The sync functions run when called.

## 5. Settings

The manifest declares no setting. The code holds three fixed values (`src/settings.ts`). No install can change them and a request value changes nothing.

| Name | Type | Default | Range | Used by |
|---|---|---|---|---|
| `full_sync_cadence` | `daily`, `weekly` or `manual` | `daily` | the three values | Nothing; no schedule reads it. |
| `audience_ids` | array of string | `[]` | at most 50 ids | `sync_subscribers`, `sync_segments`; empty means every audience. |
| `sync_campaigns_days` | integer | `90` | 1 to 730 | `sync_campaigns`. |

## 6. Events the extension writes

None. The extension writes no audit event.

## 7. Errors

The extension sets no HTTP status. A function throws an error with a `code`, a `message` and, for some codes, `details`. Mailchimp's status is in `details.status` and the request path in `details.path`.

| Code | When | Reasons and details | Retry |
|---|---|---|---|
| `MAILCHIMP_VALIDATION_ERROR` | A field failed a check before any call. | The message names the field: `audienceId`, `campaignId`, `email`, `count`, `offset`, `status`, `statusIfNew`, `mergeFields`, `optIn.ipOpt`, `optIn.timestampOpt`, `since`, `sinceLastChanged`, `sinceSendTime`, `add`, `remove`, or the tag count. | No; fix the field. |
| `MAILCHIMP_AUTH_FAILED` | Mailchimp answered 401 or 403. | `details`: `status`, `path`. | After the operator enters a valid key. |
| `MAILCHIMP_NOT_FOUND` | Mailchimp answered 404. | `details`: `status`, `path`. | No; check the id. |
| `MAILCHIMP_RATE_LIMITED` | Mailchimp answered 429. | `details`: `status`, `retryAfter` (the `Retry-After` value, or null), `path`. | Yes, after `retryAfter`. |
| `MAILCHIMP_API_ERROR` | Mailchimp answered another status outside 200 to 299, or a 2xx body that is not JSON. | `details`: `status`, `path`, and `body` (the first 500 characters) for a status error. | Depends on the status. |
| `MAILCHIMP_CREDENTIAL_BROKER_UNAVAILABLE` | The platform's authenticated send did not complete, and no Mailchimp response was received. | The message names the reason: `bad_target` (the path is not path-relative), `platform <status>` (the platform answered with that status; `details` carry `platformStatus` and `platformCode`, the platform's code or null), or `unreadable_reply` (the platform's answer had no numeric status). | Yes, once the cause is fixed. |
| (no code) | The call arrived without a base URL, project slug or plugin token. The message is `dispatch context incomplete: the frame carries no baseUrl, projectSlug or pluginToken`. | None. | No; the call came from outside the gateway. |

`MAILCHIMP_SEND_DISABLED` is defined and the extension never returns it: no function sends email.
