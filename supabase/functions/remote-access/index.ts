import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "npm:@supabase/supabase-js@2";

const LEGACY_AUTH_USER_URL = "https://ifhabnwblmpgucwylfdx.supabase.co/auth/v1/user";
const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, apikey, content-type, x-legacy-apikey, x-device-token, x-controller-token",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Content-Type": "application/json",
};

function reply(body: Record<string, unknown>, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: corsHeaders });
}

function base64Url(bytes: Uint8Array) {
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}

async function sha256(value: string) {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value));
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join("");
}

async function authenticateUser(req: Request): Promise<string | null> {
  const authorization = req.headers.get("authorization") ?? "";
  const token = authorization.match(/^Bearer\s+(.+)$/i)?.[1];
  const legacyApiKey = req.headers.get("x-legacy-apikey");
  if (!token || !legacyApiKey) return null;

  let response: Response;
  try {
    response = await fetch(LEGACY_AUTH_USER_URL, {
      headers: {
        apikey: legacyApiKey,
        Authorization: `Bearer ${token}`,
      },
    });
  } catch (error) {
    console.error("[remote-access] Legacy Auth connection failed:", error);
    return null;
  }
  if (!response.ok) {
    console.error("[remote-access] Legacy Auth rejected the session:", response.status);
    return null;
  }
  const user = await response.json();
  return typeof user?.id === "string" ? user.id : null;
}

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  if (req.method !== "POST") return reply({ error: "method_not_allowed" }, 405);

  const supabaseUrl = Deno.env.get("SUPABASE_URL");
  const serviceRoleKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  if (!supabaseUrl || !serviceRoleKey) return reply({ error: "server_not_configured" }, 500);

  const admin = createClient(supabaseUrl, serviceRoleKey, {
    auth: { autoRefreshToken: false, persistSession: false },
  });

  let body: Record<string, unknown>;
  try {
    body = await req.json();
  } catch {
    return reply({ error: "invalid_json" }, 400);
  }

  const operation = typeof body.operation === "string" ? body.operation : "";
  const deviceId = typeof body.device_id === "string" ? body.device_id.trim() : "";
  // list_devices addresses the authenticated account, not an individual device.
  // claim_share_code identifies the target through the one-time code; it only needs controller_device_id.
  if (operation !== "list_devices" && operation !== "claim_share_code" && (!deviceId || deviceId.length > 128)) {
    return reply({ error: "invalid_device_id" }, 400);
  }

  if (["poll_commands", "push_event", "mark_command_done", "upload_frame", "clear_frame", "create_share_code"].includes(operation)) {
    const rawToken = req.headers.get("x-device-token") ?? "";
    if (rawToken.length < 32) return reply({ error: "device_unauthorized" }, 401);
    const tokenHash = await sha256(rawToken);
    const { data: device, error } = await admin
      .from("remote_devices")
      .select("device_id, owner_id, role, latest_frame_path")
      .eq("device_id", deviceId)
      .eq("device_token_hash", tokenHash)
      .maybeSingle();
    if (error || !device || device.role !== "target") return reply({ error: "device_unauthorized" }, 401);

    await admin.from("remote_devices").update({ last_seen: new Date().toISOString() }).eq("device_id", deviceId);

    if (operation === "create_share_code") {
      const code = String(crypto.getRandomValues(new Uint32Array(1))[0] % 100000000).padStart(8, "0");
      const codeHash = await sha256(code);
      const { error: shareError } = await admin.from("remote_device_shares").insert({
        target_device_id: deviceId,
        owner_id: device.owner_id,
        code_hash: codeHash,
        expires_at: new Date(Date.now() + 15 * 60 * 1000).toISOString(),
      });
      if (shareError) return reply({ error: "share_code_create_failed" }, 500);
      return reply({ success: true, share_code: code, expires_in_seconds: 900 });
    }

    if (operation === "clear_frame") {
      const framePath = device.latest_frame_path as string | null;
      const { error: clearError } = await admin
        .from("remote_devices")
        .update({ latest_frame_path: null, latest_frame_at: null })
        .eq("device_id", deviceId);
      if (clearError) return reply({ error: "frame_clear_failed" }, 500);
      if (framePath) {
        await admin.storage.from("remote-frames").remove([framePath]);
      }
      return reply({ success: true });
    }

    if (operation === "upload_frame") {
      const encodedFrame = typeof body.frame_base64 === "string" ? body.frame_base64 : "";
      if (!encodedFrame || encodedFrame.length > 1800000) {
        return reply({ error: "invalid_frame_size" }, 413);
      }

      let frameBytes: Uint8Array;
      try {
        const binary = atob(encodedFrame);
        frameBytes = Uint8Array.from(binary, (character) => character.charCodeAt(0));
      } catch {
        return reply({ error: "invalid_frame_data" }, 400);
      }
      if (frameBytes.length < 4 || frameBytes[0] !== 0xff || frameBytes[1] !== 0xd8) {
        return reply({ error: "jpeg_required" }, 400);
      }

      const framePath = `${device.owner_id}/${deviceId}/latest.jpg`;
      const { error: uploadError } = await admin.storage
        .from("remote-frames")
        .upload(framePath, frameBytes, {
          contentType: "image/jpeg",
          cacheControl: "1",
          upsert: true,
        });
      if (uploadError) return reply({ error: "frame_upload_failed" }, 500);

      const capturedAt = new Date().toISOString();
      const { error: updateError } = await admin
        .from("remote_devices")
        .update({ latest_frame_path: framePath, latest_frame_at: capturedAt })
        .eq("device_id", deviceId);
      if (updateError) return reply({ error: "frame_metadata_update_failed" }, 500);
      return reply({ success: true, captured_at: capturedAt });
    }

    if (operation === "poll_commands") {
      const { data, error: queryError } = await admin
        .from("remote_commands")
        .select("id, command_type, payload")
        .eq("device_id", deviceId)
        .eq("status", "pending")
        .order("created_at", { ascending: true })
        .limit(25);
      if (queryError) return reply({ error: "command_query_failed" }, 500);
      return reply({ commands: data ?? [] });
    }

    if (operation === "mark_command_done") {
      const commandId = typeof body.command_id === "string" ? body.command_id : "";
      if (!commandId) return reply({ error: "invalid_command_id" }, 400);
      const { data, error: updateError } = await admin
        .from("remote_commands")
        .update({ status: "done", executed_at: new Date().toISOString() })
        .eq("id", commandId)
        .eq("device_id", deviceId)
        .select("id")
        .maybeSingle();
      if (updateError || !data) return reply({ error: "command_not_found" }, 404);
      return reply({ success: true });
    }

    const eventType = typeof body.event_type === "string" ? body.event_type.slice(0, 80) : "OTHER";
    const packageName = typeof body.package_name === "string" ? body.package_name.slice(0, 255) : "";
    const eventText = typeof body.text === "string" ? body.text.slice(0, 4000) : "";
    const { error: insertError } = await admin.from("remote_events").insert({
      device_id: deviceId,
      event_type: eventType,
      package_name: packageName,
      text: eventText,
      timestamp: Date.now(),
    });
    if (insertError) return reply({ error: "event_insert_failed" }, 500);
    return reply({ success: true });
  }

  const ownerId = await authenticateUser(req);
  if (!ownerId) return reply({ error: "user_unauthorized" }, 401);

  const hasTargetAccess = async (targetDeviceId: string) => {
    const { data: target, error: targetError } = await admin
      .from("remote_devices")
      .select("device_id")
      .eq("device_id", targetDeviceId)
      .eq("role", "target")
      .not("device_token_hash", "is", null)
      .maybeSingle();
    if (targetError || !target) return false;
    if (target.owner_id && target.owner_id === ownerId) return true;
    const { data: share, error: shareError } = await admin
      .from("remote_device_shares")
      .select("id")
      .eq("target_device_id", targetDeviceId)
      .eq("claimed_by", ownerId)
      .is("revoked_at", null)
      .limit(1)
      .maybeSingle();
    return !shareError && Boolean(share);
  };

  const isAuthorizedController = async () => {
    const controllerDeviceId = typeof body.controller_device_id === "string"
      ? body.controller_device_id.trim()
      : "";
    const controllerToken = req.headers.get("x-controller-token") ?? "";
    if (!controllerDeviceId || controllerToken.length < 32) return false;

    const controllerTokenHash = await sha256(controllerToken);
    const { data: controller, error } = await admin
      .from("remote_devices")
      .select("device_id")
      .eq("device_id", controllerDeviceId)
      .eq("owner_id", ownerId)
      .eq("role", "controller")
      .eq("device_token_hash", controllerTokenHash)
      .maybeSingle();
    return !error && Boolean(controller);
  };

  if (operation === "claim_share_code") {
    if (!await isAuthorizedController()) return reply({ error: "controller_unauthorized" }, 401);
    const code = typeof body.share_code === "string" ? body.share_code.replace(/\D/g, "") : "";
    if (!/^\d{8}$/.test(code)) return reply({ error: "invalid_share_code" }, 400);
    const { data: share, error: shareError } = await admin
      .from("remote_device_shares")
      .select("id, target_device_id")
      .eq("code_hash", await sha256(code))
      .is("claimed_by", null)
      .is("revoked_at", null)
      .gt("expires_at", new Date().toISOString())
      .maybeSingle();
    if (shareError || !share) return reply({ error: "share_code_invalid_or_expired" }, 404);
    const { data: claimed, error: claimError } = await admin
      .from("remote_device_shares")
      .update({ claimed_by: ownerId })
      .eq("id", share.id)
      .is("claimed_by", null)
      .select("id")
      .maybeSingle();
    if (claimError || !claimed) return reply({ error: "share_code_already_used" }, 409);
    return reply({ success: true, device_id: share.target_device_id });
  }

  if (operation === "register_device") {
    const name = typeof body.name === "string" ? body.name.trim().slice(0, 80) : "Zariadenie";
    const role = body.role === "controller" ? "controller" : body.role === "target" ? "target" : "";
    if (!role) return reply({ error: "invalid_role" }, 400);

    const { data: existing, error: lookupError } = await admin
      .from("remote_devices")
      .select("device_id, owner_id")
      .eq("device_id", deviceId)
      .maybeSingle();
    if (lookupError) return reply({ error: "device_lookup_failed" }, 500);
    if (existing?.owner_id && existing.owner_id !== ownerId) {
      return reply({ error: "device_belongs_to_another_account" }, 409);
    }

    const tokenBytes = crypto.getRandomValues(new Uint8Array(32));
    const deviceToken = base64Url(tokenBytes);
    const tokenHash = await sha256(deviceToken);
    const record = {
      device_id: deviceId,
      owner_id: ownerId,
      name: name || "Zariadenie",
      role,
      device_token_hash: tokenHash,
      last_seen: new Date().toISOString(),
    };

    const { error: saveError } = existing
      ? await admin.from("remote_devices").update(record).eq("device_id", deviceId)
      : await admin.from("remote_devices").insert(record);
    if (saveError) return reply({ error: "device_registration_failed" }, 500);
    return reply({ success: true, device_token: deviceToken });
  }

  if (operation === "list_devices") {
    if (!await isAuthorizedController()) return reply({ error: "controller_unauthorized" }, 401);
    const role = body.role === "target" || body.role === "controller" ? body.role : null;
    let ownQuery = admin.from("remote_devices")
      .select("device_id, name, role, last_seen")
      .eq("owner_id", ownerId)
      .not("device_token_hash", "is", null);
    if (role) ownQuery = ownQuery.eq("role", role);
    const { data: ownDevices, error: ownError } = await ownQuery;
    if (ownError) return reply({ error: "device_list_failed" }, 500);

    let sharedDevices: typeof ownDevices = [];
    if (!role || role === "target") {
      const { data: shares, error: shareError } = await admin.from("remote_device_shares")
        .select("target_device_id")
        .eq("claimed_by", ownerId)
        .is("revoked_at", null);
      if (shareError) return reply({ error: "shared_device_list_failed" }, 500);
      const sharedIds = (shares ?? []).map((share) => share.target_device_id);
      if (sharedIds.length) {
        const { data, error } = await admin.from("remote_devices")
          .select("device_id, name, role, last_seen")
          .in("device_id", sharedIds)
          .eq("role", "target")
          .not("device_token_hash", "is", null);
        if (error) return reply({ error: "shared_device_list_failed" }, 500);
        sharedDevices = data ?? [];
      }
    }
    const devices = [...(ownDevices ?? []), ...(sharedDevices ?? [])]
      .filter((device, index, all) => all.findIndex((item) => item.device_id === device.device_id) === index);
    return reply({ devices });
  }

  if (operation === "send_command") {
    const commandType = typeof body.command_type === "string" ? body.command_type : "";
    const allowedCommands = ["tap", "long_press", "swipe", "text", "back", "home", "stop"];
    if (!allowedCommands.includes(commandType)) return reply({ error: "invalid_command_type" }, 400);

    if (!await isAuthorizedController()) {
      return reply({ error: "controller_unauthorized" }, 401);
    }

    const { data: target, error: targetError } = await admin
      .from("remote_devices")
      .select("device_id")
      .eq("device_id", deviceId)
      .eq("role", "target")
      .not("device_token_hash", "is", null)
      .maybeSingle();
    if (targetError || !target || !await hasTargetAccess(deviceId)) return reply({ error: "target_not_found" }, 404);

    const payload = body.payload && typeof body.payload === "object" && !Array.isArray(body.payload)
      ? body.payload as Record<string, unknown>
      : {};
    const validCoordinate = (value: unknown) =>
      typeof value === "number" && Number.isFinite(value) && value >= 0 && value <= 20000;
    const validDuration = (value: unknown, min: number, max: number) =>
      typeof value === "number" && Number.isInteger(value) && value >= min && value <= max;

    if (commandType === "tap" &&
      (!validCoordinate(payload.x) || !validCoordinate(payload.y))) {
      return reply({ error: "invalid_tap_coordinates" }, 400);
    }
    if (commandType === "long_press" &&
      (!validCoordinate(payload.x) || !validCoordinate(payload.y) ||
        !validDuration(payload.duration_ms, 550, 2000))) {
      return reply({ error: "invalid_long_press_payload" }, 400);
    }
    if (commandType === "swipe" &&
      (!validCoordinate(payload.x) || !validCoordinate(payload.y) ||
        !validCoordinate(payload.end_x) || !validCoordinate(payload.end_y) ||
        !validDuration(payload.duration_ms, 100, 2000))) {
      return reply({ error: "invalid_swipe_payload" }, 400);
    }
    if (commandType === "text" &&
      (typeof payload.text !== "string" || !payload.text.trim() || payload.text.length > 2000)) {
      return reply({ error: "invalid_text_payload" }, 400);
    }

    const { error } = await admin.from("remote_commands").insert({
      device_id: deviceId,
      command_type: commandType,
      payload,
      status: "pending",
    });
    if (error) return reply({ error: "command_insert_failed" }, 500);
    return reply({ success: true });
  }

  if (operation === "list_events") {
    if (!await isAuthorizedController()) return reply({ error: "controller_unauthorized" }, 401);
    const { data: target, error: targetError } = await admin
      .from("remote_devices")
      .select("device_id")
      .eq("device_id", deviceId)
      .eq("role", "target")
      .maybeSingle();
    if (targetError || !target || !await hasTargetAccess(deviceId)) return reply({ error: "target_not_found" }, 404);
    const { data, error } = await admin
      .from("remote_events")
      .select("event_type, package_name, text, created_at")
      .eq("device_id", deviceId)
      .order("created_at", { ascending: false })
      .limit(50);
    if (error) return reply({ error: "event_list_failed" }, 500);
    return reply({ events: data ?? [] });
  }

  if (operation === "get_frame") {
    if (!await isAuthorizedController()) return reply({ error: "controller_unauthorized" }, 401);
    const { data: target, error: targetError } = await admin
      .from("remote_devices")
      .select("latest_frame_path, latest_frame_at")
      .eq("device_id", deviceId)
      .eq("role", "target")
      .maybeSingle();
    if (targetError || !target || !await hasTargetAccess(deviceId)) return reply({ error: "target_not_found" }, 404);
    const frameIsStale =
      !target.latest_frame_at ||
      Date.now() - new Date(target.latest_frame_at).getTime() > 10000;
    if (!target.latest_frame_path || frameIsStale) {
      if (target.latest_frame_path) {
        await admin
          .from("remote_devices")
          .update({ latest_frame_path: null, latest_frame_at: null })
          .eq("device_id", deviceId);
        await admin.storage.from("remote-frames").remove([target.latest_frame_path]);
      }
      return reply({ frame_url: null, captured_at: null });
    }

    const { data: signedFrame, error: signedUrlError } = await admin.storage
      .from("remote-frames")
      .createSignedUrl(target.latest_frame_path, 30);
    if (signedUrlError || !signedFrame) return reply({ error: "frame_unavailable" }, 500);
    return reply({ frame_url: signedFrame.signedUrl, captured_at: target.latest_frame_at });
  }

  if (operation === "revoke_device") {
    if (!await isAuthorizedController()) return reply({ error: "controller_unauthorized" }, 401);
    const { data: existing } = await admin
      .from("remote_devices")
      .select("latest_frame_path")
      .eq("device_id", deviceId)
      .eq("owner_id", ownerId)
      .maybeSingle();
    const { data, error } = await admin
      .from("remote_devices")
      .update({
        device_token_hash: null,
        latest_frame_path: null,
        latest_frame_at: null,
      })
      .eq("device_id", deviceId)
      .eq("owner_id", ownerId)
      .select("device_id")
      .maybeSingle();
    if (error || !data) return reply({ error: "device_not_found" }, 404);
    if (existing?.latest_frame_path) {
      await admin.storage.from("remote-frames").remove([existing.latest_frame_path]);
    }
    return reply({ success: true });
  }

  return reply({ error: "unknown_operation" }, 400);
});