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
