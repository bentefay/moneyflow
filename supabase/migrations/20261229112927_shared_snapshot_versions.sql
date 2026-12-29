SET local check_function_bodies = off;

-- No encrypted snapshot backfill. Refuse the transition before removing history.
DO $$
BEGIN
    LOCK TABLE public.vault_snapshots, public.vault_snapshot_history IN ACCESS EXCLUSIVE MODE;
    IF EXISTS (SELECT FROM public.vault_snapshots) OR EXISTS (SELECT FROM public.vault_snapshot_history) THEN
        RAISE EXCEPTION 'snapshot version indexing requires empty snapshot tables';
    END IF;
END;
$$;

DROP TRIGGER "archive_vault_snapshot" ON "public"."vault_snapshots";

DROP INDEX "public"."idx_vault_snapshots_vault_updated";

ALTER TABLE "public"."vault_op_peers"
  DROP CONSTRAINT "vault_op_peers_vault_id_fkey";

ALTER TABLE "public"."vault_op_ranges"
  DROP CONSTRAINT "vault_op_ranges_vault_id_peer_id_fkey";

ALTER TABLE "public"."vault_snapshot_history"
  DROP CONSTRAINT "vault_snapshot_history_vault_id_fkey";

ALTER TABLE "public"."vault_snapshots"
  DROP CONSTRAINT "vault_snapshots_vault_id_unique";

DROP FUNCTION "public"."archive_vault_snapshot"();

DROP FUNCTION "public"."read_sync_snapshot"(text, uuid, uuid, integer, boolean);

DROP FUNCTION "public"."save_vault_snapshot"(uuid, text, text, text, integer, text, uuid, integer);

DROP TABLE "public"."vault_snapshot_history";

-- Preserve operation peers, their ACLs and all existing range references.
ALTER TABLE public.vault_op_peers RENAME TO vault_peers;
ALTER TABLE public.vault_peers RENAME CONSTRAINT vault_op_peers_pkey TO vault_peers_pkey;
ALTER TABLE public.vault_peers RENAME CONSTRAINT vault_op_peers_peer_id_check TO vault_peers_peer_id_check;

CREATE TABLE "public"."vault_snapshot_versions" (
  "vault_id"    uuid    NOT NULL,
  "snapshot_id" uuid    NOT NULL,
  "peer_id"     text    NOT NULL,
  "counter"     integer NOT NULL,
  CONSTRAINT "vault_snapshot_versions_counter_check" CHECK ((counter >= 0)),
  CONSTRAINT "vault_snapshot_versions_pkey" PRIMARY KEY (vault_id, snapshot_id, peer_id)
);

ALTER TABLE "public"."vault_snapshot_versions"
  ENABLE ROW LEVEL SECURITY;

ALTER TABLE "public"."vault_snapshot_versions"
  FORCE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE "public"."vault_snapshot_versions" FROM "anon", "authenticated", "service_role";

ALTER TABLE "public"."vault_snapshots"
  FORCE ROW LEVEL SECURITY;

ALTER TABLE "public"."vault_snapshots"
  ADD COLUMN "revision" bigint NOT NULL;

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
    IF NOT public.valid_loro_clock(p_clock) THEN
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
        FROM public.vault_peers p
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

CREATE OR REPLACE FUNCTION public.read_sync_snapshot (
  p_pubkey_hash   text,
  p_vault_id      uuid,
  p_delegation_id uuid    DEFAULT NULL::uuid,
  p_index         integer DEFAULT '-1'::integer,
  p_include_data  boolean DEFAULT false,
  p_max_clock     jsonb   DEFAULT NULL::jsonb
)
  RETURNS TABLE (
    id             uuid,
    version        integer,
    hlc_timestamp  text,
    encrypted_data text,
    created_at     timestamp with time zone,
    version_vector text,
    updated_at     timestamp with time zone
  )
  LANGUAGE plpgsql
  STABLE
  SECURITY DEFINER
  SET search_path TO ''
  AS $function$
BEGIN
    IF p_vault_id IS NULL OR NOT EXISTS (
        SELECT 1 FROM public.read_vault_memberships(p_pubkey_hash, p_vault_id, p_delegation_id) m
        WHERE m.vault_id = p_vault_id
    ) THEN
        RAISE EXCEPTION 'vault access denied' USING ERRCODE = '42501';
    END IF;

    IF p_index = -1 THEN
        RETURN QUERY
        SELECT s.id, s.version, s.hlc_timestamp, CASE WHEN p_include_data THEN s.encrypted_data END,
               s.created_at, s.version_vector, s.updated_at
        FROM public.vault_snapshots s
        WHERE s.vault_id = p_vault_id ORDER BY s.revision DESC LIMIT 1;
    ELSIF p_index BETWEEN 0 AND 3 THEN
        IF p_max_clock IS NOT NULL AND NOT public.valid_loro_clock(p_max_clock) THEN
            RAISE EXCEPTION 'invalid snapshot clock' USING ERRCODE = '22023';
        END IF;
        RETURN QUERY
        SELECT NULL::uuid, NULL::integer, NULL::text, CASE WHEN p_include_data THEN h.encrypted_data END,
               NULL::timestamptz, h.version_vector, NULL::timestamptz
        FROM (
            SELECT s.id, s.vault_id, s.revision, s.encrypted_data, s.version_vector
            FROM public.vault_snapshots s WHERE s.vault_id = p_vault_id
            ORDER BY s.revision DESC OFFSET 1
        ) h
        -- Client-supplied clocks can guide recovery, but cannot rule out a usable snapshot.
        ORDER BY (p_max_clock IS NOT NULL AND EXISTS (
            SELECT FROM public.vault_snapshot_versions v
            WHERE v.vault_id = h.vault_id AND v.snapshot_id = h.id
              AND v.counter > coalesce((p_max_clock->>v.peer_id)::integer, 0)
        )) ASC, h.revision DESC LIMIT 1 OFFSET p_index;
    ELSE
        RAISE EXCEPTION 'invalid recovery index' USING ERRCODE = '22023';
    END IF;
END;
$function$;

REVOKE ALL ON FUNCTION "public"."read_sync_snapshot"(text, uuid, uuid, integer, boolean, jsonb) FROM PUBLIC, "anon", "authenticated";

CREATE OR REPLACE FUNCTION public.save_vault_snapshot (
  p_vault_id       uuid,
  p_pubkey_hash    text,
  p_encrypted_data text,
  p_version_vector text,
  p_version        integer,
  p_hlc_timestamp  text,
  p_clock          jsonb,
  p_delegation_id  uuid    DEFAULT NULL::uuid,
  p_key_version    integer DEFAULT 1
)
  RETURNS uuid
  LANGUAGE plpgsql
  SECURITY DEFINER
  SET search_path TO ''
  AS $function$
DECLARE
    saved_id uuid;
    next_revision bigint;
BEGIN
    -- Serialize writers before taking shared authorization locks. A transaction
    -- timestamp or UUID does not establish the order of concurrent replacements.
    PERFORM FROM public.vaults WHERE id = p_vault_id AND deleted_at IS NULL FOR NO KEY UPDATE;
    IF NOT public.lock_vault_write(p_vault_id, p_pubkey_hash, p_key_version, p_delegation_id) THEN
        RETURN NULL;
    END IF;
    IF NOT public.valid_loro_clock(p_clock) OR NOT EXISTS (
        SELECT FROM jsonb_each_text(p_clock) WHERE value::integer > 0
    ) THEN
        RAISE EXCEPTION 'invalid snapshot clock' USING ERRCODE = '22023';
    END IF;
    SELECT coalesce(max(s.revision), 0) + 1 INTO next_revision
        FROM public.vault_snapshots s WHERE s.vault_id = p_vault_id;
    SELECT s.id INTO saved_id FROM public.vault_snapshots s
        WHERE s.vault_id = p_vault_id AND s.encrypted_data = p_encrypted_data;

    IF saved_id IS NOT NULL THEN
        -- A retry gets a new server timestamp. Keep the original metadata and
        -- reject any attempt to change the recovery filter for the same bytes.
        IF EXISTS (SELECT FROM public.vault_snapshots s WHERE s.id = saved_id
                AND s.version_vector IS DISTINCT FROM p_version_vector)
            OR (SELECT jsonb_object_agg(v.peer_id, v.counter) FROM public.vault_snapshot_versions v
                WHERE v.vault_id = p_vault_id AND v.snapshot_id = saved_id) IS DISTINCT FROM p_clock THEN
            RAISE EXCEPTION 'snapshot identity conflict' USING ERRCODE = '23505';
        END IF;
        UPDATE public.vault_snapshots SET revision = next_revision
            WHERE id = saved_id AND revision < next_revision - 1;
        RETURN saved_id;
    END IF;

    INSERT INTO public.vault_snapshots (vault_id, encrypted_data, version_vector, version, hlc_timestamp, revision)
    VALUES (p_vault_id, p_encrypted_data, p_version_vector, p_version, p_hlc_timestamp, next_revision)
    RETURNING id INTO saved_id;
    INSERT INTO public.vault_peers (vault_id, peer_id)
        SELECT p_vault_id, key FROM jsonb_each(p_clock) ORDER BY key ON CONFLICT DO NOTHING;
    INSERT INTO public.vault_snapshot_versions (vault_id, snapshot_id, peer_id, counter)
        SELECT p_vault_id, saved_id, key, value::integer FROM jsonb_each_text(p_clock);

    DELETE FROM public.vault_snapshots WHERE vault_id = p_vault_id
        AND id IN (SELECT s.id FROM public.vault_snapshots s
            WHERE s.vault_id = p_vault_id ORDER BY s.revision DESC OFFSET 5);
    RETURN saved_id;
END;
$function$;

REVOKE ALL ON FUNCTION "public"."save_vault_snapshot"(uuid, text, text, text, integer, text, jsonb, uuid, integer) FROM PUBLIC, "anon", "authenticated";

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

    INSERT INTO public.vault_peers (vault_id, peer_id)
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

CREATE OR REPLACE FUNCTION public.valid_loro_clock (
  p_clock jsonb
)
  RETURNS boolean
  LANGUAGE sql
  IMMUTABLE
  SET search_path TO ''
  AS $function$
    SELECT CASE WHEN jsonb_typeof(p_clock) = 'object' THEN NOT EXISTS (
        SELECT FROM jsonb_each(p_clock) c
        WHERE c.key !~ '^(0|[1-9][0-9]{0,19})$'
           OR (length(c.key) = 20 AND c.key COLLATE "C" > '18446744073709551615')
           OR jsonb_typeof(c.value) <> 'number'
           OR c.value::text !~ '^[0-9]{1,10}$'
           OR (length(c.value::text) = 10 AND c.value::text COLLATE "C" > '2147483647')
    ) ELSE false END;
$function$;

REVOKE ALL ON FUNCTION "public"."valid_loro_clock"(jsonb) FROM PUBLIC, "anon", "authenticated", "service_role";

ALTER TABLE "public"."vault_op_ranges"
  ADD CONSTRAINT "vault_op_ranges_vault_id_peer_id_fkey" FOREIGN KEY (vault_id, peer_id) REFERENCES public.vault_peers(vault_id, peer_id) ON DELETE RESTRICT;

ALTER TABLE "public"."vault_peers"
  ADD CONSTRAINT "vault_peers_vault_id_fkey" FOREIGN KEY (vault_id) REFERENCES public.vaults(id) ON DELETE CASCADE;

ALTER TABLE "public"."vault_snapshot_versions"
  ADD CONSTRAINT "vault_snapshot_versions_vault_id_peer_id_fkey" FOREIGN KEY (vault_id, peer_id) REFERENCES public.vault_peers(vault_id, peer_id) ON DELETE CASCADE;

ALTER TABLE "public"."vault_snapshots"
  ADD CONSTRAINT "vault_snapshots_vault_id_id_key" UNIQUE (vault_id, id);

ALTER TABLE "public"."vault_snapshot_versions"
  ADD CONSTRAINT "vault_snapshot_versions_vault_id_snapshot_id_fkey" FOREIGN KEY (vault_id, snapshot_id) REFERENCES public.vault_snapshots(vault_id, id) ON DELETE CASCADE;

ALTER TABLE "public"."vault_snapshots"
  ADD CONSTRAINT "vault_snapshots_vault_id_revision_key" UNIQUE (vault_id, revision);

COMMENT ON COLUMN "public"."vault_snapshots"."version_vector" IS 'Encoded Loro version vector for snapshot recovery.';

COMMENT ON TABLE "public"."vault_snapshots" IS 'Up to five distinct encrypted snapshots per vault, newest revision first.';

REVOKE ALL ON FUNCTION "public"."read_sync_snapshot"(text, uuid, uuid, integer, boolean, jsonb) FROM "postgres";

GRANT EXECUTE ON FUNCTION "public"."read_sync_snapshot"(text, uuid, uuid, integer, boolean, jsonb) TO "postgres";

GRANT EXECUTE ON FUNCTION "public"."read_sync_snapshot"(text, uuid, uuid, integer, boolean, jsonb) TO "service_role";

REVOKE ALL ON FUNCTION "public"."save_vault_snapshot"(uuid, text, text, text, integer, text, jsonb, uuid, integer) FROM "postgres";

GRANT EXECUTE ON FUNCTION "public"."save_vault_snapshot"(uuid, text, text, text, integer, text, jsonb, uuid, integer) TO "postgres";

GRANT EXECUTE ON FUNCTION "public"."save_vault_snapshot"(uuid, text, text, text, integer, text, jsonb, uuid, integer) TO "service_role";

REVOKE ALL ON FUNCTION "public"."valid_loro_clock"(jsonb) FROM "postgres";

GRANT EXECUTE ON FUNCTION "public"."valid_loro_clock"(jsonb) TO "postgres";
