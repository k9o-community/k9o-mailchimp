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
