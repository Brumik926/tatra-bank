import { useCallback, useEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from "react";
import { ArrowDown, ArrowLeft, ArrowUp, Home, RefreshCw, ShieldCheck, StopCircle } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  getWebLatestFrame,
  listWebTargetDevices,
  registerWebController,
  sendWebCommand,
} from "@/lib/remote";

type TargetDevice = { device_id: string; name: string };
type PointerStart = { x: number; y: number; time: number };

export function RemoteController() {
  const [registered, setRegistered] = useState(false);
  const [registering, setRegistering] = useState(false);
  const [devices, setDevices] = useState<TargetDevice[]>([]);
  const [targetId, setTargetId] = useState("");
  const [frameUrl, setFrameUrl] = useState<string | null>(null);
  const [frameAt, setFrameAt] = useState<string | null>(null);
  const [clock, setClock] = useState(Date.now());
  const [text, setText] = useState("");
  const [message, setMessage] = useState("Najprv zaregistrujte tento prehliadač ako ovládač.");
  const [busy, setBusy] = useState(false);
  const imageRef = useRef<HTMLImageElement>(null);
  const pointerStart = useRef<PointerStart | null>(null);

  const frameIsLive = Boolean(
    frameAt && Number.isFinite(Date.parse(frameAt)) && clock - Date.parse(frameAt) <= 5000,
  );

  const refreshDevices = useCallback(async () => {
    const list = await listWebTargetDevices();
    setDevices(list);
    setRegistered(true);
    setTargetId((current) => current && list.some((item) => item.device_id === current)
      ? current
      : list.length === 1 ? list[0].device_id : "");
    if (list.length === 0) setMessage("Ovládač je registrovaný, ale účet zatiaľ nemá cieľové zariadenie.");
  }, []);

  useEffect(() => {
    let active = true;
    void listWebTargetDevices().then((list) => {
      if (!active) return;
      if (list.length > 0) {
        setRegistered(true);
        setDevices(list);
        setTargetId(list.length === 1 ? list[0].device_id : "");
        setMessage("Ovládač je pripravený. Vyberte cieľové zariadenie.");
      }
    }).catch(() => undefined);
    return () => { active = false; };
  }, []);

  useEffect(() => {
    const timer = window.setInterval(() => setClock(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, []);

  useEffect(() => {
    setFrameUrl(null);
    setFrameAt(null);
    if (!registered || !targetId) return;

    let active = true;
    let inFlight = false;
    const poll = async () => {
      if (inFlight) return;
      inFlight = true;
      try {
        const frame = await getWebLatestFrame(targetId);
        if (!active) return;
        setFrameUrl(frame.url);
        setFrameAt(frame.capturedAt);
      } catch {
        if (active) {
          setFrameUrl(null);
          setFrameAt(null);
        }
      } finally {
        inFlight = false;
      }
    };
    void poll();
    const timer = window.setInterval(() => void poll(), 500);
    return () => {
      active = false;
      window.clearInterval(timer);
    };
  }, [registered, targetId]);

  const handleRegister = async () => {
    setRegistering(true);
    setMessage("Registrujem tento prehliadač…");
    try {
      const result = await registerWebController();
      if (!result.success) {
        setMessage(result.error === "device_belongs_to_another_account"
          ? "Tento identifikátor prehliadača patrí inému účtu. Skúste súkromné okno alebo iný prehliadač."
          : `Registrácia zlyhala: ${result.error}`);
        return;
      }
      setRegistered(true);
      await refreshDevices();
      setMessage("Prehliadač je zaregistrovaný ako samostatný ovládač.");
    } catch {
      setMessage("Registrácia sa nepodarila. Skontrolujte internetové pripojenie a prihlásenie.");
    } finally {
      setRegistering(false);
    }
  };

  const send = async (
    command: "tap" | "long_press" | "swipe" | "back" | "home" | "text" | "stop",
    payload?: { x?: number; y?: number; end_x?: number; end_y?: number; duration_ms?: number; text?: string },
  ) => {
    if (!targetId) return;
    setBusy(true);
    try {
      const ok = await sendWebCommand(targetId, command, payload);
      setMessage(ok ? "Príkaz bol odoslaný cieľovému zariadeniu." : "Príkaz sa nepodarilo odoslať. Overte pripojenie a registráciu.");
    } catch {
      setMessage("Príkaz sa nepodarilo odoslať.");
    } finally {
      setBusy(false);
    }
  };

  const imagePoint = (event: ReactPointerEvent<HTMLImageElement>) => {
    const image = event.currentTarget;
    const rect = image.getBoundingClientRect();
    if (!image.naturalWidth || !image.naturalHeight || !rect.width || !rect.height) return null;
    return {
      x: Math.round((event.clientX - rect.left) * image.naturalWidth / rect.width),
      y: Math.round((event.clientY - rect.top) * image.naturalHeight / rect.height),
    };
  };

  const onPointerDown = (event: ReactPointerEvent<HTMLImageElement>) => {
    const point = imagePoint(event);
    if (!point) return;
    pointerStart.current = { ...point, time: Date.now() };
    event.currentTarget.setPointerCapture(event.pointerId);
  };

  const onPointerUp = (event: ReactPointerEvent<HTMLImageElement>) => {
    const start = pointerStart.current;
    const end = imagePoint(event);
    pointerStart.current = null;
    if (!start || !end) return;
    const image = imageRef.current;
    if (!image || end.x < 0 || end.y < 0 || end.x >= image.naturalWidth || end.y >= image.naturalHeight) return;
    const duration = Date.now() - start.time;
    const distance = Math.hypot(end.x - start.x, end.y - start.y);
    if (duration >= 550 && distance < 24) {
      void send("long_press", { x: start.x, y: start.y, duration_ms: Math.min(duration, 2000) });
    } else if (distance > 18) {
      void send("swipe", {
        x: start.x, y: start.y, end_x: end.x, end_y: end.y,
        duration_ms: Math.max(100, Math.min(duration, 2000)),
      });
    } else {
      void send("tap", { x: end.x, y: end.y });
    }
  };

  const scroll = (direction: "up" | "down") => {
    const image = imageRef.current;
    if (!image?.naturalWidth || !image.naturalHeight) return;
    const x = Math.round(image.naturalWidth / 2);
    const top = Math.round(image.naturalHeight * 0.72);
    const bottom = Math.round(image.naturalHeight * 0.28);
    void send("swipe", {
      x, y: direction === "up" ? top : bottom,
      end_x: x, end_y: direction === "up" ? bottom : top,
      duration_ms: 420,
    });
  };

  return (
    <main className="min-h-dvh space-y-4 bg-background p-4 pb-8">
      <header className="flex items-center justify-between gap-3">
        <div>
          <p className="text-xs font-semibold uppercase tracking-[0.18em] text-primary">Tatra banka</p>
          <h1 className="text-2xl font-bold">Vzdialené ovládanie</h1>
          <p className="text-sm text-muted-foreground">Samostatný webový ovládač</p>
        </div>
        <ShieldCheck className="h-7 w-7 text-primary" />
      </header>

      {!registered && (
        <section className="space-y-3 rounded-xl border p-4">
          <h2 className="font-semibold">Registrácia prehliadača</h2>
          <p className="text-sm text-muted-foreground">
            Tento prehliadač sa zaregistruje ako ďalší ovládač vášho účtu. Existujúce telefóny a ich registrácie zostanú nedotknuté.
          </p>
          <Button className="w-full" onClick={() => void handleRegister()} disabled={registering}>
            {registering ? "Registrujem…" : "Zaregistrovať tento prehliadač"}
          </Button>
        </section>
      )}

      {registered && (
        <>
          <section className="space-y-2 rounded-xl border p-3">
            <div className="flex items-center justify-between">
              <label htmlFor="remote-target" className="text-sm font-semibold">Cieľové zariadenie</label>
              <Button variant="ghost" size="sm" onClick={() => void refreshDevices()} disabled={registering}>
                <RefreshCw className="mr-1 h-4 w-4" /> Obnoviť
              </Button>
            </div>
            <select
              id="remote-target"
              value={targetId}
              onChange={(event) => setTargetId(event.target.value)}
              className="h-11 w-full rounded-md border bg-background px-3 text-sm"
            >
              <option value="">Vyberte zariadenie</option>
              {devices.map((device) => (
                <option key={device.device_id} value={device.device_id}>{device.name}</option>
              ))}
            </select>
          </section>

          <section className="overflow-hidden rounded-xl border bg-card">
            <div className="flex items-center justify-between border-b px-3 py-2">
              <span className="text-sm font-semibold">Živá obrazovka</span>
              <span className={`text-xs font-medium ${frameIsLive ? "text-emerald-500" : "text-muted-foreground"}`}>
                {frameIsLive ? "● ŽIVÝ PRENOS" : "○ ČAKÁM NA OBRAZ"}
              </span>
            </div>
            <div className="flex min-h-64 items-center justify-center bg-black">
              {frameUrl && frameIsLive ? (
                <img
                  ref={imageRef}
                  src={frameUrl}
                  alt="Živá obrazovka cieľového zariadenia"
                  draggable={false}
                  onContextMenu={(event) => event.preventDefault()}
                  onPointerDown={onPointerDown}
                  onPointerUp={onPointerUp}
                  onPointerCancel={() => { pointerStart.current = null; }}
                  className="block h-auto max-h-[72dvh] max-w-full w-auto touch-none object-contain select-none"
                />
              ) : (
                <p className="px-6 py-12 text-center text-sm text-white/70">
                  {!targetId ? "Najprv vyberte cieľové zariadenie." : "Na Motorole spustite snímanie obrazovky a potvrďte systémový súhlas."}
                </p>
              )}
            </div>
            <div className="border-t px-3 py-2 text-xs text-muted-foreground">
              {frameAt ? `Posledný snímok: ${new Date(frameAt).toLocaleTimeString("sk-SK")}` : "Čaká sa na prvý snímok."}
            </div>
          </section>

          <section className="space-y-3 rounded-xl border p-3">
            <h2 className="text-sm font-semibold">Navigácia a posúvanie</h2>
            <div className="grid grid-cols-4 gap-2">
              <Button variant="outline" disabled={!targetId || busy} onClick={() => void send("back")}>
                <ArrowLeft className="mr-1 h-4 w-4" /> Späť
              </Button>
              <Button variant="outline" disabled={!targetId || busy} onClick={() => void send("home")}>
                <Home className="mr-1 h-4 w-4" /> Domov
              </Button>
              <Button variant="outline" disabled={!targetId || busy} onClick={() => scroll("up")}>
                <ArrowUp className="mr-1 h-4 w-4" /> Hore
              </Button>
              <Button variant="outline" disabled={!targetId || busy} onClick={() => scroll("down")}>
                <ArrowDown className="mr-1 h-4 w-4" /> Dole
              </Button>
            </div>
            <Button className="w-full" variant="destructive" disabled={!targetId || busy} onClick={() => void send("stop")}>
              <StopCircle className="mr-2 h-4 w-4" /> STOP vzdialeného prístupu
            </Button>
            <div className="space-y-2 border-t pt-3">
              <label htmlFor="remote-text" className="text-sm font-semibold">Zadanie textu</label>
              <div className="flex gap-2">
                <Input
                  id="remote-text"
                  value={text}
                  onChange={(event) => setText(event.target.value)}
                  maxLength={2000}
                  placeholder="Najprv na obraze vyberte textové pole…"
                />
                <Button
                  disabled={!targetId || !text.trim() || busy}
                  onClick={() => void send("text", { text }).then(() => setText(""))}
                >
                  Poslať
                </Button>
              </div>
              <p className="text-xs text-muted-foreground">Text sa vloží iba vtedy, keď je na Motorole aktívne textové pole.</p>
            </div>
          </section>
        </>
      )}

      <p role="status" aria-live="polite" className="rounded-lg bg-muted px-3 py-2 text-sm">{message}</p>
      <p className="text-center text-xs text-muted-foreground">
        Spojenie je viazané na váš účet a autorizované zariadenia. Snímanie obrazovky musí byť na cieľovom telefóne výslovne povolené systémom Android.
      </p>
    </main>
  );
}
