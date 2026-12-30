ALTER TABLE public.remote_devices
  ADD COLUMN IF NOT EXISTS owner_id text,
  ADD COLUMN IF NOT EXISTS device_token_hash text;

CREATE INDEX IF NOT EXISTS remote_devices_owner_id_idx
  ON public.remote_devices (owner_id);

DO $$
DECLARE policy_row record;
BEGIN
  FOR policy_row IN
    SELECT schemaname, tablename, policyname
    FROM pg_policies
    WHERE schemaname = 'public'
      AND tablename IN ('remote_devices', 'remote_commands', 'remote_events')
  LOOP
    EXECUTE format(
      'DROP POLICY IF EXISTS %I ON %I.%I',
      policy_row.policyname,
      policy_row.schemaname,
      policy_row.tablename
    );
  END LOOP;
END
$$;

REVOKE ALL PRIVILEGES ON TABLE
  public.remote_devices,
  public.remote_commands,
  public.remote_events
FROM anon, authenticated;

GRANT ALL PRIVILEGES ON TABLE
  public.remote_devices,
  public.remote_commands,
  public.remote_events
TO service_role;
