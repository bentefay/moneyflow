import { z } from "zod";

import { production, readManagementJson } from "../../infra/production";
import type { ExitCode } from "./exec";
import { resolveDatabaseCredentials } from "./infra";
import type { InfrastructureRequest } from "./infraRequest";

// Fingerprint catalog definitions rather than printing function bodies or column defaults.
// These are schema-comparison fingerprints, not authentication or integrity protections.
export const migrationCatalogQuery = `
SELECT category, identity, md5(definition) AS fingerprint FROM (
 SELECT 'table' AS category, c.relname::text AS identity,
   jsonb_build_array(c.relkind,c.relrowsecurity,c.relforcerowsecurity,c.reloptions,
     pg_catalog.pg_get_userbyid(c.relowner),c.relacl)::text AS definition
 FROM pg_catalog.pg_class c JOIN pg_catalog.pg_namespace n ON n.oid=c.relnamespace
 WHERE n.nspname='public' AND c.relkind IN ('r','p','v','m','S')
 UNION ALL
 SELECT 'column', table_name||'.'||column_name,
   jsonb_build_array(data_type,udt_schema,udt_name,is_nullable,
     -- PostgreSQL omits the schema for visible functions. Only qualify the exact
     -- extension function when the bare name resolves to that same function.
     CASE WHEN column_default = 'uuid_generate_v4()'
            AND pg_catalog.to_regprocedure('uuid_generate_v4()') =
                pg_catalog.to_regprocedure('extensions.uuid_generate_v4()')
          THEN 'extensions.uuid_generate_v4()' ELSE column_default END,
     ordinal_position,character_maximum_length)::text
 FROM information_schema.columns WHERE table_schema='public'
 UNION ALL
 SELECT 'policy', schemaname||'.'||tablename||'.'||policyname,
   jsonb_build_array(permissive,roles,cmd,qual,with_check)::text
 FROM pg_catalog.pg_policies WHERE schemaname='public' OR
   (schemaname='realtime' AND tablename='messages' AND policyname IN
    ('MoneyFlow private Realtime receives','MoneyFlow private Realtime sends'))
 UNION ALL
 SELECT 'index', tablename||'.'||indexname,indexdef FROM pg_catalog.pg_indexes
 WHERE schemaname='public'
 UNION ALL
 SELECT 'constraint',c.relname||'.'||con.conname,pg_catalog.pg_get_constraintdef(con.oid)
 FROM pg_catalog.pg_constraint con JOIN pg_catalog.pg_class c ON c.oid=con.conrelid
 JOIN pg_catalog.pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='public'
 UNION ALL
 SELECT 'function',p.proname||'('||pg_catalog.pg_get_function_identity_arguments(p.oid)||')',
   jsonb_build_array(pg_catalog.pg_get_functiondef(p.oid),p.prosecdef,p.provolatile,
     p.proconfig,p.proacl,pg_catalog.pg_get_userbyid(p.proowner))::text
 FROM pg_catalog.pg_proc p JOIN pg_catalog.pg_namespace n ON n.oid=p.pronamespace
 WHERE n.nspname='public' AND p.prokind='f'
 UNION ALL
 SELECT 'trigger',c.relname||'.'||t.tgname,pg_catalog.pg_get_triggerdef(t.oid)
 FROM pg_catalog.pg_trigger t JOIN pg_catalog.pg_class c ON c.oid=t.tgrelid
 JOIN pg_catalog.pg_namespace n ON n.oid=c.relnamespace
 WHERE n.nspname='public' AND NOT t.tgisinternal
 UNION ALL
 SELECT 'view',c.relname,pg_catalog.pg_get_viewdef(c.oid)
 FROM pg_catalog.pg_class c JOIN pg_catalog.pg_namespace n ON n.oid=c.relnamespace
 WHERE n.nspname='public' AND c.relkind='v'
 UNION ALL
 SELECT 'publication',pubname||'.'||schemaname||'.'||tablename,
   jsonb_build_array(attnames,rowfilter)::text FROM pg_catalog.pg_publication_tables
 WHERE pubname='supabase_realtime'
 UNION ALL
 SELECT 'default-acl',r.rolname||'.'||coalesce(n.nspname,'*')||'.'||a.defaclobjtype::text,
   a.defaclacl::text FROM pg_catalog.pg_default_acl a
 JOIN pg_catalog.pg_roles r ON r.oid=a.defaclrole
 LEFT JOIN pg_catalog.pg_namespace n ON n.oid=a.defaclnamespace
 WHERE n.nspname='public' OR a.defaclnamespace=0
 UNION ALL
 SELECT 'extension',e.extname,jsonb_build_array(n.nspname,e.extversion)::text
 FROM pg_catalog.pg_extension e JOIN pg_catalog.pg_namespace n ON n.oid=e.extnamespace
 UNION ALL
 SELECT 'realtime-acl','realtime.messages',c.relacl::text
 FROM pg_catalog.pg_class c JOIN pg_catalog.pg_namespace n ON n.oid=c.relnamespace
 WHERE n.nspname='realtime' AND c.relname='messages'
) inventory ORDER BY category,identity;
`;

export const migrationCatalogSchema = z.array(
    z.object({
        category: z.enum([
            "table",
            "column",
            "policy",
            "index",
            "constraint",
            "function",
            "trigger",
            "view",
            "publication",
            "default-acl",
            "extension",
            "realtime-acl"
        ]),
        identity: z.string(),
        fingerprint: z
            .string()
            .regex(/^[a-f0-9]{32}$/)
            .nullable()
    })
);
export const historySchema = z.array(
    z.object({ version: z.string(), name: z.string().nullable().optional() })
);
const countSchema = z.number().int().nonnegative().safe();
export const legacyCountsSchema = z
    .array(
        z.object({
            identities: countSchema,
            nonempty_legacy_user_blobs: countSchema,
            legacy_user_blob_bytes: countSchema,
            vaults: countSchema,
            memberships: countSchema,
            invites: countSchema,
            ops: countSchema,
            legacy_updates: countSchema,
            snapshots: countSchema,
            deterministic_fallback_collisions: countSchema
        })
    )
    .length(1);

export const legacyCountsQuery = `SELECT
 (SELECT count(*) FROM public.user_data) AS identities,
 (SELECT count(*) FROM public.user_data WHERE encrypted_data <> '') AS nonempty_legacy_user_blobs,
 (SELECT coalesce(sum(octet_length(encrypted_data)),0) FROM public.user_data) AS legacy_user_blob_bytes,
 (SELECT count(*) FROM public.vaults) AS vaults,
 (SELECT count(*) FROM public.vault_memberships) AS memberships,
 (SELECT count(*) FROM public.vault_invites) AS invites,
 (SELECT count(*) FROM public.vault_ops) AS ops,
 (SELECT count(*) FROM public.vault_updates) AS legacy_updates,
 (SELECT count(*) FROM public.vault_snapshots) AS snapshots,
 (SELECT count(*) FROM public.vault_updates u WHERE EXISTS (
   SELECT 1 FROM public.vault_ops o WHERE o.id=extensions.uuid_generate_v5(
     extensions.uuid_ns_url(), 'moneyflow:legacy-vault-update:'||u.id::text)
 ) AND EXISTS (
   SELECT 1 FROM public.vault_ops o WHERE o.id=extensions.uuid_generate_v5(
     extensions.uuid_ns_oid(), 'moneyflow:legacy-vault-update:'||u.id::text)
 )) AS deterministic_fallback_collisions;`;

/** Fixed queries only: callers cannot supply SQL through the command line. */
export const readMigrationQuery = async (token: string, query: string): Promise<unknown> => {
    const response = await fetch(
        `https://api.supabase.com/v1/projects/${production.supabaseProjectRef}/database/query/read-only`,
        {
            method: "POST",
            headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
            body: JSON.stringify({ query }),
            redirect: "error",
            signal: AbortSignal.timeout(30_000)
        }
    );
    if (!response.ok)
        throw new Error(`Migration read-only query failed with HTTP ${response.status}`);
    try {
        return await response.json();
    } catch {
        throw new Error("Migration read-only query returned invalid JSON; response withheld");
    }
};

export const canReadLegacyCounts = (catalog: z.infer<typeof migrationCatalogSchema>): boolean =>
    [
        "user_data",
        "vaults",
        "vault_memberships",
        "vault_invites",
        "vault_ops",
        "vault_updates",
        "vault_snapshots"
    ].every((identity) =>
        catalog.some((row) => row.category === "table" && row.identity === identity)
    ) &&
    catalog.some((row) => row.category === "column" && row.identity === "user_data.encrypted_data");

export const inspectMigrations = async (request: InfrastructureRequest): Promise<ExitCode> => {
    const secrets = await resolveDatabaseCredentials(request, async () => ({}));
    if (!secrets) return 1;
    const token = secrets.supabaseAccessToken;
    try {
        const history = historySchema.safeParse(
            await readManagementJson(
                `https://api.supabase.com/v1/projects/${production.supabaseProjectRef}/database/migrations`,
                token
            )
        );
        const catalog = migrationCatalogSchema.safeParse(
            await readMigrationQuery(token, migrationCatalogQuery)
        );
        if (!history.success || !catalog.success) {
            console.error("Migration inspection: unexpected metadata shape; response withheld.");
            return 1;
        }
        console.log(
            JSON.stringify({
                project: production.supabaseProjectRef,
                history: history.data,
                catalog: catalog.data
            })
        );
        const isLegacy = canReadLegacyCounts(catalog.data);
        const updateTable = catalog.data.some(
            (row) => row.category === "table" && row.identity === "vault_update_ranges"
        )
            ? "vault_updates"
            : "vault_ops";
        const modernCountsQuery = `SELECT
          (SELECT count(*) FROM public.user_data) AS identities,
          0 AS nonempty_legacy_user_blobs, 0 AS legacy_user_blob_bytes,
          (SELECT count(*) FROM public.vaults) AS vaults,
          (SELECT count(*) FROM public.vault_memberships) AS memberships,
          (SELECT count(*) FROM public.vault_invites) AS invites,
          (SELECT count(*) FROM public.${updateTable}) AS ops,
          (SELECT count(*) FROM public.vault_updates_legacy) AS legacy_updates,
          (SELECT count(*) FROM public.vault_snapshots) AS snapshots,
          0 AS deterministic_fallback_collisions;`;
        const counts = legacyCountsSchema.safeParse(
            await readMigrationQuery(token, isLegacy ? legacyCountsQuery : modernCountsQuery)
        );
        if (!counts.success) {
            console.error("Migration inspection: unexpected aggregate shape; response withheld.");
            return 1;
        }
        console.log(
            JSON.stringify({
                layout: isLegacy ? "legacy005" : "current-layout",
                counts: counts.data
            })
        );
        return 0;
    } catch {
        console.error("Migration inspection failed; API response and credential values withheld.");
        return 1;
    }
};

type Catalog = z.infer<typeof migrationCatalogSchema>;
export const catalogDifferences = (actual: Catalog, expected: Catalog): readonly string[] => {
    const key = (row: Catalog[number]) => `${row.category}:${row.identity}`;
    const actualMap = new Map(actual.map((row) => [key(row), row.fingerprint]));
    const expectedMap = new Map(expected.map((row) => [key(row), row.fingerprint]));
    return [...new Set([...actualMap.keys(), ...expectedMap.keys()])]
        .filter(
            (identity) =>
                !actualMap.has(identity) ||
                !expectedMap.has(identity) ||
                actualMap.get(identity) !== expectedMap.get(identity)
        )
        .sort();
};
