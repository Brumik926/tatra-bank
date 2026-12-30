import { useState, useEffect, useCallback } from "react";
import { ShieldAlert, Phone, EyeOff, Eye, Play, Stop, Wifi, AlertTriangle, CheckCircle2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Switch } from "@/components/ui/switch";
import { Card, CardContent, CardDescription, CardFooter, CardHeader, CardTitle } from "@/components/ui/card";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import {
  isAccessibilityEnabled,
  openAccessibilitySettings,
  startMediaProjection,
  sendRemoteEvent,
  getRemoteAccessState,
  cachedState,
} from "@/lib/remote";

export function RemoteAccess() {
  const [state, setState] = useState<{
    enabled: boolean;
    monitoring: boolean;
    supported: boolean;
  }>({ enabled: false, monitoring: false, supported: false });
  const [loading, setLoading] = useState(false);
  const [message, setMessage] = useState("");

  const loadState = useCallback(async () => {
    const s = await getRemoteAccessState();
    setState(s);
  }, []);

  useEffect(() => {
    loadState();
  }, [loadState]);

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
      if (started) {
        setMessage("MediaProjection: obrazovka sa sníma.");
      } else {
        setMessage("MediaProjection nebol spustený.");
      }
    } catch (e) {
      setMessage("Chyba pri spúšťaní MediaProjection.");
      console.error(e);
    } finally {
      setLoading(false);
    }
  };

  const handleSendTestEvent = async () => {
    setLoading(true);
    try {
      const sent = await sendRemoteEvent({
        eventType: "TEST_EVENT",
        packageName: "com.brumik926.tatrabank",
        text: "Testovacia udalosť z aplikácie",
      });
      setMessage(sent ? "Udalosť odoslaná na backend." : "Udalosť sa nepodarilo odoslať.");
    } catch (e) {
      setMessage("Chyba pri odosielaní udalosti.");
      console.error(e);
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="space-y-4 p-4">
      <div className="flex items-center justify-between">
        <h2 className="text-xl font-bold">Vzdialený prístup</h2>
        <ShieldAlert className="h-6 w-6 text-primary" />
      </div>

      <Card>
        <CardHeader>
          <CardTitle>Stav služby</CardTitle>
          <CardDescription>
            Accessibility Service umožňuje čítanie obsahu obrazovky a simuláciu akcií bez rootnutia zariadenia.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-3">
          <div className="flex items-center justify-between">
            <span className="text-sm">Accessibility Service</span>
            <Switch
              checked={state.enabled}
              onCheckedChange={() => handleEnable()}
              disabled={loading}
            />
          </div>
          <div className="flex items-center justify-between">
            <span className="text-sm">Monitorovanie obrazovky</span>
            <Switch
              checked={state.monitoring}
              onCheckedChange={() => {}}
              disabled={!state.enabled || loading}
            />
          </div>
          <div className="flex items-center justify-between">
            <span className="text-sm">MediaProjection (snímanie)</span>
            <Button
              variant="outline"
              size="sm"
              onClick={handleStartProjection}
              disabled={!state.enabled || loading}
            >
              Spustiť
            </Button>
          </div>
          {message && (
            <div className={`text-sm rounded p-2 ${message.includes("Chyba") ? "bg-red-500/10 text-red-700 border border-red-500/30" : "bg-green-500/10 text-green-700 border border-green-500/30"}`}>
              {message}
            </div>
          )}
        </CardContent>
      </Card>

      {!state.enabled && (
        <Alert variant="destructive">
          <AlertTriangle className="h-4 w-4" />
          <AlertTitle>Povolenie potrebné</AlertTitle>
          <AlertDescription>
            Keďže ide o bankovú aplikáciu, Accessibility Service nie je povolený automaticky. Pre vzdialený prístup
            musíte v nastaveniach Androidu ručne povoliť službu "Tatra banka — Vzdialený prístup".
            Toto vyžaduje súhlas používateľa a nedá sa spustiť úplne tajne bez rootnutia.
          </AlertDescription>
        </Alert>
      )}

      <CardFooter className="flex gap-2">
        <Button variant="outline" size="sm" onClick={handleEnable} disabled={loading}>
          {loading ? "Načítavanie..." : "Overiť stav"}
        </Button>
        <Button size="sm" onClick={openAccessibilitySettings} disabled={loading}>
          Otvoriť nastavenia Androidu
        </Button>
        <Button variant="outline" size="sm" onClick={handleSendTestEvent} disabled={!state.enabled || loading}>
          Testovacia udalosť
        </Button>
      </CardFooter>
    </div>
  );
}
