ALTER TABLE public.remote_devices
  ADD COLUMN IF NOT EXISTS latest_frame_path text,
  ADD COLUMN IF NOT EXISTS latest_frame_at timestamptz;

CREATE INDEX IF NOT EXISTS remote_devices_latest_frame_at_idx
  ON public.remote_devices (latest_frame_at DESC);
