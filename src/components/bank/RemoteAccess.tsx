import { useState, useEffect, useCallback } from "react";
import { ShieldAlert, MousePointer2, Cpu } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Switch } from "@/components/ui/switch";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import {
  isAccessibilityEnabled,
  openAccessibilitySettings,
  startMediaProjection,
  getRemoteAccessState,
} from "@/lib/remote";
import {
  registerDevice,
  sendCommand,
  subscribeToEvents,
  listTargetDevices,
} from "@/lib/remote";

type Role = 'target' | 'controller';

export function RemoteAccess() {
  const [state, setState] = useState<{ enabled: boolean; monitoring: boolean; supported: boolean }>({ enabled: false, monitoring: false, supported: false });
  const [loading, setLoading] = useState(false);
  const [message, setMessage] = useState("");
  const [role, setRole] = useState<Role>('target');
  const [targetDeviceId, setTargetDeviceId] = useState("");
  const [targetDevices, setTargetDevices] = useState<{ device_id: string; name: string }[]>([]);
  const [events, setEvents] = useState<{ event_type: string; package_name: string | null; text: string | null; created_at: string }[]>([]);

  const loadState = useCallback(async () => {
    const s = await getRemoteAccessState();
    setState(s);
  }, []);

  useEffect(() => {
    loadState();
  }, [loadState]);

  useEffect(() => {
    if (role === 'controller') {
      listTargetDevices().then(setTargetDevices);
    }
  }, [role]);

  useEffect(() => {
    if (role === 'controller' && targetDeviceId) {
      const unsubscribe = subscribeToEvents(targetDeviceId, (ev) => {
        setEvents((prev) => [ev, ...prev].slice(0, 50));
      });
      return unsubscribe;
    }
  }, [targetDeviceId, role]);

  const handleEnable = async () => {
    setLoading(true);
    try {
      const enabled = await isAccessibilityEnabled();
      if (!enabled) {
        await openAccessibilitySettings();
        setMessage("Povolte službu 'Vzdialený prístup' v nastaveniach Androidu.");
      } else {
        const s = await getRemoteAccessState();
        setState(s);
        setMessage("Accessibility Service je aktívny.");
      }
      await registerDevice(role, role === 'target' ? 'Môj cieľ' : 'Môj ovládač');
    } catch (e) {
      setMessage("Chyba pri overovaní prístupnosti.");
      console.error(e);
    } finally {
      setLoading(false);
    }
  };

  const handleStartProjection = async () => {
    setLoading(true);
    try {
      const started = await startMediaProjection();
      setMessage(started ? "MediaProjection: obrazovka sa sníma." : "MediaProjection nebol spustený.");
    } catch (e) {
      setMessage("Chyba pri spúšťaní MediaProjection.");
      console.error(e);
    } finally {
      setLoading(false);
    }
  };

  const handleSendTap = async (x: number, y: number) => {
    if (!targetDeviceId) return;
    await sendCommand(targetDeviceId, 'tap', { x, y });
    setMessage(`Poslaný klik na (${x}, ${y})`);
  };

  const handleSendText = async (text: string) => {
    if (!targetDeviceId) return;
    await sendCommand(targetDeviceId, 'text', { text });
    setMessage(`Poslaný text: ${text}`);
  };

  const handleSendStop = async () => {
    if (!targetDeviceId) return;
    await sendCommand(targetDeviceId, 'stop');
    setMessage("Poslaný príkaz STOP");
  };

  return (
    <div className="space-y-4 p-4">
      <div className="flex items-center justify-between">
        <h2 className="text-xl font-bold">Vzdialený prístup</h2>
        <ShieldAlert className="h-6 w-6 text-primary" />
      </div>

      <Card>
        <CardHeader>
          <CardTitle>Režim zariadenia</CardTitle>
          <CardDescription>Vyberte, či toto zariadenie bude cieľ (ovládané) alebo ovládač.</CardDescription>
        </CardHeader>
        <CardContent className="space-y-3">
          <Select value={role} onValueChange={(v) => setRole(v as Role)}>
            <SelectTrigger className="w-full">
              <SelectValue placeholder="Vyberte režim" />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="target"><Cpu className="mr-2 h-4 w-4" /> Cieľ (target) – beží Accessibility Service</SelectItem>
              <SelectItem value="controller"><MousePointer2 className="mr-2 h-4 w-4" /> Ovládač (controller) – posiela príkazy</SelectItem>
            </SelectContent>
          </Select>
        </CardContent>
      </Card>

      {role === 'target' && (
        <Card>
          <CardHeader>
            <CardTitle>Cieľové zariadenie</CardTitle>
            <CardDescription>Povolte Accessibility Service a MediaProjection na snímanie obrazovky.</CardDescription>
          </CardHeader>
          <CardContent className="space-y-3">
            <div className="flex items-center justify-between">
              <span className="text-sm">Accessibility Service</span>
              <Switch checked={state.enabled} onCheckedChange={() => handleEnable()} disabled={loading} />
            </div>
            <div className="flex items-center justify-between">
              <span className="text-sm">Monitorovanie obrazovky</span>
              <Switch checked={state.monitoring} onCheckedChange={() => {}} disabled={!state.enabled || loading} />
            </div>
            <div className="flex items-center justify-between">
              <span className="text-sm">MediaProjection (snímanie)</span>
              <Button variant="outline" size="sm" onClick={handleStartProjection} disabled={!state.enabled || loading}>
                Spustiť
              </Button>
            </div>
            {message && <div className={`text-sm rounded p-2 ${message.includes("Chyba") ? "bg-red-500/10 text-red-700 border border-red-500/30" : "bg-green-500/10 text-green-700 border border-green-500/30"}`}>{message}</div>}
          </CardContent>
          <CardFooter className="flex gap-2">
            <Button variant="outline" size="sm" onClick={handleEnable} disabled={loading}>{loading ? "Načítavanie..." : "Overiť stav"}</Button>
            <Button size="sm" onClick={openAccessibilitySettings} disabled={loading}>Otvoriť nastavenia Androidu</Button>
          </CardFooter>
        </Card>
      )}

      {role === 'controller' && (
        <Card>
          <CardHeader>
            <CardTitle>Ovládacie zariadenie</CardTitle>
            <CardDescription>Vyberte cieľové zariadenie a posielajte príkazy.</CardDescription>
          </CardHeader>
          <CardContent className="space-y-3">
            <Select value={targetDeviceId} onValueChange={setTargetDeviceId}>
              <SelectTrigger className="w-full"><SelectValue placeholder="Vyberte cieľové zariadenie" /></SelectTrigger>
              <SelectContent>
                {targetDevices.map(d => <SelectItem key={d.device_id} value={d.device_id}>{d.name} ({d.device_id.slice(0,8)}…)</SelectItem>)}
              </SelectContent>
            </Select>

            {!targetDeviceId && <Alert><AlertDescription>Najprv vyberte cieľové zariadenie.</AlertDescription></Alert>}

            {targetDeviceId && (
              <div className="space-y-2">
                <div className="grid grid-cols-2 gap-2">
                  <Button onClick={() => handleSendTap(100, 100)}>Klik (100,100)</Button>
                  <Button onClick={() => handleSendTap(500, 500)}>Klik (500,500)</Button>
                  <Button variant="outline" onClick={() => handleSendText("Ahoj z ovládača")}>Poslať text</Button>
                  <Button variant="destructive" onClick={handleSendStop}>STOP</Button>
                </div>

                <div className="max-h-60 overflow-auto border rounded p-2 text-xs font-mono bg-muted/50">
                  {events.length === 0 ? <span className="text-muted-foreground">Žiadne udalosti…</span> : events.map((e, i) => (
                    <div key={i} className="border-b py-1">
                      <span className="font-bold">{e.event_type}</span> | {e.package_name} | {e.text}
                      <br /><span className="text-muted-foreground">{e.created_at}</span>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </CardContent>
        </Card>
      )}
    </div>
  );
}
