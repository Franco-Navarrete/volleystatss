CREATE TABLE public.match_sync_state (
  user_id uuid NOT NULL,
  match_id text NOT NULL,
  rev bigint NOT NULL DEFAULT 0,
  last_op uuid,
  event_count integer NOT NULL DEFAULT 0,
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, match_id)
);
GRANT SELECT ON public.match_sync_state TO authenticated;
GRANT ALL ON public.match_sync_state TO service_role;
ALTER TABLE public.match_sync_state ENABLE ROW LEVEL SECURITY;
CREATE POLICY "Users read own match sync state" ON public.match_sync_state
  FOR SELECT TO authenticated USING (user_id = (select auth.uid()));

CREATE OR REPLACE FUNCTION public.save_match_state(_match jsonb, _op uuid, _base_rev bigint DEFAULT NULL, _force boolean DEFAULT false)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  uid uuid := auth.uid();
  mid text := _match->>'id';
  st public.app_state;
  cur public.match_sync_state;
  idx integer;
  cloud_match jsonb;
  new_data jsonb;
  new_rev bigint;
  ts timestamptz := clock_timestamp();
  forced_finished boolean := false;
  n_events integer;
BEGIN
  IF uid IS NULL THEN RAISE EXCEPTION 'not_authenticated'; END IF;
  IF _op IS NULL OR mid IS NULL OR mid = '' OR jsonb_typeof(_match) <> 'object' OR jsonb_typeof(_match->'events') IS DISTINCT FROM 'array' THEN
    RAISE EXCEPTION 'invalid_match';
  END IF;
  IF EXISTS (SELECT 1 FROM jsonb_array_elements(_match->'events') e WHERE e->>'id' IS NOT NULL GROUP BY e->>'id' HAVING count(*) > 1) THEN
    RAISE EXCEPTION 'duplicate_event';
  END IF;
  IF EXISTS (SELECT 1 FROM public.match_deletions WHERE match_id = mid) THEN
    RETURN jsonb_build_object('status', 'deleted');
  END IF;
  n_events := jsonb_array_length(_match->'events');

  INSERT INTO public.app_state(user_id, data) VALUES (uid, '{"matches":[]}'::jsonb) ON CONFLICT (user_id) DO NOTHING;
  SELECT * INTO st FROM public.app_state WHERE user_id = uid FOR UPDATE;
  SELECT * INTO cur FROM public.match_sync_state WHERE user_id = uid AND match_id = mid;

  IF cur.last_op IS NOT NULL AND cur.last_op = _op THEN
    RETURN jsonb_build_object('status', 'duplicate', 'rev', cur.rev, 'updatedAt', st.updated_at, 'events', cur.event_count);
  END IF;

  SELECT (e.ord - 1)::integer, e.item INTO idx, cloud_match
  FROM jsonb_array_elements(COALESCE(st.data->'matches', '[]'::jsonb)) WITH ORDINALITY AS e(item, ord)
  WHERE e.item->>'id' = mid
  LIMIT 1;

  IF NOT _force AND cloud_match IS NOT NULL AND COALESCE(cur.rev, 0) <> COALESCE(_base_rev, 0) THEN
    RETURN jsonb_build_object('status', 'conflict', 'rev', COALESCE(cur.rev, 0), 'match', cloud_match);
  END IF;

  IF cloud_match->>'status' = 'finished' AND _match->>'status' IS DISTINCT FROM 'finished' THEN
    _match := jsonb_set(_match, '{status}', '"finished"'::jsonb);
    forced_finished := true;
  END IF;

  IF idx IS NULL THEN
    new_data := jsonb_set(COALESCE(st.data, '{}'::jsonb), '{matches}', COALESCE(st.data->'matches', '[]'::jsonb) || jsonb_build_array(_match));
  ELSE
    new_data := jsonb_set(st.data, ARRAY['matches', idx::text], _match);
  END IF;

  UPDATE public.app_state SET data = new_data, updated_at = ts WHERE user_id = uid;

  INSERT INTO public.match_sync_state(user_id, match_id, rev, last_op, event_count, updated_at)
  VALUES (uid, mid, 1, _op, n_events, ts)
  ON CONFLICT (user_id, match_id) DO UPDATE
    SET rev = public.match_sync_state.rev + 1, last_op = EXCLUDED.last_op, event_count = EXCLUDED.event_count, updated_at = EXCLUDED.updated_at
  RETURNING rev INTO new_rev;

  RETURN jsonb_build_object('status', 'saved', 'rev', new_rev, 'updatedAt', ts, 'events', n_events, 'forcedFinished', forced_finished);
END $function$;

CREATE OR REPLACE FUNCTION public.save_account_meta(_meta jsonb)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  uid uuid := auth.uid();
  patch jsonb;
  ts timestamptz := clock_timestamp();
BEGIN
  IF uid IS NULL THEN RAISE EXCEPTION 'not_authenticated'; END IF;
  IF jsonb_typeof(_meta) IS DISTINCT FROM 'object' THEN RAISE EXCEPTION 'invalid_meta'; END IF;
  SELECT COALESCE(jsonb_object_agg(k, v), '{}'::jsonb) INTO patch
  FROM jsonb_each(_meta) AS e(k, v)
  WHERE k IN ('teams', 'leagues', 'customReceptionFormations', 'matchCategories', 'referees', 'scorekeepers');
  IF (patch ? 'teams' AND jsonb_typeof(patch->'teams') <> 'array') OR (patch ? 'leagues' AND jsonb_typeof(patch->'leagues') <> 'array') THEN
    RAISE EXCEPTION 'invalid_meta';
  END IF;
  INSERT INTO public.app_state(user_id, data, updated_at)
  VALUES (uid, '{"matches":[]}'::jsonb || patch, ts)
  ON CONFLICT (user_id) DO UPDATE SET data = public.app_state.data || patch, updated_at = ts;
  RETURN jsonb_build_object('status', 'saved', 'updatedAt', ts);
END $function$;

CREATE OR REPLACE FUNCTION public.admin_get_match(_match text)
RETURNS jsonb
LANGUAGE plpgsql
STABLE SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE result jsonb;
BEGIN
  IF auth.uid() IS NULL OR NOT public.has_role(auth.uid(), 'admin') THEN RETURN NULL; END IF;
  IF EXISTS (SELECT 1 FROM public.match_deletions WHERE match_id = _match) THEN RETURN NULL; END IF;
  SELECT jsonb_build_object(
    'match', m.item,
    'teams', COALESCE((SELECT jsonb_agg(t.item) FROM jsonb_array_elements(COALESCE(a.data->'teams', '[]'::jsonb)) AS t(item)
                       WHERE t.item->>'id' IN (m.item->>'teamAId', m.item->>'teamBId')), '[]'::jsonb),
    'updatedAt', a.updated_at)
  INTO result
  FROM public.app_state a, jsonb_array_elements(COALESCE(a.data->'matches', '[]'::jsonb)) AS m(item)
  WHERE m.item->>'id' = _match
  ORDER BY jsonb_array_length(COALESCE(m.item->'events', '[]'::jsonb)) DESC, a.updated_at DESC
  LIMIT 1;
  RETURN result;
END $function$;

REVOKE EXECUTE ON FUNCTION public.save_match_state(jsonb, uuid, bigint, boolean) FROM public, anon;
REVOKE EXECUTE ON FUNCTION public.save_account_meta(jsonb) FROM public, anon;
REVOKE EXECUTE ON FUNCTION public.admin_get_match(text) FROM public, anon;
GRANT EXECUTE ON FUNCTION public.save_match_state(jsonb, uuid, bigint, boolean) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.save_account_meta(jsonb) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.admin_get_match(text) TO authenticated, service_role;

ALTER TABLE public.app_state REPLICA IDENTITY DEFAULT;