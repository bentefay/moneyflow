CREATE OR REPLACE FUNCTION public.register_user_identity(p_pubkey_hash text)
RETURNS TABLE(is_new boolean, updated_at timestamptz)
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO ''
AS $function$
BEGIN
    IF p_pubkey_hash IS NULL OR p_pubkey_hash !~ '^[0-9a-f]{64}$' THEN
        RAISE EXCEPTION 'Invalid identity' USING ERRCODE = '22023';
    END IF;

    RETURN QUERY INSERT INTO public.user_data AS u (pubkey_hash)
        VALUES (p_pubkey_hash)
        ON CONFLICT (pubkey_hash) DO NOTHING
        RETURNING true, u.updated_at;

    -- A concurrent registration can win the insert. Read its committed row in a new statement.
    IF NOT FOUND THEN
        RETURN QUERY SELECT false, u.updated_at FROM public.read_user_identity(p_pubkey_hash) u;
    END IF;
END;
$function$;

REVOKE ALL ON FUNCTION public.register_user_identity(text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.register_user_identity(text) TO service_role;
