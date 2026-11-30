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
