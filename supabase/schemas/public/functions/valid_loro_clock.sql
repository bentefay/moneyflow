CREATE OR REPLACE FUNCTION public.valid_loro_clock(p_clock jsonb)
RETURNS boolean LANGUAGE sql IMMUTABLE SET search_path TO ''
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
REVOKE ALL ON FUNCTION public.valid_loro_clock(jsonb) FROM PUBLIC, anon, authenticated, service_role;
