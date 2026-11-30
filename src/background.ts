/**
 * The packaged sandbox function for mailchimp: one invoke server serving every function in `handlers` (src/handlers.ts):
 * the seven operations and the three syncs. `bun run build:function` bundles it to dist/function/background.js.
 *
 * The plugin token rides each frame, so each call builds its own route sender and its own tables client; the registry client is
 * built from an inert boot context and does no I/O. The API key is bound to the `mailchimp-api-key` role by the platform; this
 * code never holds it, and the datacenter origin is the operator's binding, not a payload field.
 */
import { createExtensionClient, dispatchContextFromFrame, startInvokeServer } from "@k9o/extension-runtime";
import { handlers } from "./handlers.ts";
import { createRouteSender } from "./route-sender.ts";

const EXTENSION_SLUG = "mailchimp";

const registry = createExtensionClient({
  context: { pluginToken: "boot-inert", baseUrl: "http://127.0.0.1:0", projectId: "boot", projectSlug: "boot" },
});

for (const name of Object.keys(handlers) as (keyof typeof handlers)[]) {
  registry.functions.handle(name, async (req) => {
    const ctx = dispatchContextFromFrame(req.context).client;
    const { baseUrl, projectSlug, pluginToken } = ctx;
    if (baseUrl === undefined || projectSlug === undefined || pluginToken === undefined) {
      throw new Error("dispatch context incomplete: the frame carries no baseUrl, projectSlug or pluginToken");
    }
    const sender = createRouteSender({ baseUrl, projectSlug, extensionSlug: ctx.extensionSlug ?? EXTENSION_SLUG, pluginToken });
    const tables = createExtensionClient({ context: ctx }).tables;
    return handlers[name](req.payload, { sender, tables });
  });
}

startInvokeServer(registry.functions, { bff: registry.bff, hooks: registry.hooks });
