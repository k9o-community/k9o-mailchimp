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
