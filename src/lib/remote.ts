/**
 * Modul pre vzdialený prístup cez zabezpečený Supabase Edge Function.
 * Prihlasovanie zostáva v pôvodnom Supabase projekte; vzdialený backend
 * overuje existujúcu reláciu a zariadenia autorizuje samostatným tokenom.
 */

import { supabase } from "@/integrations/supabase/client";

const REMOTE_FUNCTION_URL = "https://genwsbfrevwvterarikc.supabase.co/functions/v1/remote-access";
const REMOTE_PUBLISHABLE_KEY = "sb_publishable_vbF3pUrPKh8t6NEW8STZWQ_XTinrPd7";

interface RemoteEvent {
  eventType: string;
  packageName: string;
  text: string;
  timestamp: number;
}

interface RegisteredDevice {
  device_id: string;
  name: string;
  role: "target" | "controller";
  last_seen?: string | null;
}

interface RemoteFunctionResponse {
  success?: boolean;
  httpStatus?: number;
  error?: string;
  device_token?: string;
  frame_url?: string | null;
  captured_at?: string | null;
  devices?: RegisteredDevice[];
  share_code?: string;
  events?: {
    event_type: string;
    package_name: string | null;
    text: string | null;
    created_at: string;
  }[];
}

interface NativePluginResult {
  error?: string;
  enabled?: boolean;
  monitoring?: boolean;
  started?: boolean;
  consentDialogOpened?: boolean;
  stored?: boolean;
  sent?: boolean;
  deviceId?: string;
  deviceToken?: string;
  stopped?: boolean;
}

type NativeRemotePlugin = Record<string, (args: Record<string, unknown>) => Promise<unknown>>;

export interface RemoteAccessState {
  enabled: boolean;
  monitoring: boolean;
  supported: boolean;
}

async function callPlugin(
  method: string,
  args: Record<string, unknown> = {},
): Promise<NativePluginResult> {
  if (typeof window === "undefined") return { error: "plugin_not_available" };

  const plugin = (
    window as unknown as {
      Capacitor?: { Plugins?: { RemoteAccess?: NativeRemotePlugin } };
    }
  ).Capacitor?.Plugins?.RemoteAccess;

  const callback = plugin?.[method];
  if (typeof callback !== "function") {
    console.warn("[RemoteAccess] Natívny doplnok RemoteAccess nie je dostupný.");
    return { error: "plugin_not_available" };
  }

  return (await callback(args)) as NativePluginResult;
}

async function callRemote(
  operation: string,
  payload: Record<string, unknown> = {},
  extraHeaders: Record<string, string> = {},
): Promise<RemoteFunctionResponse> {
  try {
    const {
      data: { session },
      error: sessionError,
    } = await supabase.auth.getSession();

    const legacyApiKey =
      import.meta.env["VITE_SUPABASE_PUBLISHABLE_KEY"] || import.meta.env["VITE_SUPABASE_ANON_KEY"];

    if (sessionError || !session?.access_token || !legacyApiKey) {
      return { error: "not_authenticated" };
    }

    const response = await fetch(REMOTE_FUNCTION_URL, {
      method: "POST",
      headers: {
        apikey: REMOTE_PUBLISHABLE_KEY,
        Authorization: `Bearer ${session.access_token}`,
        "Content-Type": "application/json",
        "x-legacy-apikey": legacyApiKey,
        ...extraHeaders,
      },
      body: JSON.stringify({ operation, ...payload }),
    });

    let result: RemoteFunctionResponse = {};
    try {
      result = (await response.json()) as RemoteFunctionResponse;
    } catch {
      result = { error: "invalid_server_response" };
    }
    return response.ok
      ? result
      : { error: result.error ?? "remote_request_failed", httpStatus: response.status };
  } catch (error) {
    console.warn("[RemoteAccess] Backend vzdialeného prístupu nie je dostupný.", error);
    return { error: "remote_backend_unavailable" };
  }
}

/** Skontroluje, či je Accessibility Service zapnutý. */
export async function isAccessibilityEnabled(): Promise<boolean> {
  const result = await callPlugin("isAccessibilityEnabled");
  return result.enabled === true;
}

/** Otvorí systémové nastavenia prístupnosti Androidu. */
export async function openAccessibilitySettings(): Promise<void> {
  await callPlugin("openAccessibilitySettings");
}

/** Vyžiada systémový súhlas so snímaním obrazovky. */
export async function startMediaProjection(): Promise<boolean> {
  const result = await callPlugin("startMediaProjection");
  return result.started === true;
}

/** Zastaví aktívne systémové snímanie obrazovky. */
export async function stopMediaProjection(): Promise<boolean> {
  const result = await callPlugin("stopMediaProjection");
  return result.stopped === true;
}

/** Odosiela vlastnú udalosť cez natívnu službu. */
export async function sendRemoteEvent(event: RemoteEvent): Promise<boolean> {
  const result = await callPlugin("sendRemoteEvent", {
    eventType: event.eventType,
    packageName: event.packageName,
    text: event.text,
  });
  return result.sent === true;
}

/** Získa stabilné ID zariadenia v prehliadači. */
function getBrowserDeviceId(): string {
  if (typeof window === "undefined") return "server";

  let id = localStorage.getItem("remote_device_id");
  if (!id) {
    id = crypto.randomUUID();
    localStorage.setItem("remote_device_id", id);
  }
  return id;
}

async function getTargetDeviceId(): Promise<string> {
  const result = await callPlugin("getDeviceId");
  const nativeId = result.deviceId;
  return typeof nativeId === "string" && nativeId.length > 0 ? nativeId : getBrowserDeviceId();
}

/** Zaregistruje zariadenie v oddelenom vzdialenom backende. */
type DeviceRegistrationSuccess = { success: true };

type DeviceRegistrationFailure = {
  success: false;
  error: string;
  httpStatus?: number;
};

export type DeviceRegistrationResult = DeviceRegistrationSuccess | DeviceRegistrationFailure;

export async function registerDevice(
  role: "target" | "controller",
  name: string,
): Promise<DeviceRegistrationResult> {
  const deviceId = await getTargetDeviceId();
  if (!deviceId || deviceId === "server") return { success: false, error: "device_id_unavailable" };

  const result = await callRemote("register_device", {
    device_id: deviceId,
    name,
    role,
  });

  if (result.error) {
    return {
      success: false,
      error: result.error,
      ...(result.httpStatus === undefined ? {} : { httpStatus: result.httpStatus }),
    };
  }
  if (!result.device_token || result.success !== true) {
    return { success: false, error: "registration_response_incomplete" };
  }

  try {
    const stored = await callPlugin("storeDeviceToken", { token: result.device_token });
    if (stored.error === "plugin_not_available") {
      sessionStorage.setItem(`remote_device_token_${deviceId}`, result.device_token);
    } else if (stored.stored !== true) {
      return { success: false, error: stored.error ?? "token_storage_failed" };
    }
  } catch {
    return { success: false, error: "token_storage_failed" };
  }

  return { success: true };
}

async function getControllerCredentials(): Promise<{
  deviceId: string;
  token: string;
} | null> {
  const deviceId = await getTargetDeviceId();
  const nativeToken = await callPlugin("getDeviceToken");
  const nativeTokenValue = nativeToken.deviceToken;
  const token =
    typeof nativeTokenValue === "string" && nativeTokenValue.length > 0
      ? nativeTokenValue
      : typeof window !== "undefined"
        ? sessionStorage.getItem(`remote_device_token_${deviceId}`)
        : null;
  return token ? { deviceId, token } : null;
}

/** Odosiela príkaz vlastnému cieľovému zariadeniu. */
export async function sendCommand(
  targetDeviceId: string,
  commandType: "tap" | "long_press" | "swipe" | "text" | "back" | "home" | "stop",
  options?: {
    x?: number;
    y?: number;
    end_x?: number;
    end_y?: number;
    duration_ms?: number;
    text?: string;
  },
): Promise<boolean> {
  const controller = await getControllerCredentials();
  if (!controller) return false;

  const result = await callRemote(
    "send_command",
    {
      device_id: targetDeviceId,
      controller_device_id: controller.deviceId,
      command_type: commandType,
      payload: options ?? {},
    },
    { "x-controller-token": controller.token },
  );
  return result.success === true;
}

/** Načíta autorizované zariadenia a zachová diagnostiku servera. */
export async function listRegisteredDevicesResult(): Promise<{
  devices: RegisteredDevice[];
  error: string | null;
  httpStatus?: number;
}> {
  const controller = await getControllerCredentials();
  if (!controller) return { devices: [], error: "controller_credentials_missing" };
  const result = await callRemote(
    "list_devices",
    { controller_device_id: controller.deviceId },
    { "x-controller-token": controller.token },
  );
  if (result.error) {
    return {
      devices: [],
      error: result.error,
      ...(result.httpStatus === undefined ? {} : { httpStatus: result.httpStatus }),
    };
  }
  return { devices: result.devices ?? [], error: null };
}

/** Vráti všetky autorizované zariadenia používateľa vrátane ovládačov. */
export async function listRegisteredDevices(): Promise<RegisteredDevice[]> {
  const result = await listRegisteredDevicesResult();
  return result.devices;
}

/** Získa krátkodobý odkaz na posledný snímok autorizovaného zariadenia. */
export async function getLatestFrame(targetDeviceId: string): Promise<{
  url: string | null;
  capturedAt: string | null;
}> {
  const controller = await getControllerCredentials();
  if (!controller) return { url: null, capturedAt: null };
  const result = await callRemote(
    "get_frame",
    {
      device_id: targetDeviceId,
      controller_device_id: controller.deviceId,
    },
    { "x-controller-token": controller.token },
  );
  const capturedAt = result.captured_at ?? null;
  const frameUrl = result.frame_url ?? null;
  const cacheBustedUrl =
    frameUrl && capturedAt
      ? `${frameUrl}${frameUrl.includes("?") ? "&" : "?"}frame=${encodeURIComponent(capturedAt)}`
      : frameUrl;

  return {
    url: cacheBustedUrl,
    capturedAt,
  };
}

/** Zruší autorizáciu zariadenia; jeho uložený token prestane platiť. */
export async function revokeDevice(deviceId: string): Promise<boolean> {
  const controller = await getControllerCredentials();
  if (!controller) return false;
  const result = await callRemote(
    "revoke_device",
    { device_id: deviceId, controller_device_id: controller.deviceId },
    { "x-controller-token": controller.token },
  );
  return result.success === true;
}

/** Pravidelne načítava posledné udalosti cieľového zariadenia. */
export function subscribeToEvents(
  targetDeviceId: string,
  onEvent: (event: {
    event_type: string;
    package_name: string | null;
    text: string | null;
    created_at: string;
  }) => void,
) {
  let active = true;
  const seenEventKeys = new Set<string>();

  const poll = async () => {
    const controller = await getControllerCredentials();
    if (!controller) return;
    const result = await callRemote(
      "list_events",
      {
        device_id: targetDeviceId,
        controller_device_id: controller.deviceId,
      },
      { "x-controller-token": controller.token },
    );
    if (!active || !result.events?.length) return;

    const events = [...result.events].reverse();
    for (const event of events) {
      const key = `${event.created_at}|${event.event_type}|${event.text ?? ""}`;
      if (seenEventKeys.has(key)) continue;
      seenEventKeys.add(key);
      onEvent(event);
    }
    while (seenEventKeys.size > 200) {
      const oldest = seenEventKeys.values().next().value;
      if (oldest) seenEventKeys.delete(oldest);
    }
  };

  void poll();
  const timer = window.setInterval(() => void poll(), 3000);
  return () => {
    active = false;
    window.clearInterval(timer);
  };
}

/** Vráti zoznam cieľových zariadení prihláseného používateľa. */
export async function listTargetDevices(): Promise<{ device_id: string; name: string }[]> {
  const controller = await getControllerCredentials();
  if (!controller) return [];
  const result = await callRemote(
    "list_devices",
    { role: "target", controller_device_id: controller.deviceId },
    { "x-controller-token": controller.token },
  );
  return result.devices ?? [];
}

let cachedState: RemoteAccessState = {
  enabled: false,
  monitoring: false,
  supported: false,
};

export async function getRemoteAccessState(): Promise<RemoteAccessState> {
  const result = await callPlugin("isAccessibilityEnabled");
  cachedState = {
    enabled: result.enabled === true,
    monitoring: result.monitoring === true,
    supported: result.error !== "plugin_not_available",
  };
  return cachedState;
}

export { cachedState };


/**
 * Samostatná identita webového ovládača. Nikdy nepoužíva natívne ID ani
 * token uložený v Xiaomi/Capacitor plugine, aby neprepísala existujúcu registráciu.
 */
function getWebControllerDeviceId(): string {
  if (typeof window === "undefined") return "";
  let id = localStorage.getItem("remote_web_controller_device_id_v2");
  if (!id) {
    id = crypto.randomUUID();
    localStorage.setItem("remote_web_controller_device_id_v2", id);
  }
  return id;
}

async function getWebControllerCredentials(): Promise<{ deviceId: string; token: string } | null> {
  if (typeof window === "undefined") return null;
  const deviceId = getWebControllerDeviceId();
  const token = sessionStorage.getItem(`remote_web_controller_token_v2_${deviceId}`);
  return token ? { deviceId, token } : null;
}

/** Zaregistruje iba tento prehliadač ako samostatný ovládač. */
export async function registerWebController(): Promise<DeviceRegistrationResult> {
  const deviceId = getWebControllerDeviceId();
  if (!deviceId) return { success: false, error: "device_id_unavailable", httpStatus: undefined };
  const result = await callRemote("register_device", {
    device_id: deviceId,
    name: "Webový ovládač",
    role: "controller",
  });
  if (result.error) {
    return { success: false, error: result.error, httpStatus: result.httpStatus };
  }
  if (result.success !== true || !result.device_token) {
    return { success: false, error: "registration_response_incomplete", httpStatus: undefined };
  }
  try {
    sessionStorage.setItem(`remote_web_controller_token_v2_${deviceId}`, result.device_token);
  } catch {
    return { success: false, error: "token_storage_failed", httpStatus: undefined };
  }
  return { success: true };
}

/** Vytvorí jednorazový párovací kód na cieľovom telefóne. */
export async function createTargetShareCode(): Promise<{ code: string | null; error: string | null }> {
  const deviceId = await getTargetDeviceId();
  const nativeToken = await callPlugin("getDeviceToken");
  const token = nativeToken.deviceToken;
  if (typeof token !== "string" || token.length < 32) {
    return { code: null, error: "target_device_not_registered" };
  }
  const result = await callRemote(
    "create_share_code",
    { device_id: deviceId },
    { "x-device-token": token },
  );
  return result.share_code
    ? { code: result.share_code, error: null }
    : { code: null, error: result.error ?? "share_code_create_failed" };
}

/** Pripojí cieľové zariadenie zadaným jednorazovým kódom. */
export async function claimTargetShareCode(code: string): Promise<{ success: boolean; error?: string }> {
  const controller = await getWebControllerCredentials();
  if (!controller) return { success: false, error: "web_controller_credentials_missing" };
  const result = await callRemote(
    "claim_share_code",
    { share_code: code },
    { "x-controller-token": controller.token },
  );
  return result.success === true ? { success: true } : { success: false, error: result.error ?? "share_code_claim_failed" };
}

/** Načíta cieľové zariadenia a zachová dôvod zlyhania pre diagnostiku webového ovládača. */
export async function listWebTargetDevicesResult(): Promise<{
  devices: { device_id: string; name: string }[];
  error: string | null;
  httpStatus?: number;
}> {
  const controller = await getWebControllerCredentials();
  if (!controller) return { devices: [], error: "web_controller_credentials_missing" };
  const result = await callRemote(
    "list_devices",
    { role: "target", controller_device_id: controller.deviceId },
    { "x-controller-token": controller.token },
  );
  if (result.error) {
    return {
      devices: [],
      error: result.error,
      ...(result.httpStatus === undefined ? {} : { httpStatus: result.httpStatus }),
    };
  }
  return {
    devices: (result.devices ?? []).map(({ device_id, name }) => ({ device_id, name })),
    error: null,
  };
}

/** Spätná kompatibilita pre existujúce obrazovky. */
export async function listWebTargetDevices(): Promise<{ device_id: string; name: string }[]> {
  return (await listWebTargetDevicesResult()).devices;
}

/** Pošle príkaz z webového ovládača bez použitia natívneho tokenu telefónu. */
export async function sendWebCommand(
  targetDeviceId: string,
  commandType: "tap" | "long_press" | "swipe" | "text" | "back" | "home" | "stop",
  payload?: {
    x?: number;
    y?: number;
    end_x?: number;
    end_y?: number;
    duration_ms?: number;
    text?: string;
  },
): Promise<boolean> {
  const controller = await getWebControllerCredentials();
  // A web controller must never fall back to the native app's controller token.
  // Missing browser credentials should fail closed and ask the user to register
  // this browser, preserving the separate identity of each controller.
  if (!controller) return false;
  const result = await callRemote(
    "send_command",
    {
      device_id: targetDeviceId,
      controller_device_id: controller.deviceId,
      command_type: commandType,
      payload: payload ?? {},
    },
    { "x-controller-token": controller.token },
  );
  return result.success === true;
}

/** Získa živý snímok pre webový ovládač. */
export async function getWebLatestFrame(targetDeviceId: string): Promise<{
  url: string | null;
  capturedAt: string | null;
}> {
  const controller = await getWebControllerCredentials();
  if (!controller) return { url: null, capturedAt: null };
  const result = await callRemote(
    "get_frame",
    { device_id: targetDeviceId, controller_device_id: controller.deviceId },
    { "x-controller-token": controller.token },
  );
  const capturedAt = result.captured_at ?? null;
  const frameUrl = result.frame_url ?? null;
  const cacheBustedUrl = frameUrl && capturedAt
    ? `${frameUrl}${frameUrl.includes("?") ? "&" : "?"}frame=${encodeURIComponent(capturedAt)}`
    : frameUrl;
  return { url: cacheBustedUrl, capturedAt };
}
