import { useState, useEffect, useCallback } from "react";
import { ChevronDown } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Switch } from "@/components/ui/switch";
import { Card, CardContent, CardDescription, CardFooter, CardHeader, CardTitle } from "@/components/ui/card";
import {
  isAccessibilityEnabled,
  openAccessibilitySettings,
  startMediaProjection,
  stopMediaProjection,
  getRemoteAccessState,
  registerDevice,
  createTargetShareCode,
} from "@/lib/remote";

export function RemoteAccess() {
  const [state, setState] = useState<{ enabled: boolean; monitoring: boolean; supported: boolean }>({ enabled: false, monitoring: false, supported: false });
  const [loading, setLoading] = useState(false);
  const [message, setMessage] = useState("");
  const [shareCode, setShareCode] = useState("");

  const loadState = useCallback(async () => {
    const s = await getRemoteAccessState();
    setState(s);
  }, []);

  useEffect(() => {
    void loadState();
  }, [loadState]);

  const handleEnable = async () => {
    setLoading(true);
    try {
      const registration = await registerDevice("target", "Môj cieľ");
      if (!registration.success) {
        setMessage(registration.error ?? "Registrácia zlyhala.");
        return;
      }
      const enabled = await isAccessibilityEnabled();
      if (!enabled) {
        await openAccessibilitySettings();
        setMessage("Povolte službu 'Vzdialený prístup' v nastaveniach Androidu.");
      } else {
        void loadState();
        setMessage("Zariadenie je zaregistrované a služba prístupnosti je aktívna.");
      }
    } catch (e) {
      setMessage("Chyba pri overovaní prístupnosti.");
      console.error(e);
    } finally {
      setLoading(false);
    }
  };

  const handleCreateShareCode = async () => {
    setLoading(true);
    setShareCode("");
    try {
      const result = await createTargetShareCode();
      if (result.code) {
        setShareCode(result.code);
        setMessage("Párovací kód je platný 15 minút. Zadajte ho vo webovom ovládači.");
      } else {
        setMessage(result.error ?? "Párovací kód sa nepodarilo vytvoriť.");
      }
    } finally {
      setLoading(false);
    }
  };

  const handleStartProjection = async () => {
    setLoading(true);
    try {
      const started = await startMediaProjection();
      setMessage(started ? "Snímanie obrazovky je aktívne." : "MediaProjection nebol spustený.");
    } catch (e) {
      setMessage("Chyba pri spúšťaní MediaProjection.");
      console.error(e);
    } finally {
      setLoading(false);
    }
  };

  const handleStopProjection = async () => {
    setLoading(true);
    try {
      const stopped = await stopMediaProjection();
      setMessage(stopped ? "Snímanie obrazovky bolo zastavené." : "Snímanie obrazovky nebolo aktívne.");
    } catch (e) {
      setMessage("Chyba pri zastavovaní MediaProjection.");
      console.error(e);
    } finally {
      setLoading(false);
    }
  };

  return (
    <details className="group rounded-xl border bg-card p-4">
      <summary className="flex cursor-pointer list-none items-center justify-between gap-3 [&::-webkit-details-marker]:hidden">
        <div>
          <h2 className="text-lg font-bold">Vzdialený prístup</h2>
          <p className="text-sm text-muted-foreground">Párovanie a ovládanie ďalšieho zariadenia</p>
        </div>
        <ChevronDown className="h-5 w-5 shrink-0 text-muted-foreground transition-transform group-open:rotate-180" />
      </summary>
      <div className="mt-4 space-y-4">
      <Card>
        <CardHeader>
          <CardTitle>Zdieľanie zariadenia</CardTitle>
          <CardDescription>Vytvorte jednorazový kód a zadajte ho vo webovom ovládači na telefóne, ktorý má získať prístup. Kód platí 15 minút.</CardDescription>
        </CardHeader>
        <CardContent className="space-y-3">
          <Button onClick={handleCreateShareCode} disabled={loading}>Vytvoriť párovací kód</Button>
          {shareCode && <div className="rounded-lg border bg-muted p-4 text-center text-3xl font-bold tracking-[0.3em]">{shareCode}</div>}
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Cieľové zariadenie</CardTitle>
          <CardDescription>Službu prístupnosti povoľte v Androide raz. Snímanie obrazovky spustite a potvrďte systémový súhlas; potom môže bežať na pozadí.</CardDescription>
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
            <span className="text-sm">Snímanie obrazovky</span>
            <Button variant="outline" size="sm" onClick={handleStartProjection} disabled={loading}>Spustiť</Button>
            <Button variant="destructive" size="sm" onClick={handleStopProjection} disabled={loading}>Zastaviť</Button>
          </div>
          {message && (
            <div className={`rounded border p-2 text-sm ${message.includes("chybu") || message.includes("nepodarilo") ? "border-red-500/30 bg-red-500/10 text-red-700" : "border-green-500/30 bg-green-500/10 text-green-700"}`}>{message}</div>
          )}
        </CardContent>
        <CardFooter className="flex gap-2">
          <Button variant="outline" size="sm" onClick={handleEnable} disabled={loading}>
            {loading ? "Načítavanie..." : "Zaregistrovať a overiť"}
          </Button>
          <Button size="sm" onClick={openAccessibilitySettings} disabled={loading}>Otvoriť nastavenia Androidu</Button>
        </CardFooter>
      </Card>
      </div>
    </details>
  );
}
