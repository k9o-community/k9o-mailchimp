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
