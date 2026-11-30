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
