import { useCallback, useEffect, useRef, useState } from "react";
import { Cpu, MousePointer2, RefreshCw, ShieldAlert } from "lucide-react";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  Card,
  CardContent,
  CardDescription,
  CardFooter,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import {
  getLatestFrame,
  getRemoteAccessState,
  isAccessibilityEnabled,
  listRegisteredDevices,
  listRegisteredDevicesResult,
  listTargetDevices,
  openAccessibilitySettings,
  registerDevice,
  revokeDevice,
  sendCommand,
  startMediaProjection,
  stopMediaProjection,
  subscribeToEvents,
} from "@/lib/remote";

type Role = "target" | "controller";

function registrationErrorMessage(error: string, status?: number): string {
  const messages: Record<string, string> = {
    not_authenticated:
      "Prihlasovacia relácia sa nenašla alebo vypršala. Zatvorte a znovu otvorte aplikáciu; účet ani údaje nemažte.",
    user_unauthorized:
      "Server odmietol overiť existujúce prihlásenie. Skontrolujte internetové pripojenie a skúste to znova.",
    remote_backend_unavailable:
      "Registračný server nie je dostupný. Skontrolujte internetové pripojenie.",
    device_belongs_to_another_account: "Toto zariadenie je už priradené k inému účtu.",
    invalid_device_id: "Telefón neposkytol platné identifikačné číslo zariadenia.",
    device_lookup_failed: "Server nedokázal načítať registráciu zariadenia.",
    device_registration_failed: "Server nedokázal zaregistrovať zariadenie.",
    token_storage_failed:
      "Server zariadenie prijal, ale telefón nedokázal bezpečne uložiť jeho prístupový token.",
    plugin_not_available:
      "V aplikácii chýba natívna podpora vzdialeného prístupu. Je potrebné opraviť zostavenie aplikácie.",
    invalid_server_response: "Registračný server vrátil neplatnú odpoveď.",
    registration_response_incomplete: "Registračný server nepotvrdil úplnú registráciu.",
    device_id_unavailable: "Nepodarilo sa získať identifikátor tohto telefónu.",
    remote_request_failed: "Registračný server požiadavku odmietol.",
  };
  return (
    (messages[error] ?? "Registrácia zlyhala: " + error) +
    (status ? " Kód HTTP: " + status + "." : "")
  );
}

type RemoteEvent = {
  event_type: string;
  package_name: string | null;
  text: string | null;
  created_at: string;
};

export function RemoteAccess() {
  const [state, setState] = useState({
    enabled: false,
    monitoring: false,
    supported: false,
  });
  const [loading, setLoading] = useState(false);
  const [message, setMessage] = useState("");
  const [role, setRole] = useState<Role>("target");
  const [targetDeviceId, setTargetDeviceId] = useState("");
  const [targetDevices, setTargetDevices] = useState<{ device_id: string; name: string }[]>([]);
  const [registeredDevices, setRegisteredDevices] = useState<
    { device_id: string; name: string; role: Role; last_seen?: string | null }[]
  >([]);
  const [deviceListError, setDeviceListError] = useState("");
  const [refreshingDevices, setRefreshingDevices] = useState(false);
  const [events, setEvents] = useState<RemoteEvent[]>([]);
  const [frameUrl, setFrameUrl] = useState<string | null>(null);
  const [frameTimestamp, setFrameTimestamp] = useState<string | null>(null);
  const [frameCheckTime, setFrameCheckTime] = useState(() => Date.now());
  const [textDraft, setTextDraft] = useState("");
  const pointerStart = useRef<{ x: number; y: number; time: number } | null>(null);

  const frameIsLive =
    frameTimestamp !== null &&
    Number.isFinite(Date.parse(frameTimestamp)) &&
    frameCheckTime - Date.parse(frameTimestamp) <= 5000;

  const loadState = useCallback(async () => {
    const currentState = await getRemoteAccessState();
    setState(currentState);
  }, []);

  useEffect(() => {
    void loadState();
    const timer = window.setInterval(() => void loadState(), 3000);
    return () => window.clearInterval(timer);
  }, [loadState]);

  const refreshDevices = useCallback(async () => {
    setRefreshingDevices(true);
    setDeviceListError("");
    try {
      const [registeredResult, targets] = await Promise.all([
        listRegisteredDevicesResult(),
        listTargetDevices(),
      ]);
      setTargetDevices(targets);
      setRegisteredDevices(registeredResult.devices);
      if (registeredResult.error) {
        const labels: Record<string, string> = {
          controller_credentials_missing:
            "V tomto telefóne chýba token ovládača. Skontrolujte registráciu ovládača.",
          controller_unauthorized: "Server odmietol token ovládača (HTTP 401).",
          user_unauthorized: "Prihlásenie k účtu už nie je platné (HTTP 401).",
          remote_backend_unavailable: "Server vzdialeného prístupu nie je dostupný.",
          device_list_failed: "Server nedokázal načítať zoznam zariadení.",
        };
        setDeviceListError(
          labels[registeredResult.error] ??
            `Chyba načítania: ${registeredResult.error}${registeredResult.httpStatus ? ` (HTTP ${registeredResult.httpStatus})` : ""}`,
        );
      } else if (registeredResult.devices.length === 0) {
        setDeviceListError(
          "Server odpovedal úspešne, ale pre tento účet nevrátil žiadne zariadenia.",
        );
      }
    } catch (error) {
      console.error("[RemoteAccess] Obnovenie zariadení zlyhalo.", error);
      setDeviceListError("Nepodarilo sa obnoviť zoznam zariadení.");
    } finally {
      setRefreshingDevices(false);
    }
  }, []);

  useEffect(() => {
    if (role !== "controller") return;
    void refreshDevices();
  }, [role, refreshDevices]);

  useEffect(() => {
    if (role !== "controller" || !targetDeviceId) return;
    return subscribeToEvents(targetDeviceId, (event) => {
      setEvents((previous) => [event, ...previous].slice(0, 50));
    });
  }, [targetDeviceId, role]);

  useEffect(() => {
    setFrameUrl(null);
    setFrameTimestamp(null);
    setEvents([]);
    if (role !== "controller" || !targetDeviceId) return;

    let active = true;
    let requestInFlight = false;
    const freshnessTimer = window.setInterval(() => setFrameCheckTime(Date.now()), 1000);
    const pollFrame = async () => {
      if (requestInFlight) return;
      requestInFlight = true;
      try {
        const frame = await getLatestFrame(targetDeviceId);
        if (!active) return;
        setFrameUrl(frame.url);
        setFrameTimestamp(frame.capturedAt);
      } catch {
        if (active) setFrameUrl(null);
      } finally {
        requestInFlight = false;
      }
    };

    void pollFrame();
    const timer = window.setInterval(() => void pollFrame(), 750);
    return () => {
      active = false;
      window.clearInterval(timer);
      window.clearInterval(freshnessTimer);
    };
  }, [targetDeviceId, role]);

  const handleEnable = async () => {
    setLoading(true);
    try {
      const registration = await registerDevice("target", "Môj cieľ");
      if (!registration.success) {
        setMessage(registrationErrorMessage(registration.error, registration.httpStatus));
        return;
      }

      const enabled = await isAccessibilityEnabled();
      if (!enabled) {
        await openAccessibilitySettings();
        setMessage(
          "Zariadenie je zaregistrované. Povoľte službu Vzdialený prístup v nastaveniach Androidu.",
        );
      } else {
        await loadState();
        setMessage("Zariadenie je zaregistrované a služba prístupnosti je aktívna.");
      }
    } catch (error) {
      console.error(error);
      setMessage("Chyba pri registrácii alebo overovaní prístupnosti.");
    } finally {
      setLoading(false);
    }
  };

  const handleRegisterController = async () => {
    setLoading(true);
    try {
      const registration = await registerDevice("controller", "Môj ovládač");
      setMessage(
        registration.success
          ? "Ovládacie zariadenie je zaregistrované."
          : registrationErrorMessage(registration.error, registration.httpStatus),
      );
      if (registration.success) {
        setTargetDevices(await listTargetDevices());
        setRegisteredDevices(await listRegisteredDevices());
      }
    } catch (error) {
      console.error(error);
      setMessage("Registrácia ovládača zlyhala.");
    } finally {
      setLoading(false);
    }
  };

  const handleStartProjection = async () => {
    setLoading(true);
    try {
      const registration = await registerDevice("target", "Môj cieľ");
      if (!registration.success) {
        setMessage(registrationErrorMessage(registration.error, registration.httpStatus));
        return;
      }

      const started = await startMediaProjection();
      setMessage(
        started
          ? "Snímanie obrazovky je aktívne. Android zobrazuje trvalé upozornenie a prenos môžete kedykoľvek zastaviť."
          : "Súhlas so snímaním nebol udelený alebo sa službu nepodarilo spustiť.",
      );
    } catch (error) {
      console.error(error);
      setMessage("Chyba pri otváraní systémového súhlasu.");
    } finally {
      setLoading(false);
    }
  };

  const handleStopProjection = async () => {
    setLoading(true);
    try {
      const stopped = await stopMediaProjection();
      setMessage(
        stopped ? "Snímanie obrazovky bolo zastavené." : "Snímanie obrazovky nebolo aktívne.",
      );
    } catch (error) {
      console.error(error);
      setMessage("Snímanie obrazovky sa nepodarilo zastaviť.");
    } finally {
      setLoading(false);
    }
  };

  const handleRevokeDevice = async (deviceId: string) => {
    setLoading(true);
    try {
      const revoked = await revokeDevice(deviceId);
      if (revoked) {
        if (targetDeviceId === deviceId) {
          setTargetDeviceId("");
          setEvents([]);
        }
        setTargetDevices(await listTargetDevices());
        setRegisteredDevices(await listRegisteredDevices());
        setMessage("Autorizácia zariadenia bola zrušená.");
      } else {
        setMessage("Autorizáciu zariadenia sa nepodarilo zrušiť.");
      }
    } catch (error) {
      console.error(error);
      setMessage("Zrušenie autorizácie zlyhalo.");
    } finally {
      setLoading(false);
    }
  };

  const handleSendTap = async (x: number, y: number) => {
    if (!targetDeviceId) return;
    const sent = await sendCommand(targetDeviceId, "tap", { x, y });
    setMessage(sent ? `Poslaný klik na (${x}, ${y}).` : "Príkaz sa nepodarilo odoslať.");
  };

  const handleSendGesture = async (
    command: "long_press" | "swipe",
    payload: Record<string, number>,
  ) => {
    if (!targetDeviceId) return;
    const sent = await sendCommand(targetDeviceId, command, payload);
    setMessage(
      sent
        ? command === "long_press"
          ? "Dlhé podržanie bolo odoslané."
          : "Potiahnutie bolo odoslané."
        : "Príkaz sa nepodarilo odoslať.",
    );
  };

  const handleSendNavigation = async (command: "back" | "home") => {
    if (!targetDeviceId) return;
    const sent = await sendCommand(targetDeviceId, command);
    setMessage(
      sent
        ? command === "back"
          ? "Príkaz Späť bol odoslaný."
          : "Príkaz Domov bol odoslaný."
        : "Príkaz sa nepodarilo odoslať.",
    );
  };

  const handleSendText = async (text: string) => {
    if (!targetDeviceId) return;
    const sent = await sendCommand(targetDeviceId, "text", { text });
    setMessage(sent ? "Text bol odoslaný." : "Text sa nepodarilo odoslať.");
  };

  const handleSendStop = async () => {
    if (!targetDeviceId) return;
    const sent = await sendCommand(targetDeviceId, "stop");
    setMessage(sent ? "Príkaz STOP bol odoslaný." : "Príkaz STOP sa nepodarilo odoslať.");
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
          <CardDescription>Vyberte, či toto zariadenie bude cieľ alebo ovládač.</CardDescription>
        </CardHeader>
        <CardContent className="space-y-3">
          <Select value={role} onValueChange={(value) => setRole(value as Role)}>
            <SelectTrigger className="w-full">
              <SelectValue placeholder="Vyberte režim" />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="target">
                <Cpu className="mr-2 h-4 w-4" />
                Cieľ – ovládané zariadenie
              </SelectItem>
              <SelectItem value="controller">
                <MousePointer2 className="mr-2 h-4 w-4" />
                Ovládač – posiela príkazy
              </SelectItem>
            </SelectContent>
          </Select>
        </CardContent>
      </Card>

      {role === "target" && (
        <Card>
          <CardHeader>
            <CardTitle>Cieľové zariadenie</CardTitle>
            <CardDescription>
              Službu prístupnosti povoľte v Androide raz. Snímanie obrazovky spustite a potvrďte
              systémový súhlas; potom môže bežať na pozadí s trvalým oznámením, kým ho nezastavíte
              vy alebo Android. Po ukončení relácie bude potrebné nové potvrdenie.
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-3">
            <div className="flex items-center justify-between">
              <span className="text-sm">Accessibility Service</span>
              <Switch
                checked={state.enabled}
                onCheckedChange={(checked) => {
                  if (checked) {
                    void handleEnable();
                  } else {
                    void openAccessibilitySettings();
                    setMessage("Službu vypnite v nastaveniach prístupnosti Androidu.");
                  }
                }}
                disabled={loading}
              />
            </div>
            <div className="flex items-center justify-between text-sm">
              <span>Zber udalostí cez prístupnosť</span>
              <span>{state.monitoring ? "Aktívny" : "Neaktívny"}</span>
            </div>
            <div className="flex items-center justify-between">
              <span className="text-sm">Snímanie obrazovky</span>
              <div className="flex gap-2">
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => void handleStartProjection()}
                  disabled={loading}
                >
                  Spustiť snímanie
                </Button>
                <Button
                  variant="destructive"
                  size="sm"
                  onClick={() => void handleStopProjection()}
                  disabled={loading}
                >
                  Zastaviť
                </Button>
              </div>
            </div>
            {message && (
              <div
                className={`rounded border p-2 text-sm ${
                  message.includes("zlyhala") || message.includes("nepodarilo")
                    ? "border-red-500/30 bg-red-500/10 text-red-700"
                    : "border-green-500/30 bg-green-500/10 text-green-700"
                }`}
              >
                {message}
              </div>
            )}
          </CardContent>
          <CardFooter className="flex gap-2">
            <Button
              variant="outline"
              size="sm"
              onClick={() => void handleEnable()}
              disabled={loading}
            >
              {loading ? "Načítavanie..." : "Zaregistrovať a overiť"}
            </Button>
            <Button size="sm" onClick={() => void openAccessibilitySettings()} disabled={loading}>
              Nastavenia Androidu
            </Button>
          </CardFooter>
        </Card>
      )}

      {role === "controller" && (
        <Card>
          <CardHeader>
            <CardTitle>Ovládacie zariadenie</CardTitle>
            <CardDescription>
              Zaregistrujte toto zariadenie a vyberte cieľ, ktorý patrí k vášmu účtu.
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-3">
            <Button
              variant="outline"
              onClick={() => void handleRegisterController()}
              disabled={loading}
            >
              Zaregistrovať ovládač
            </Button>
            <Button
              variant="outline"
              size="sm"
              onClick={() => void refreshDevices()}
              disabled={refreshingDevices || loading}
            >
              <RefreshCw className={`mr-2 h-4 w-4 ${refreshingDevices ? "animate-spin" : ""}`} />
              {refreshingDevices ? "Obnovujem..." : "Obnoviť zariadenia"}
            </Button>
            {deviceListError && (
              <Alert variant="destructive">
                <AlertDescription>{deviceListError}</AlertDescription>
              </Alert>
            )}
            <Select value={targetDeviceId} onValueChange={setTargetDeviceId}>
              <SelectTrigger className="w-full">
                <SelectValue placeholder="Vyberte cieľové zariadenie" />
              </SelectTrigger>
              <SelectContent>
                {targetDevices.map((device) => (
                  <SelectItem key={device.device_id} value={device.device_id}>
                    {device.name} ({device.device_id.slice(0, 8)}…)
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>

            <div className="space-y-2 border-t pt-3">
              <p className="text-sm font-semibold">Autorizované zariadenia</p>
              {registeredDevices.length === 0 ? (
                <p className="text-xs text-muted-foreground">
                  Zatiaľ nie sú zaregistrované žiadne zariadenia.
                </p>
              ) : (
                registeredDevices.map((device) => (
                  <div
                    key={device.device_id}
                    className="flex items-center justify-between gap-2 rounded border p-2"
                  >
                    <div className="min-w-0">
                      <p className="truncate text-sm">{device.name}</p>
                      <p className="text-xs text-muted-foreground">
                        {device.role === "target" ? "Cieľové zariadenie" : "Ovládacie zariadenie"}
                      </p>
                    </div>
                    <Button
                      variant="destructive"
                      size="sm"
                      onClick={() => void handleRevokeDevice(device.device_id)}
                      disabled={loading}
                    >
                      Odobrať
                    </Button>
                  </div>
                ))
              )}
            </div>

            {!targetDeviceId && (
              <Alert>
                <AlertDescription>Najprv vyberte cieľové zariadenie.</AlertDescription>
              </Alert>
            )}

            {targetDeviceId && (
              <div className="space-y-2">
                <div className="space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <p className="text-sm font-semibold">Obrazovka cieľového zariadenia</p>
                    <span
                      className={`text-xs font-medium ${frameIsLive ? "text-green-600" : "text-muted-foreground"}`}
                      aria-live="polite"
                    >
                      {frameIsLive ? "Živý prenos" : "Čaká sa na obraz"}
                    </span>
                  </div>
                  {frameUrl ? (
                    <img
                      src={frameUrl}
                      alt="Aktuálny snímok obrazovky cieľového zariadenia"
                      className="max-h-[480px] w-full cursor-crosshair rounded border bg-black object-contain"
                      title="Ťuknutie: krátke stlačenie • Podržanie: aspoň 550 ms • Potiahnutie: posuňte prst alebo kurzor"
                      style={{ touchAction: "none" }}
                      onPointerDown={(event) => {
                        const image = event.currentTarget;
                        const rect = image.getBoundingClientRect();
                        const scale = Math.min(
                          rect.width / image.naturalWidth,
                          rect.height / image.naturalHeight,
                        );
                        const offsetX = (rect.width - image.naturalWidth * scale) / 2;
                        const offsetY = (rect.height - image.naturalHeight * scale) / 2;
                        const x = Math.round((event.clientX - rect.left - offsetX) / scale);
                        const y = Math.round((event.clientY - rect.top - offsetY) / scale);
                        pointerStart.current =
                          x >= 0 && y >= 0 && x < image.naturalWidth && y < image.naturalHeight
                            ? { x, y, time: Date.now() }
                            : null;
                        image.setPointerCapture(event.pointerId);
                      }}
                      onPointerUp={(event) => {
                        const start = pointerStart.current;
                        pointerStart.current = null;
                        if (!start) return;
                        const image = event.currentTarget;
                        const rect = image.getBoundingClientRect();
                        const scale = Math.min(
                          rect.width / image.naturalWidth,
                          rect.height / image.naturalHeight,
                        );
                        const offsetX = (rect.width - image.naturalWidth * scale) / 2;
                        const offsetY = (rect.height - image.naturalHeight * scale) / 2;
                        const endX = Math.round((event.clientX - rect.left - offsetX) / scale);
                        const endY = Math.round((event.clientY - rect.top - offsetY) / scale);
                        if (
                          endX < 0 ||
                          endY < 0 ||
                          endX >= image.naturalWidth ||
                          endY >= image.naturalHeight
                        )
                          return;
                        const distance = Math.hypot(endX - start.x, endY - start.y);
                        const elapsed = Date.now() - start.time;
                        const duration = Math.max(100, Math.min(elapsed, 2000));
                        if (distance > 18) {
                          void handleSendGesture("swipe", {
                            x: start.x,
                            y: start.y,
                            end_x: endX,
                            end_y: endY,
                            duration_ms: duration,
                          });
                        } else if (elapsed >= 550) {
                          void handleSendGesture("long_press", {
                            x: start.x,
                            y: start.y,
                            duration_ms: duration,
                          });
                        } else {
                          void handleSendTap(start.x, start.y);
                        }
                      }}
                      onPointerCancel={() => {
                        pointerStart.current = null;
                      }}
                    />
                  ) : (
                    <p className="rounded border p-3 text-sm text-muted-foreground">
                      Zatiaľ nie je dostupný snímok. Na cieľovom telefóne spustite zdieľanie
                      obrazovky a potvrďte systémový dialóg Androidu.
                    </p>
                  )}
                  {frameTimestamp && (
                    <p className="text-xs text-muted-foreground">
                      Posledný snímok: {new Date(frameTimestamp).toLocaleTimeString()}
                    </p>
                  )}
                </div>
                <div className="grid grid-cols-2 gap-2">
                  <Button variant="outline" onClick={() => void handleSendNavigation("back")}>
                    Späť
                  </Button>
                  <Button variant="outline" onClick={() => void handleSendNavigation("home")}>
                    Domov
                  </Button>
                </div>
                <div className="flex gap-2">
                  <Input
                    value={textDraft}
                    onChange={(event) => setTextDraft(event.target.value)}
                    placeholder="Text na odoslanie…"
                    maxLength={2000}
                    aria-label="Text na odoslanie do cieľového telefónu"
                  />
                  <Button
                    onClick={() => {
                      if (textDraft.trim()) void handleSendText(textDraft);
                    }}
                    disabled={!textDraft.trim()}
                  >
                    Poslať text
                  </Button>
                </div>
                <p className="text-xs text-muted-foreground">
                  Na obraze: krátke ťuknutie = klik, podržanie aspoň 550 ms = dlhé stlačenie, pohyb
                  = potiahnutie.
                </p>
                <Button
                  className="w-full"
                  variant="destructive"
                  onClick={() => void handleSendStop()}
                >
                  STOP vzdialeného ovládania
                </Button>

                <div className="max-h-60 overflow-auto rounded border bg-muted/50 p-2 font-mono text-xs">
                  {events.length === 0 ? (
                    <span className="text-muted-foreground">Žiadne udalosti…</span>
                  ) : (
                    events.map((event, index) => (
                      <div key={`${event.created_at}-${index}`} className="border-b py-1">
                        <span className="font-bold">{event.event_type}</span>
                        {" | "}
                        {event.package_name}
                        {" | "}
                        {event.text}
                        <div className="text-muted-foreground">{event.created_at}</div>
                      </div>
                    ))
                  )}
                </div>
              </div>
            )}
            {message && <p className="text-sm text-muted-foreground">{message}</p>}
          </CardContent>
        </Card>
      )}
    </div>
  );
}
