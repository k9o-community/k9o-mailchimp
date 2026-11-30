import { describe, expect, test } from "bun:test";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { manifest } from "../manifest.ts";
import * as main from "../src/main.ts";
import { install, uninstall, RETIRED_MESSAGE } from "../src/main.ts";
import { handlers } from "../src/handlers.ts";
import { MailchimpErrorCode } from "../src/error.ts";

const PKG = join(import.meta.dir, "..");
/** Source with block and line comments removed: what the code does, not what its comments explain. */
const code = (text: string) => text.replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");
const manifestText = readFileSync(join(PKG, "manifest.ts"), "utf8");

describe("mailchimp manifest", () => {
  test("slug, Circuit class by category, crm-support, no author-assigned flags", () => {
    expect(manifest.slug).toBe("mailchimp");
    expect(manifest.attribution?.function_category).toBe("crm-support");
    expect(manifest.attribution?.trailblazer).toBeUndefined();
    expect((manifest.attribution as Record<string, unknown>)["anchor"]).toBeUndefined();
  });

  test("requires exactly the api-key role: operator-endpoint, http_basic", () => {
    expect(manifest.requires).toEqual([
      { role: "mailchimp-api-key", issuer: "operator-endpoint", shape: "http_basic", purpose: expect.stringContaining("API key") },
    ]);
    expect(manifest.requires![0]).not.toHaveProperty("destination_hosts");
  });

  test("permissions: authenticated send for the api-key role, and the extension's own tables only", () => {
    expect(manifest.permissions).toEqual(
      expect.arrayContaining([
        { domain: "egress", action: "authenticated_send", qualifier: ["mailchimp-api-key"] },
        { domain: "tables", action: "read", qualifier: "_self" },
        { domain: "tables", action: "write", qualifier: "_self" },
      ]),
    );
    for (const p of manifest.permissions) expect(["egress", "tables"]).toContain(p.domain);
    expect((manifest.permissions as readonly { domain: string }[]).some((p) => p.domain === "secrets")).toBe(false);
  });

  test("declares the three tables and the migrations directory; no hooks, no ingress", () => {
    const m = manifest as Record<string, unknown>;
    expect(manifest.schema).toEqual({ tables: ["subscribers", "campaigns", "segments"], migrations: "./migrations/" });
    expect(manifest.hooks).toBeUndefined();
    expect(m["webhookIngress"]).toBeUndefined();
  });

  test("declares one sandbox function per handler, served from src/background.ts", () => {
    const fns = (manifest.surfaces as { background_logic: { functions: readonly { name: string; runtime: string; tier: string; entry_point: string; description: string }[] } }).background_logic.functions;
    expect(fns.map((f) => f.name).sort()).toEqual(Object.keys(handlers).sort());
    expect(fns.map((f) => f.name)).toEqual(
      expect.arrayContaining(["list_audiences", "list_members", "subscribe", "unsubscribe", "update_tags", "list_campaigns", "campaign_report", "sync_subscribers", "sync_campaigns", "sync_segments"]),
    );
    for (const f of fns) {
      expect(f.runtime).toBe("bun");
      expect(f.tier).toBe("sandbox");
      expect(f.entry_point).toBe("src/background.ts");
      expect(f.description.length).toBeGreaterThan(10);
    }
  });

  test("every function name handled in src/background.ts is declared, and background.ts serves the whole handlers map", () => {
    const bg = readFileSync(join(PKG, "src", "background.ts"), "utf8");
    expect(bg).toContain("Object.keys(handlers)");
    expect(bg).toContain("registry.functions.handle(");
    expect(bg).toContain("createRouteSender(");
  });

  test("email send is not declared: no email_send function, and the header names the blocker", () => {
    const names = (manifest.surfaces as { background_logic: { functions: readonly { name: string }[] } }).background_logic.functions.map((f) => f.name);
    expect(names).not.toContain("email_send");
    expect(Object.keys(handlers)).not.toContain("email_send");
    expect(manifestText).toContain("MAILCHIMP_SEND_DISABLED");
    expect(manifestText).toContain("body-key credential shape");
    expect(MailchimpErrorCode.SEND_DISABLED).toBe("MAILCHIMP_SEND_DISABLED");
  });

  test("the OAuth role is not declared and the header says why, with the per-account host", () => {
    expect(manifest.requires!.some((r) => r.role === "mailchimp-api")).toBe(false);
    expect(manifestText).toContain("OAUTH ROLE NOT DECLARED");
    expect(manifestText).toContain('role: "mailchimp-api"');
    expect(manifestText).toContain("<dc>.api.mailchimp.com");
  });

  test("the surfaces carry no dangling openapi reference", () => {
    const api = (manifest.surfaces as { runtime_api?: { spec?: string } }).runtime_api;
    expect(api?.spec).toBeUndefined();
  });

  test("listing: leads with audiences, names the sync and the API-key connection, no status words, no unbuilt claims", () => {
    const l = manifest.listing;
    const text = `${l.tagline}\n${l.summary}\n${l.description}\n${manifest.description}`;
    expect(l.description.split("\n")[0]!.toLowerCase()).toContain("audience");
    expect(text).not.toMatch(/\b(bridge|anchor)\b/i);
    expect(text).not.toMatch(/\b(compliant|compliance|gdpr|certified|guarantee)/i);
    expect(text).not.toMatch(/not yet|planned|currently|coming soon|beta|for now/i);
    expect(l.description).not.toMatch(/Availability|cannot be installed|every call refuses|stores nothing/i);
    for (const w of ["subscribers", "campaigns", "segments", "project's tables", "API key"]) expect(text).toContain(w);
    expect(text).not.toMatch(/transactional|send an email|email send|OAuth|audit|erasure|erase/i);
  });
});

describe("migrations", () => {
  const dir = join(PKG, "migrations");
  const files = readdirSync(dir).sort();
  const up = files.filter((f) => f.endsWith(".up.sql"));
  const down = files.filter((f) => f.endsWith(".down.sql"));
  const upSql = up.map((f) => readFileSync(join(dir, f), "utf8")).join("\n");
  const downSql = down.map((f) => readFileSync(join(dir, f), "utf8")).join("\n");

  test("each up has a down with the same stamp and name; the manifest points at the directory", () => {
    expect(up.length).toBeGreaterThan(0);
    expect(down.map((f) => f.replace(".down.sql", ""))).toEqual(up.map((f) => f.replace(".up.sql", "")));
    for (const f of up) expect(f).toMatch(/^\d{14}_[a-z_]+\.up\.sql$/);
    expect(existsSync(join(PKG, manifest.schema!.migrations))).toBe(true);
  });

  test("the tables created equal manifest.schema.tables, and each is dropped by the down", () => {
    const created = [...upSql.matchAll(/CREATE TABLE (?:IF NOT EXISTS )?([a-z_]+)/gi)].map((m) => m[1]!);
    expect(created.sort()).toEqual([...manifest.schema!.tables].sort());
    for (const t of manifest.schema!.tables) expect(downSql).toMatch(new RegExp(`DROP TABLE IF EXISTS ${t};`));
  });

  test("primary keys and columns match what the sync writes", () => {
    expect(upSql).toMatch(/CREATE TABLE subscribers \([\s\S]*PRIMARY KEY \(audience_id, email_hash\)/);
    expect(upSql).toMatch(/CREATE TABLE campaigns \(\s*campaign_id\s+TEXT PRIMARY KEY/);
    expect(upSql).toMatch(/CREATE TABLE segments \(\s*segment_id\s+TEXT PRIMARY KEY/);
    for (const c of ["email", "status", "tags", "merge_fields", "audience_id", "updated_at", "subject", "send_time", "opens", "clicks", "bounces", "recipients", "roas", "name", "member_count"]) {
      expect(upSql).toMatch(new RegExp(`\\n\\s+${c}\\s`));
    }
  });

  test("no trigger, function, procedure, grant, role, extension or policy; no foreign-schema reference", () => {
    for (const bad of [/\bTRIGGER\b/i, /\bFUNCTION\b/i, /\bPROCEDURE\b/i, /\bGRANT\b/i, /\bREVOKE\b/i, /\bROLE\b/i, /\bEXTENSION\b/i, /\bPOLICY\b/i, /\bSECURITY\b/i, /\b_sys\b/i]) {
      expect(`${upSql}\n${downSql}`.replace(/--.*$/gm, "")).not.toMatch(bad);
    }
    // Only DDL on the three own tables (and their indexes).
    for (const stmt of upSql.split(";").map((s) => s.replace(/--.*$/gm, "").trim()).filter(Boolean)) {
      expect(stmt).toMatch(/^(CREATE TABLE|CREATE INDEX)/);
    }
  });
});

describe("install (takes no credential)", () => {
  test("refuses with MAILCHIMP_CREDENTIAL_BROKER_UNAVAILABLE whatever it is given, and names the api-key role", async () => {
    const cases: unknown[][] = [[], [{ accessToken: "t" }], [{ config: { apiKey: "k-us6" } }, {}]];
    for (const a of cases) {
      let err: unknown;
      try {
        await install(...a);
      } catch (e) {
        err = e;
      }
      expect((err as { code?: string }).code).toBe(MailchimpErrorCode.CREDENTIAL_BROKER_UNAVAILABLE);
      expect((err as Error).message).toBe(RETIRED_MESSAGE);
      expect((err as Error).message).toContain("mailchimp-api-key");
      expect((err as Error).message).not.toContain("k-us6");
    }
  });

  test("uninstall is a no-op; main re-exports the operations, the syncs, the route sender and the settings", () => {
    expect(uninstall()).toBeUndefined();
    for (const k of ["listAudiences", "listMembers", "listSegments", "subscribe", "unsubscribe", "updateTags", "listCampaigns", "getCampaignReport", "refusingSender", "MAILCHIMP_API_ROLE", "createRouteSender", "syncSubscribers", "syncCampaigns", "syncSegments", "MAILCHIMP_SETTINGS", "handlers"]) {
      expect((main as Record<string, unknown>)[k]).toBeDefined();
    }
  });
});

describe("no vendor-credential custody in src", () => {
  const srcDir = join(PKG, "src");
  const files = readdirSync(srcDir).filter((f) => f.endsWith(".ts"));

  test("src has files to check", () => {
    expect(files).toEqual(expect.arrayContaining(["outbound.ts", "main.ts", "error.ts", "md5.ts", "route-sender.ts", "background.ts", "handlers.ts", "sync.ts", "settings.ts"]));
  });

  test("no src file mentions kibo, client_secret, refresh_token, an authorization header or process.env (the route sender sends the plugin token to the platform's own route)", () => {
    const offenders: string[] = [];
    for (const f of files) {
      const text = readFileSync(join(srcDir, f), "utf8");
      const needles = f === "route-sender.ts" ? [/kibo/i, /client_secret/i, /refresh_token/i, /process\.env/] : [/kibo/i, /client_secret/i, /refresh_token/i, /authorization/i, /process\.env/];
      for (const needle of needles) if (needle.test(text)) offenders.push(`${f}: ${needle}`);
    }
    expect(offenders).toEqual([]);
  });

  test("only background.ts imports the extension client; only the route sender touches the network", () => {
    for (const f of files) {
      const text = readFileSync(join(srcDir, f), "utf8");
      if (f !== "background.ts") expect(text).not.toContain("@k9o/extension-runtime");
      if (f !== "route-sender.ts") expect(/\bfetch\s*\(/.test(text)).toBe(false);
    }
  });

  test("no source file names a Mailchimp host or any URL: the operator binds the origin", () => {
    for (const f of files) {
      const text = readFileSync(join(srcDir, f), "utf8");
      expect(code(text)).not.toMatch(/https?:\/\/(?!\$\{)[a-z]/);
      expect(code(text)).not.toMatch(/api\.mailchimp\.com|mandrillapp/i);
    }
  });

  test("no source file holds a Mandrill key or a key field", () => {
    for (const f of files) {
      const text = readFileSync(join(srcDir, f), "utf8");
      expect(code(text)).not.toMatch(/mandrill/i);
      expect(code(text)).not.toMatch(/api_?key|apikey|access_?token/i);
    }
  });
});

describe("signer string limits", () => {
  test("listing.tagline is 1 to 64 characters", () => {
    const tagline = (manifest as unknown as { listing: { tagline: string } }).listing.tagline;
    expect(tagline.length).toBeGreaterThanOrEqual(1);
    expect(tagline.length).toBeLessThanOrEqual(64);
  });

  test("every requires entry has a purpose of 1 to 200 characters", () => {
    const requires = ((manifest as unknown as { requires?: { purpose?: string }[] }).requires ?? []);
    expect(requires.length).toBeGreaterThan(0);
    for (const r of requires) {
      expect(typeof r.purpose).toBe("string");
      expect((r.purpose as string).length).toBeGreaterThanOrEqual(1);
      expect((r.purpose as string).length).toBeLessThanOrEqual(200);
    }
  });
});


describe("personal_data and the tables grants", () => {
  const pd = (manifest as unknown as { personal_data?: Array<Record<string, unknown>> }).personal_data ?? [];

  test("subscribers is a contact table keyed by email, with the four column classes", () => {
    expect(pd.find((e) => e.table === "subscribers")).toEqual({
      table: "subscribers",
      subject_kind: "contact",
      subject_column: "email",
      columns: [
        { name: "email", class: "contact" },
        { name: "merge_fields", class: "identifier" },
        { name: "tags", class: "content" },
        { name: "email_hash", class: "identifier" },
      ],
    });
  });

  test("campaigns and segments declare no personal data", () => {
    expect(pd.find((e) => e.table === "campaigns")).toEqual({ table: "campaigns", no_personal_data: true });
    expect(pd.find((e) => e.table === "segments")).toEqual({ table: "segments", no_personal_data: true });
  });

  test("every table the manifest declares has a personal_data entry, and no other entry exists", () => {
    expect(pd.map((e) => e.table).sort()).toEqual([...manifest.schema!.tables].sort());
  });

  test("tables create is not granted (it does nothing); read, write and schema stay", () => {
    const tables = manifest.permissions.filter((p) => p.domain === "tables").map((p) => p.action).sort();
    expect(tables).toEqual(["read", "schema", "write"]);
  });

  test("version is 0.1.2", () => {
    expect(manifest.version).toBe("0.1.2");
  });
});
