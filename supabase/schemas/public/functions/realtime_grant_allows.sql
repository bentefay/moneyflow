CREATE OR REPLACE FUNCTION public.realtime_grant_allows (
  p_vault_id uuid,
  p_purpose  text
)
  RETURNS boolean
  LANGUAGE sql
  STABLE
  SECURITY DEFINER
  SET search_path TO ''
  AS $function$
    SELECT EXISTS (
        SELECT 1
        FROM public.realtime_grants grant_row
        JOIN public.vault_memberships membership
          ON membership.vault_id = grant_row.vault_id
         AND membership.pubkey_hash = grant_row.pubkey_hash
         AND membership.role = grant_row.vault_role
        JOIN public.vaults vault ON vault.id = grant_row.vault_id
        CROSS JOIN LATERAL public.current_realtime_claims() claims
        WHERE grant_row.id::text = claims ->> 'jti'
          AND grant_row.vault_id = p_vault_id
          AND grant_row.purpose = p_purpose
          AND grant_row.revoked_at IS NULL
          AND grant_row.expires_at > clock_timestamp()
          AND vault.deleted_at IS NULL
          AND claims ->> 'role' = 'authenticated'
          AND claims ->> 'vault_id' = p_vault_id::text
          AND claims ->> 'realtime_table' = 'vault_updates'
          AND claims ->> 'realtime_purpose' = p_purpose
          AND claims ->> 'realtime_topic' = 'vault:' || p_vault_id::text || ':' || p_purpose
          AND claims ->> 'vault_role' = grant_row.vault_role
    );
$function$;

GRANT EXECUTE ON FUNCTION "public"."realtime_grant_allows"(uuid, text) TO "authenticated";

REVOKE ALL ON FUNCTION "public"."realtime_grant_allows"(uuid, text) FROM "postgres";

GRANT EXECUTE ON FUNCTION "public"."realtime_grant_allows"(uuid, text) TO "postgres";

REVOKE ALL ON FUNCTION "public"."realtime_grant_allows"(uuid, text) FROM PUBLIC, "service_role", "anon";
