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
