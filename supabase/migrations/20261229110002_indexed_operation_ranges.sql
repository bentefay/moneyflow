SET local check_function_bodies = off;

-- Ciphertext does not reveal operation ranges. Require an empty log and hold
-- writers until all append paths have switched to transactional indexing.
DO $$
BEGIN
    LOCK TABLE public.vault_ops IN SHARE ROW EXCLUSIVE MODE;
    IF EXISTS (SELECT FROM public.vault_ops) THEN
        RAISE EXCEPTION 'operation range indexing requires an empty vault_ops table';
    END IF;
END;
$$;

DROP FUNCTION "public"."create_vault_with_genesis"(text, text, text, uuid, text, text);

DROP FUNCTION "public"."read_sync_ops"(text, uuid, integer, integer, uuid, uuid[]);

CREATE TABLE "public"."vault_op_peers" (
  "vault_id" uuid NOT NULL,
  "peer_id"  text NOT NULL,
  CONSTRAINT "vault_op_peers_peer_id_check"
    CHECK (((peer_id ~ '^(0|[1-9][0-9]{0,19})$'::text) AND ((length(peer_id) < 20) OR ((peer_id COLLATE "C") <= '18446744073709551615'::text)))),
  CONSTRAINT "vault_op_peers_pkey" PRIMARY KEY (vault_id, peer_id)
);

ALTER TABLE "public"."vault_op_peers"
  ENABLE ROW LEVEL SECURITY;

ALTER TABLE "public"."vault_op_peers"
  FORCE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE "public"."vault_op_peers" FROM "anon", "authenticated", "service_role";

CREATE TABLE "public"."vault_op_ranges" (
  "vault_id"      uuid    NOT NULL,
  "op_id"         uuid    NOT NULL,
  "peer_id"       text    NOT NULL,
  "start_counter" integer NOT NULL,
  "end_counter"   integer NOT NULL,
  CONSTRAINT "vault_op_ranges_check" CHECK ((end_counter > start_counter)),
  CONSTRAINT "vault_op_ranges_pkey" PRIMARY KEY (op_id, peer_id),
  CONSTRAINT "vault_op_ranges_start_counter_check" CHECK ((start_counter >= 0))
);

ALTER TABLE "public"."vault_op_ranges"
  ENABLE ROW LEVEL SECURITY;

ALTER TABLE "public"."vault_op_ranges"
  FORCE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE "public"."vault_op_ranges" FROM "anon", "authenticated", "service_role";

CREATE OR REPLACE FUNCTION public.append_vault_ops (
  p_vault_id           uuid,
  p_author_pubkey_hash text,
  p_ops                jsonb,
  p_key_version        integer DEFAULT 1,
  p_delegation_id      uuid    DEFAULT NULL::uuid
)
  RETURNS SETOF uuid
  LANGUAGE plpgsql
  SECURITY DEFINER
  SET search_path TO ''
  AS $function$
BEGIN
    IF NOT public.lock_vault_write(p_vault_id, p_author_pubkey_hash, p_key_version, p_delegation_id) THEN
        RAISE EXCEPTION 'vault access denied' USING ERRCODE = '42501';
    END IF;

    IF jsonb_typeof(p_ops) IS DISTINCT FROM 'array' THEN
        RAISE EXCEPTION 'invalid operation batch' USING ERRCODE = '22023';
    END IF;

    RETURN QUERY SELECT public.store_vault_ops(p_vault_id, p_author_pubkey_hash, p_ops);
END;
$function$;

CREATE OR REPLACE FUNCTION public.create_vault_with_genesis (
  p_owner_pubkey_hash   text,
  p_encrypted_vault_key text,
  p_enc_public_key      text,
  p_operation_id        uuid,
  p_encrypted_data      text,
  p_version_vector      text,
  p_ranges              jsonb
)
  RETURNS uuid
  LANGUAGE plpgsql
  SECURITY DEFINER
  SET search_path TO ''
  AS $function$
DECLARE
    created_vault_id uuid;
BEGIN
    IF p_operation_id IS NULL OR COALESCE(length(p_encrypted_data), 0) = 0
        OR COALESCE(length(p_version_vector), 0) = 0 THEN
        RAISE EXCEPTION 'missing initial operation' USING ERRCODE = '22023';
    END IF;

    created_vault_id := public.create_vault_for_owner(
        p_owner_pubkey_hash, p_encrypted_vault_key, p_enc_public_key
    );
    -- A duplicate ID must abort the whole transaction, even when the ciphertext matches.
    PERFORM public.store_vault_ops(created_vault_id, p_owner_pubkey_hash, jsonb_build_array(
        jsonb_build_object('id', p_operation_id, 'encrypted_data', p_encrypted_data,
            'version_vector', p_version_vector, 'ranges', p_ranges)));
    IF NOT FOUND THEN
        RAISE EXCEPTION 'operation identity conflict' USING ERRCODE = '23505';
    END IF;
    UPDATE public.vaults SET genesis_op_id = p_operation_id WHERE id = created_vault_id;
    RETURN created_vault_id;
END;
$function$;

REVOKE ALL ON FUNCTION "public"."create_vault_with_genesis"(text, text, text, uuid, text, text, jsonb) FROM PUBLIC, "anon", "authenticated";

CREATE OR REPLACE FUNCTION public.read_missing_ops (
  p_pubkey_hash      text,
  p_vault_id         uuid,
  p_clock            jsonb,
  p_limit            integer,
  p_delegation_id    uuid                     DEFAULT NULL::uuid,
  p_after_created_at timestamp with time zone DEFAULT NULL::timestamp WITH time zone,
  p_after_id         uuid                     DEFAULT NULL::uuid
)
  RETURNS TABLE (
    id                 uuid,
    version_vector     text,
    author_pubkey_hash text,
    created_at         timestamp with time zone,
    encrypted_data     text,
    total_count        bigint,
    has_genesis        boolean,
    has_more           boolean
  )
  LANGUAGE plpgsql
  STABLE
  SECURITY DEFINER
  SET search_path TO ''
  AS $function$
DECLARE
    genesis_id uuid;
    genesis_present boolean;
    replay_count bigint;
BEGIN
    SELECT m.genesis_op_id INTO genesis_id
    FROM public.read_vault_memberships(p_pubkey_hash, p_vault_id, p_delegation_id) m
    WHERE m.vault_id = p_vault_id;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'vault access denied' USING ERRCODE = '42501';
    END IF;
    IF (p_after_created_at IS NULL) <> (p_after_id IS NULL) OR p_limit IS NULL OR p_limit NOT BETWEEN 1 AND 1000 THEN
        RAISE EXCEPTION 'invalid operation page' USING ERRCODE = '22023';
    END IF;
    IF jsonb_typeof(p_clock) IS DISTINCT FROM 'object' OR EXISTS (
        SELECT FROM jsonb_each(p_clock) c
        WHERE c.key !~ '^(0|[1-9][0-9]{0,19})$'
           OR (length(c.key) = 20 AND c.key COLLATE "C" > '18446744073709551615')
           OR jsonb_typeof(c.value) <> 'number' OR c.value::text !~ '^[0-9]+$'
           OR c.value::numeric > 2147483647
    ) THEN
        RAISE EXCEPTION 'invalid operation clock' USING ERRCODE = '22023';
    END IF;

    genesis_present := EXISTS (SELECT FROM public.vault_ops o
        WHERE o.id = genesis_id AND o.vault_id = p_vault_id);
    -- Continuations walk the vault's chronological index once across pages.
    -- Probe by operation ID so a large backlog is never recounted or re-sorted.
    IF p_after_id IS NOT NULL THEN
        RETURN QUERY
        WITH candidates AS MATERIALIZED (
            SELECT o.id, o.created_at
            FROM public.vault_ops o
            WHERE o.vault_id = p_vault_id AND (o.created_at, o.id) > (p_after_created_at, p_after_id)
              AND (p_clock = '{}'::jsonb OR EXISTS (
                  SELECT FROM public.vault_op_ranges r
                  WHERE r.op_id = o.id AND r.vault_id = p_vault_id
                    AND r.end_counter > coalesce((p_clock->>r.peer_id)::integer, 0)
                  OFFSET 0
              ))
            ORDER BY o.created_at, o.id LIMIT (p_limit + 1)
        )
        SELECT c.id, payload.version_vector, payload.author_pubkey_hash, c.created_at,
               payload.encrypted_data, NULL::bigint, genesis_present,
               lead(c.id) OVER (ORDER BY c.created_at, c.id) IS NOT NULL
        FROM candidates c CROSS JOIN LATERAL (
            SELECT o.version_vector, o.author_pubkey_hash, o.encrypted_data FROM public.vault_ops o
            WHERE o.id = c.id AND o.vault_id = p_vault_id
            OFFSET 0
        ) payload
        ORDER BY c.created_at, c.id LIMIT p_limit;
        RETURN;
    END IF;
    IF p_clock = '{}'::jsonb THEN
        SELECT count(*) INTO replay_count FROM public.vault_ops o WHERE o.vault_id = p_vault_id;
        RETURN QUERY
        SELECT o.id, o.version_vector, o.author_pubkey_hash, o.created_at,
               o.encrypted_data, replay_count, genesis_present,
               row_number() OVER (ORDER BY o.created_at, o.id) < replay_count
        FROM public.vault_ops o WHERE o.vault_id = p_vault_id
        ORDER BY o.created_at, o.id LIMIT p_limit;
        RETURN;
    END IF;

    -- Keep the range scan parameterized per peer. An unknown peer starts at zero.
    -- Deduplicate before ordering and counting, then fetch only this page of ciphertext.
    RETURN QUERY
    WITH missing AS (
        SELECT DISTINCT hit.op_id
        FROM public.vault_op_peers p
        CROSS JOIN LATERAL (
            SELECT r.op_id FROM public.vault_op_ranges r
            WHERE r.vault_id = p_vault_id AND r.peer_id = p.peer_id
              AND r.end_counter > coalesce((p_clock->>p.peer_id)::integer, 0)
            OFFSET 0
        ) hit WHERE p.vault_id = p_vault_id
    ), page AS MATERIALIZED (
        SELECT m.op_id, meta.created_at, count(*) OVER () AS matches
        FROM missing m CROSS JOIN LATERAL (
            SELECT o.created_at FROM public.vault_ops o
            WHERE o.id = m.op_id AND o.vault_id = p_vault_id
            OFFSET 0
        ) meta
        ORDER BY meta.created_at, m.op_id LIMIT p_limit
    )
    SELECT p.op_id, payload.version_vector, payload.author_pubkey_hash, p.created_at,
           payload.encrypted_data, p.matches, genesis_present,
           row_number() OVER (ORDER BY p.created_at, p.op_id) < p.matches
    FROM page p CROSS JOIN LATERAL (
        SELECT o.version_vector, o.author_pubkey_hash, o.encrypted_data FROM public.vault_ops o
        WHERE o.id = p.op_id AND o.vault_id = p_vault_id
        OFFSET 0
    ) payload
    ORDER BY p.created_at, p.op_id;
END;
$function$;

REVOKE ALL ON FUNCTION "public"."read_missing_ops"(text, uuid, jsonb, integer, uuid, timestamp WITH time zone, uuid) FROM PUBLIC, "anon", "authenticated";

CREATE OR REPLACE FUNCTION public.read_sync_totals (
  p_pubkey_hash   text,
  p_vault_id      uuid,
  p_delegation_id uuid DEFAULT NULL::uuid
)
  RETURNS TABLE (
    op_count   bigint,
    byte_count bigint
  )
  LANGUAGE plpgsql
  STABLE
  SECURITY DEFINER
  SET search_path TO ''
  AS $function$
BEGIN
    IF NOT EXISTS (
        SELECT FROM public.read_vault_memberships(p_pubkey_hash, p_vault_id, p_delegation_id) m
        WHERE m.vault_id = p_vault_id
    ) THEN
        RAISE EXCEPTION 'vault access denied' USING ERRCODE = '42501';
    END IF;
    RETURN QUERY
    SELECT count(*), coalesce(sum(octet_length(o.encrypted_data)), 0)
    FROM public.vault_ops o WHERE o.vault_id = p_vault_id;
END;
$function$;

REVOKE ALL ON FUNCTION "public"."read_sync_totals"(text, uuid, uuid) FROM PUBLIC, "anon", "authenticated";

CREATE OR REPLACE FUNCTION public.store_vault_ops (
  p_vault_id uuid,
  p_author   text,
  p_ops      jsonb
)
  RETURNS SETOF uuid
  LANGUAGE plpgsql
  SET search_path TO ''
  AS $function$
DECLARE
    inserted_ids uuid[];
BEGIN
    IF EXISTS (
        SELECT FROM jsonb_array_elements(p_ops) op
        WHERE jsonb_typeof(op->'ranges') IS DISTINCT FROM 'array' OR op->'ranges' = '[]'::jsonb
    ) THEN
        RAISE EXCEPTION 'missing operation ranges' USING ERRCODE = '22023';
    END IF;
    IF EXISTS (
        SELECT FROM jsonb_array_elements(p_ops) op, jsonb_array_elements(op->'ranges') r
        WHERE jsonb_typeof(r->'peerId') IS DISTINCT FROM 'string'
           OR jsonb_typeof(r->'start') IS DISTINCT FROM 'number'
           OR jsonb_typeof(r->'end') IS DISTINCT FROM 'number'
           OR r->>'start' !~ '^[0-9]+$' OR r->>'end' !~ '^[0-9]+$'
           OR (r->>'end')::numeric > 2147483647
           OR (r->>'start')::numeric >= (r->>'end')::numeric
           OR r - 'peerId' - 'start' - 'end' <> '{}'::jsonb
    ) THEN
        RAISE EXCEPTION 'invalid operation range' USING ERRCODE = '22023';
    END IF;

    WITH inserted AS (
        INSERT INTO public.vault_ops (id, vault_id, encrypted_data, version_vector, author_pubkey_hash)
            SELECT i.id, p_vault_id, i.encrypted_data, i.version_vector, p_author
            FROM jsonb_to_recordset(p_ops) AS i(id uuid, encrypted_data text, version_vector text)
            ORDER BY i.id ON CONFLICT (id) DO NOTHING RETURNING id
    )
    SELECT coalesce(array_agg(id), '{}'::uuid[]) INTO inserted_ids FROM inserted;

    INSERT INTO public.vault_op_peers (vault_id, peer_id)
        SELECT DISTINCT p_vault_id, r->>'peerId'
        FROM jsonb_to_recordset(p_ops) AS i(id uuid, ranges jsonb)
        JOIN unnest(inserted_ids) AS added(id) USING (id)
        CROSS JOIN LATERAL jsonb_array_elements(i.ranges) r
        ORDER BY 2 ON CONFLICT DO NOTHING;
    INSERT INTO public.vault_op_ranges (vault_id, op_id, peer_id, start_counter, end_counter)
        SELECT p_vault_id, i.id, r->>'peerId', (r->>'start')::integer, (r->>'end')::integer
        FROM jsonb_to_recordset(p_ops) AS i(id uuid, ranges jsonb)
        JOIN unnest(inserted_ids) AS added(id) USING (id)
        CROSS JOIN LATERAL jsonb_array_elements(i.ranges) r;

    IF cardinality(inserted_ids) < jsonb_array_length(p_ops) AND EXISTS (
        SELECT FROM jsonb_to_recordset(p_ops) AS i(id uuid, encrypted_data text, version_vector text, ranges jsonb)
        WHERE NOT EXISTS (
            SELECT FROM public.vault_ops o
            WHERE o.id = i.id AND o.vault_id = p_vault_id AND o.author_pubkey_hash = p_author
                AND o.encrypted_data = i.encrypted_data AND o.version_vector = i.version_vector
                AND (SELECT jsonb_agg(jsonb_build_object('peerId', r.peer_id, 'start', r.start_counter,
                        'end', r.end_counter) ORDER BY r.peer_id)
                     FROM public.vault_op_ranges r WHERE r.op_id = i.id)
                    = (SELECT jsonb_agg(item ORDER BY item->>'peerId') FROM jsonb_array_elements(i.ranges) item)
        )
    ) THEN
        RAISE EXCEPTION 'operation identity conflict' USING ERRCODE = '23505';
    END IF;
    RETURN QUERY SELECT unnest(inserted_ids);
END;
$function$;

REVOKE ALL ON FUNCTION "public"."store_vault_ops"(uuid, text, jsonb) FROM PUBLIC, "anon", "authenticated", "service_role";

ALTER TABLE "public"."vault_op_peers"
  ADD CONSTRAINT "vault_op_peers_vault_id_fkey" FOREIGN KEY (vault_id) REFERENCES public.vaults(id) ON DELETE RESTRICT;

ALTER TABLE "public"."vault_op_ranges"
  ADD CONSTRAINT "vault_op_ranges_op_id_fkey" FOREIGN KEY (op_id) REFERENCES public.vault_ops(id) ON DELETE RESTRICT;

ALTER TABLE "public"."vault_op_ranges"
  ADD CONSTRAINT "vault_op_ranges_vault_id_peer_id_fkey" FOREIGN KEY (vault_id, peer_id) REFERENCES public.vault_op_peers(vault_id, peer_id) ON DELETE RESTRICT;

CREATE INDEX vault_op_ranges_missing_idx ON public.vault_op_ranges USING btree (vault_id, peer_id, end_counter, op_id);

CREATE TRIGGER vault_op_ranges_append_only
  BEFORE DELETE OR UPDATE OR TRUNCATE ON public.vault_op_ranges
  FOR EACH STATEMENT
  EXECUTE FUNCTION public.reject_vault_op_mutation();

REVOKE ALL ON FUNCTION "public"."create_vault_with_genesis"(text, text, text, uuid, text, text, jsonb) FROM "postgres";

GRANT EXECUTE ON FUNCTION "public"."create_vault_with_genesis"(text, text, text, uuid, text, text, jsonb) TO "postgres";

GRANT EXECUTE ON FUNCTION "public"."create_vault_with_genesis"(text, text, text, uuid, text, text, jsonb) TO "service_role";

REVOKE ALL ON FUNCTION "public"."read_missing_ops"(text, uuid, jsonb, integer, uuid, timestamp WITH time zone, uuid) FROM "postgres";

GRANT EXECUTE ON FUNCTION "public"."read_missing_ops"(text, uuid, jsonb, integer, uuid, timestamp WITH time zone, uuid) TO "postgres";

GRANT EXECUTE ON FUNCTION "public"."read_missing_ops"(text, uuid, jsonb, integer, uuid, timestamp WITH time zone, uuid) TO "service_role";

REVOKE ALL ON FUNCTION "public"."read_sync_totals"(text, uuid, uuid) FROM "postgres";

GRANT EXECUTE ON FUNCTION "public"."read_sync_totals"(text, uuid, uuid) TO "postgres";

GRANT EXECUTE ON FUNCTION "public"."read_sync_totals"(text, uuid, uuid) TO "service_role";

REVOKE ALL ON FUNCTION "public"."store_vault_ops"(uuid, text, jsonb) FROM "postgres";

GRANT EXECUTE ON FUNCTION "public"."store_vault_ops"(uuid, text, jsonb) TO "postgres";
