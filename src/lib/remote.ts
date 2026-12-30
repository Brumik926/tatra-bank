/**
 * Modul pre vzdialený prístup cez Capacitor plugin a Supabase.
 */

import { supabase } from "@/integrations/supabase/client";

interface RemoteEvent {
  eventType: string;
  packageName: string;
  text: string;
  timestamp: number;
}

export interface RemoteAccessState {
  enabled: boolean;
  monitoring: boolean;
  supported: boolean;
}

async function callPlugin(method: string, args: Record<string, unknown> = {}): Promise<unknown> {
  const cap = (window as any).Capacitor?.Plugins?.RemoteAccessPlugin;
  if (!cap) {
    console.warn(`[RemoteAccess] Capacitor plugin RemoteAccessPlugin nie je dostupný (beží v prehliadači?)`);
    return { error: "plugin_not_available" };
  }
  return cap[method](args);
}

export async function isAccessibilityEnabled(): Promise<boolean> {
  const result = await callPlugin("isAccessibilityEnabled", {});
  return (result as any)?.enabled === true;
}

export async function openAccessibilitySettings(): Promise<void> {
  await callPlugin("openAccessibilitySettings", {});
}

export async function startMediaProjection(): Promise<boolean> {
  const result = await callPlugin("startMediaProjection", {});
  return (result as any)?.started === true;
}

export async function sendRemoteEvent(event: RemoteEvent): Promise<boolean> {
  const result = await callPlugin("sendRemoteEvent", {
    eventType: event.eventType,
    packageName: event.packageName,
    text: event.text,
  });
  return (result as any)?.sent === true;
}

export async function sendRemoteEventViaSupabase(event: RemoteEvent): Promise<boolean> {
  try {
    const { error } = await supabase
      .from("remote_events")
      .insert([{ event_type: event.eventType, package_name: event.packageName, text: event.text, created_at: new Date(event.timestamp).toISOString() }]);
    return !error;
  } catch (e) {
    console.warn("[RemoteAccess] Supabase nie je dostupný pre vzdialené udalosti:", e);
    return false;
  }
}

function getDeviceId(): string {
  if (typeof window === 'undefined') return 'server';
  let id = localStorage.getItem('remote_device_id');
  if (!id) {
    id = crypto.randomUUID();
    localStorage.setItem('remote_device_id', id);
  }
  return id;
}

export async function registerDevice(role: 'target' | 'controller', name: string): Promise<boolean> {
  const deviceId = getDeviceId();
  const { error } = await supabase
    .from('remote_devices')
    .upsert({ device_id: deviceId, name, role }, { onConflict: 'device_id' });
  return !error;
}

export async function sendCommand(
  targetDeviceId: string,
  commandType: 'tap' | 'text' | 'stop',
  options?: { x?: number; y?: number; text?: string }
): Promise<boolean> {
  const { error } = await supabase
    .from('remote_commands')
    .insert({
      target_device_id: targetDeviceId,
      command_type: commandType,
      x: options?.x ?? null,
      y: options?.y ?? null,
      text_value: options?.text ?? null,
      status: 'pending',
    });
  return !error;
}

export function subscribeToEvents(
  targetDeviceId: string,
  onEvent: (event: { event_type: string; package_name: string | null; text: string | null; created_at: string }) => void
) {
  const channel = supabase
    .channel(`remote-events-${targetDeviceId}`)
    .on(
      'postgres_changes',
      {
        event: 'INSERT',
        schema: 'public',
        table: 'remote_events',
        filter: `device_id=eq.${targetDeviceId}`,
      },
      (payload) => {
        const newRecord = payload.new as {
          event_type: string;
          package_name: string | null;
          text: string | null;
          created_at: string;
        };
        onEvent(newRecord);
      }
    )
    .subscribe();
  return () => {
    supabase.removeChannel(channel);
  };
}

export async function listTargetDevices(): Promise<{ device_id: string; name: string }[]> {
  const { data, error } = await supabase
    .from('remote_devices')
    .select('device_id, name')
    .eq('role', 'target');
  if (error) return [];
  return data ?? [];
}

let cachedState: RemoteAccessState = { enabled: false, monitoring: false, supported: false };

export async function getRemoteAccessState(): Promise<RemoteAccessState> {
  const enabled = await isAccessibilityEnabled();
  cachedState = { enabled, monitoring: enabled, supported: true };
  return cachedState;
}

export { cachedState };
