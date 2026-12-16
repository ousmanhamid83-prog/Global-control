import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { GitCompare, Loader2, MapPin, Plus, Trash2 } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { hectares, mesurerPassages } from "@/lib/vigilair/change-diff";
import { CapteursSol } from "@/components/vigilair/capteurs-sol";
import { DronesReglages } from "@/components/vigilair/drones-reglages";
import { addDrone, discoverOnvifClient, dronesSnapshot, dronesServerSnapshot, registerCamerasClient, removeDrone, scanRangeClient, scanSourceClient, setDroneRule, setDroneZones, sourceZones, subscribeDrones } from "@/lib/vigilair/drones";
import { addSiteNet, groupSites, hydrateSiteNets, perimeterSummaryLines, recordSiteScan, removeSiteNet, sectorHealth, siteNetsSnapshot, siteNetsServerSnapshot, subscribeSiteNets } from "@/lib/vigilair/sitenets";
import { requestRelearn } from "@/lib/vigilair/tamper-relearn";
import { buildCapturePdf, buildTextPdf } from "@/lib/vigilair/capture-pdf";
import { fetchChangePair } from "@/lib/vigilair/live-feeds";
import { MINE_REGION_LABEL, MINES } from "@/lib/vigilair/mines";
import { searchPlaces, type Place } from "@/lib/vigilair/places";
import { useVigilair } from "@/lib/vigilair/store";
import {
  addCustomSite,
  removeCustomSite,
  subscribeWatchSites,
  watchSitesSnapshot, watchSitesServerSnapshot,
} from "@/lib/vigilair/watch-sites";

type Pair = Awaited<ReturnType<typeof fetchChangePair>>;
type SiteOpt = { id: string; label: string; lat: number; lon: number; radiusKm: number; custom: boolean };

/** Un pourcentage à la française : « 1,3 % », l'espace insécable avant le signe. */
function pourcent(v: number): string {
  return `${v.toLocaleString("fr-FR")}\u00a0%`;
}

function loadImage(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error("image illisible"));
    img.src = src;
  });
}

/** Formulaire : l'opérateur ajoute ses propres sites au périmètre de sécurité (le lot d'usine est
 *  incomplet). Chaque site ajouté sonne pour les phénomènes proches, est évalué pour l'intrusion
 *  drone, et devient sélectionnable dans le comparateur. Stockage local au poste. */
function SiteManager() {
  const custom = useSyncExternalStore(subscribeWatchSites, watchSitesSnapshot, watchSitesServerSnapshot);
  const [name, setName] = useState("");
  const [lat, setLat] = useState("");
  const [lon, setLon] = useState("");
  const [radius, setRadius] = useState("5");
  const [armed, setArmed] = useState(true);
  const [alertKm, setAlertKm] = useState("");
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [query, setQuery] = useState("");
  const results: Place[] = query.trim() ? searchPlaces(query, 8) : [];
  const changeWatch = useVigilair((s) => s.changeWatch);
  const setChangeWatch = useVigilair((s) => s.setChangeWatch);
  const changeThreshold = useVigilair((s) => s.changeThreshold);
  const setChangeThreshold = useVigilair((s) => s.setChangeThreshold);

  // Nos drones : registre partagé + veille mouvement sur leur imagerie.
  const drones = useSyncExternalStore(subscribeDrones, dronesSnapshot, dronesServerSnapshot);
  // Sites distants : plages réseau mémorisées (au bout des liaisons antenne).
  const siteNets = useSyncExternalStore(subscribeSiteNets, siteNetsSnapshot, siteNetsServerSnapshot);
  useEffect(() => { void hydrateSiteNets(); }, []);
  const droneWatch = useVigilair((s) => s.droneWatch);
  const setDroneWatch = useVigilair((s) => s.setDroneWatch);
  const droneThreshold = useVigilair((s) => s.droneThreshold);
  const setDroneThreshold = useVigilair((s) => s.setDroneThreshold);
  const droneCadence = useVigilair((s) => s.droneCadence);
  const setDroneCadence = useVigilair((s) => s.setDroneCadence);
  const droneNightOnly = useVigilair((s) => s.droneNightOnly);
  const setDroneNightOnly = useVigilair((s) => s.setDroneNightOnly);
  const droneArmFrom = useVigilair((s) => s.droneArmFrom);
  const droneArmTo = useVigilair((s) => s.droneArmTo);
  const setDroneArmWindow = useVigilair((s) => s.setDroneArmWindow);
  const droneMotion = useVigilair((s) => s.droneMotion);
  const droneLog = useVigilair((s) => s.droneLog);
  const siteNetWatch = useVigilair((s) => s.siteNetWatch);
  const setSiteNetWatch = useVigilair((s) => s.setSiteNetWatch);
  const siteNetCadenceMin = useVigilair((s) => s.siteNetCadenceMin);
  const setSiteNetCadence = useVigilair((s) => s.setSiteNetCadence);
  const siteNetSectorThreshold = useVigilair((s) => s.siteNetSectorThreshold);
  const setSiteNetSectorThreshold = useVigilair((s) => s.setSiteNetSectorThreshold);
  const [zoomCap, setZoomCap] = useState<string | null>(null);
  /** Source dont l'opérateur vient de valider la vue actuelle comme étant la bonne (re-visée volontaire). */
  const [relearned, setRelearned] = useState<string | null>(null);
  const [roiEdit, setRoiEdit] = useState<string | null>(null);
  const [roiPts, setRoiPts] = useState<{ x: number; y: number }[]>([]);
  const [scanBusy, setScanBusy] = useState(false);
  const [scanRes, setScanRes] = useState<Awaited<ReturnType<typeof scanSourceClient>> | null>(null);
  const [onvifBusy, setOnvifBusy] = useState(false);
  const [onvifRes, setOnvifRes] = useState<Awaited<ReturnType<typeof discoverOnvifClient>> | null>(null);
  const [drRange, setDrRange] = useState("");
  const [rangeBusy, setRangeBusy] = useState(false);
  const [rangeRes, setRangeRes] = useState<Awaited<ReturnType<typeof scanRangeClient>> | null>(null);
  const [bulkMsg, setBulkMsg] = useState<string | null>(null);
  const [snNetName, setSnNetName] = useState("");
  const [snNetRange, setSnNetRange] = useState("");
  const [snNetGroup, setSnNetGroup] = useState("");
  const [snNetErr, setSnNetErr] = useState<string | null>(null);
  type NetScanState = { busy?: boolean; cams?: Awaited<ReturnType<typeof scanRangeClient>>["cameras"]; added?: string[]; removed?: string[]; at?: number; err?: string };
  const [netScan, setNetScan] = useState<Record<string, NetScanState>>({});
  const [openNetLog, setOpenNetLog] = useState<string | null>(null);
  const exportPdf = async (
    d: { id: string; name: string; site: string },
    m: { frame?: string; pct?: number | null; targets?: number; hint?: string; note?: string; tamper?: string; frameAt?: number },
  ) => {
    if (!m.frame) return;
    try {
      const img = await loadImage(m.frame);
      const b64 = m.frame.split(",")[1] ?? "";
      const bin = atob(b64);
      const bytes = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
      // On relie la capture à l'ÉTAT DU PÉRIMÈTRE RÉSEAU au même instant (caméras en ligne / tombées) :
      // utile en enquête (ex. une caméra du secteur tombée juste avant la présence captée).
      const perim = siteNets.length ? ["", `Perimetre reseau a ${new Date().toLocaleString("fr-FR")} :`, ...perimeterSummaryLines(siteNets)] : [];
      // Dossier de SABOTAGE : l'image embarquée est la dernière vue nette d'AVANT la neutralisation —
      // il faut donc dater l'image séparément du constat, sinon la preuve serait trompeuse.
      const corps = m.tamper
        ? [
            `SABOTAGE CAMÉRA : ${m.tamper === "figee" ? "figée (flux gelé / bouclé)" : m.tamper === "deplacee" ? "déplacée (champ de vue modifié)" : "masquée (objectif couvert)"}`,
            m.frameAt
              ? `Image ci-dessus : DERNIÈRE VUE NETTE avant neutralisation, prise le ${new Date(m.frameAt).toLocaleString("fr-FR")}.`
              : "Aucune vue nette n'avait été enregistrée avant la neutralisation : l'image est l'état neutralisé.",
            "La surveillance elle-même a été neutralisée — vérification sur place requise.",
          ]
        : [`Mouvement : ${m.pct ?? 0}%  ·  Pistes : ${m.targets ?? 0}  ·  ${m.hint ?? ""}`];
      const lines = [
        "AfriControl — dossier de preuve (veille imagerie)",
        `Source : ${d.name}  ·  Site : ${d.site || "—"}`,
        `Date du constat : ${new Date().toLocaleString("fr-FR")}`,
        ...corps,
        m.note ? `Note : ${m.note}` : "",
        "Détection de mouvement/présence, sans identité. L'identité reste à l'œil de l'opérateur.",
        "Constat fait par réception et analyse de l'image, sans action sur la source.",
        ...perim,
      ].filter(Boolean);
      const pdf = buildCapturePdf(bytes, img.naturalWidth, img.naturalHeight, lines);
      const blob = new Blob([pdf as unknown as BlobPart], { type: "application/pdf" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `AfriControl-${d.name.replace(/\s+/g, "-")}-${Date.now()}.pdf`;
      a.click();
      URL.revokeObjectURL(url);
    } catch {
      /* export impossible */
    }
  };
  const [drKind, setDrKind] = useState("drone");
  const [drName, setDrName] = useState("");
  const [drIdent, setDrIdent] = useState("");
  const [drSite, setDrSite] = useState("");
  const [drUrl, setDrUrl] = useState("");
  const [drHost, setDrHost] = useState("");
  const [drPort, setDrPort] = useState("");
  const [drPath, setDrPath] = useState("");
  const [drErr, setDrErr] = useState<string | null>(null);
  const [openCapture, setOpenCapture] = useState<string | null>(null);
  const [openLog, setOpenLog] = useState<string | null>(null);
  const addDr = async () => {
    setDrErr(null);
    const r = await addDrone({ kind: drKind, name: drName, ident: drIdent, site: drSite, snapshotUrl: drUrl, host: drHost, port: drPort, path: drPath });
    if (r.ok) {
      setDrName("");
      setDrIdent("");
      setDrUrl("");
      setDrHost("");
      setDrPort("");
      setDrPath("");
    } else {
      setDrErr(r.error ?? "échec");
    }
  };

  // SCAN AUTO : à partir de l'hôte de NOTRE caméra/drone, trouve le port + le chemin du flux et
  // pré-remplit la fiche (découverte de liaison, pas d'identité).
  const doScan = async (host: string) => {
    setDrErr(null);
    setScanBusy(true);
    setScanRes(null);
    try {
      setScanRes(await scanSourceClient(host));
    } catch {
      setDrErr("scan impossible (poste injoignable)");
    } finally {
      setScanBusy(false);
    }
  };
  const runScan = async () => {
    const host = drHost.trim() || drUrl.trim();
    if (!host) {
      setDrErr("renseigne l'hôte (ex. 10.0.0.9) pour lancer le scan");
      return;
    }
    await doScan(host);
  };

  // SCAN DE PLAGE : balaie un sous-réseau distant (au bout de l'antenne) pour trouver ses caméras.
  const runRange = async () => {
    const spec = drRange.trim();
    if (!spec) {
      setDrErr("renseigne une plage (ex. 10.20.0.0/24 ou 10.20.0.10-40)");
      return;
    }
    setDrErr(null);
    setBulkMsg(null);
    setRangeBusy(true);
    setRangeRes(null);
    try {
      setRangeRes(await scanRangeClient(spec));
    } catch {
      setDrErr("scan de plage impossible (poste injoignable)");
    } finally {
      setRangeBusy(false);
    }
  };
  const applyRangeCam = (c: { url: string; name?: string }) => {
    setDrKind("camera");
    setDrHost("");
    setDrPort("");
    setDrPath("");
    setDrUrl(c.url); // URL complète avec le bon schéma
    if (c.name && !drName.trim()) setDrName(c.name);
    setRangeRes(null);
  };
  const registerAll = async (list: { host: string; port?: number; path?: string; name?: string; url?: string }[], scan: boolean) => {
    if (list.length === 0) return;
    setBulkMsg("Inscription en cours…");
    try {
      const r = await registerCamerasClient(list.map((c) => ({ host: c.host, port: c.port, path: c.path, name: c.name, url: c.url })), scan);
      setBulkMsg(`${r.added} caméra(s) inscrite(s)${r.withStream ? ` · ${r.withStream} avec flux` : ""}${r.skipped ? ` · ${r.skipped} ignorée(s)/déjà inscrite(s)` : ""}.`);
      setOnvifRes(null);
      setRangeRes(null);
    } catch {
      setBulkMsg("inscription en lot impossible (poste injoignable)");
    }
  };
  const applyScan = (s: { url: string }) => {
    // On remplit l'URL COMPLÈTE (schéma http/https conservé — caméra Internet en TLS).
    setDrHost("");
    setDrPort("");
    setDrPath("");
    setDrUrl(s.url);
    setScanRes(null);
  };

  // DÉCOUVERTE ONVIF : trouve les caméras du réseau sans taper d'IP (multicast WS-Discovery).
  const runOnvif = async () => {
    setDrErr(null);
    setOnvifBusy(true);
    setOnvifRes(null);
    try {
      setOnvifRes(await discoverOnvifClient(3000));
    } catch {
      setDrErr("découverte ONVIF impossible (poste injoignable)");
    } finally {
      setOnvifBusy(false);
    }
  };
  const applyOnvif = async (dev: { host: string; port?: number; name?: string }) => {
    setDrKind("camera");
    setDrUrl("");
    setDrPath("");
    setDrHost(dev.host);
    setDrPort(dev.port ? String(dev.port) : "");
    if (dev.name && !drName.trim()) setDrName(dev.name);
    setOnvifRes(null);
    // Enchaînement : on cherche tout de suite le chemin du flux (un seul geste).
    await doScan(dev.host);
  };

  // SITES DISTANTS : mémoriser une plage nommée, re-scanner d'un clic, détecter tombée / nouvelle.
  const addNet = async () => {
    setSnNetErr(null);
    const r = await addSiteNet(snNetName.trim(), snNetRange.trim(), snNetGroup.trim());
    if (r.ok) {
      setSnNetName("");
      setSnNetRange("");
      // on garde le secteur sélectionné pour enchaîner plusieurs sites du même secteur
    } else {
      setSnNetErr(r.error ?? "échec");
    }
  };
  // Export PDF de l'état du périmètre réseau (quelles caméras vivantes / tombées à l'instant T).
  const exportNetPdf = () => {
    const now = new Date();
    const lines: string[] = [`Date : ${now.toLocaleString("fr-FR")}  ·  ${siteNets.length} site(s) distant(s)`, ""];
    for (const s of siteNets) {
      const cams = s.cams ?? [];
      lines.push(`${s.name}  (${s.range})  —  ${cams.length} caméra(s) en ligne${s.lastScanAt ? ` · balayé ${new Date(s.lastScanAt).toLocaleString("fr-FR")}` : " · jamais balayé"}`);
      for (const c of cams) lines.push(`    - ${c}  (en ligne)`);
      const down = (s.history ?? []).flatMap((e) => e.down).slice(0, 6);
      if (down.length) lines.push(`    Tombées récentes : ${down.join(", ")}`);
      lines.push("");
    }
    lines.push("Présence d'équipement réseau (quelle caméra répond), sans identité. Aide à la décision.");
    try {
      const pdf = buildTextPdf("AfriControl - etat du perimetre reseau", lines);
      const blob = new Blob([pdf as unknown as BlobPart], { type: "application/pdf" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `AfriControl-perimetre-reseau-${Date.now()}.pdf`;
      a.click();
      URL.revokeObjectURL(url);
    } catch {
      /* export impossible */
    }
  };
  const rescanNet = async (site: { id: string; range: string }) => {
    setNetScan((s) => ({ ...s, [site.id]: { ...s[site.id], busy: true, err: undefined } }));
    try {
      const res = await scanRangeClient(site.range);
      if (res.error) {
        setNetScan((s) => ({ ...s, [site.id]: { busy: false, err: res.error } }));
        return;
      }
      const cams = res.cameras;
      const addrs = cams.map((c) => `${c.host}:${c.port}`);
      const diff = await recordSiteScan(site.id, addrs);
      setNetScan((s) => ({ ...s, [site.id]: { busy: false, cams, added: diff.added, removed: diff.removed, at: Date.now() } }));
    } catch {
      setNetScan((s) => ({ ...s, [site.id]: { busy: false, err: "re-scan impossible" } }));
    }
  };
  // Re-scanne tout un secteur (ou tous les sites) d'un bouton, en séquentiel (un balayage est lourd).
  const rescanGroup = async (sites: { id: string; range: string }[]) => {
    for (const s of sites) await rescanNet(s);
  };

  const pick = (pl: Place) => {
    setName(pl.name);
    setLat(String(pl.lat));
    setLon(String(pl.lon));
    setQuery("");
    setErr(null);
  };

  const add = async () => {
    setBusy(true);
    const ak = Number(alertKm);
    const res = await addCustomSite({
      name,
      lat: Number(lat),
      lon: Number(lon),
      radiusKm: Number(radius),
      armed,
      alertKm: alertKm.trim() !== "" && Number.isFinite(ak) ? ak : undefined,
    });
    setBusy(false);
    if (!res.ok) {
      setErr(res.error ?? "saisie invalide");
      return;
    }
    setErr(null);
    setName("");
    setLat("");
    setLon("");
    setRadius("5");
    setAlertKm("");
  };

  return (
    <section className="space-y-3 rounded-md border border-border bg-surface p-4 hud">
      <div className="flex flex-wrap items-center gap-2">
        <MapPin className="size-4 text-muted-foreground" aria-hidden />
        <h2 className="text-sm font-medium">Sites surveillés — périmètre de sécurité</h2>
        <Badge tone="default">{custom.length} ajouté{custom.length > 1 ? "s" : ""}</Badge>
      </div>
      <p className="text-sm text-muted-foreground">
        Le lot d'usine (sites miniers) n'est jamais complet. Ajoute tes propres sites — camp, poste
        avancé, forage, village, pont. Chacun <strong>sonne</strong> pour une crue / un séisme à moins
        de 200 km (un feu à moins de 40 km), arme un <strong>périmètre</strong> contre l'intrusion
        drone, et devient sélectionnable dans le comparateur. Partagé par tous les postes.
      </p>
      {/* Recherche de lieu : les cartes publiques décrochent après Abéché (Ennedi, BET, Amdjarass…).
          On tape un nom, le poste remplit les coordonnées, sans dépendre d'une carte externe. */}
      <div className="relative">
        <Input
          data-site="search"
          placeholder="Rechercher un lieu (Amdjarass, Fada, Faya, Abéché…) → remplit les coordonnées"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
        />
        {results.length > 0 ? (
          <ul className="absolute z-20 mt-1 max-h-64 w-full overflow-y-auto rounded-sm border border-border bg-bg shadow-xl">
            {results.map((pl) => (
              <li key={`${pl.name}-${pl.lat}-${pl.lon}`}>
                <button
                  type="button"
                  data-place={pl.name}
                  onClick={() => pick(pl)}
                  className="flex w-full items-center gap-2 px-3 py-1.5 text-left text-xs hover:bg-secondary"
                >
                  <span className="text-fg">{pl.name}</span>
                  {pl.region ? <span className="text-muted-foreground">{pl.region}</span> : null}
                  <span className="ml-auto font-mono text-muted-foreground">
                    {pl.lat.toFixed(3)}, {pl.lon.toFixed(3)}
                  </span>
                </button>
              </li>
            ))}
          </ul>
        ) : null}
      </div>
      <div className="grid grid-cols-1 gap-2 sm:grid-cols-[1fr_auto_auto_auto_auto]">
        <Input data-site="name" placeholder="Nom (ex. Camp Nord)" value={name} onChange={(e) => setName(e.target.value)} />
        <Input
          data-site="lat"
          inputMode="decimal"
          placeholder="Latitude"
          className="sm:w-28"
          value={lat}
          onChange={(e) => setLat(e.target.value)}
        />
        <Input
          data-site="lon"
          inputMode="decimal"
          placeholder="Longitude"
          className="sm:w-28"
          value={lon}
          onChange={(e) => setLon(e.target.value)}
        />
        <Input
          data-site="radius"
          inputMode="decimal"
          placeholder="Rayon km"
          className="sm:w-24"
          value={radius}
          onChange={(e) => setRadius(e.target.value)}
        />
        <Button data-site="add" size="sm" variant="outline" disabled={busy} onClick={() => void add()}>
          <Plus className="mr-1 size-3.5" />
          {busy ? "…" : "Ajouter"}
        </Button>
      </div>
      <div className="flex flex-wrap items-center gap-4 text-xs text-muted-foreground">
        <label className="flex items-center gap-2">
          <input data-site="armed" type="checkbox" checked={armed} onChange={(e) => setArmed(e.target.checked)} />
          Intrusion aérienne armée
        </label>
        <label className="flex items-center gap-2">
          Rayon alerte phénomènes (km)
          <Input data-site="alertkm" className="w-20" inputMode="decimal" placeholder="défaut" value={alertKm} onChange={(e) => setAlertKm(e.target.value)} />
        </label>
      </div>
      {err ? <p className="font-mono text-xs text-crit">{err}</p> : null}
      {custom.length > 0 ? (
        <ul className="divide-y divide-border rounded-sm border border-border">
          {custom.map((s) => (
            <li key={s.id} className="flex items-center gap-2 px-3 py-1.5 text-xs">
              <span className="truncate text-fg">{s.name}</span>
              <span className="font-mono text-muted-foreground">
                {s.lat.toFixed(4)}, {s.lon.toFixed(4)} · {s.radiusKm} km
              </span>
              {s.armed === false ? <Badge tone="default">désarmé</Badge> : null}
              {s.alertKm ? <Badge tone="default">alerte {s.alertKm} km</Badge> : null}
              <Button
                data-site-remove={s.id}
                size="sm"
                variant="ghost"
                className="ml-auto"
                onClick={() => void removeCustomSite(s.id)}
                aria-label={`retirer ${s.name}`}
              >
                <Trash2 className="size-3.5" />
              </Button>
            </li>
          ))}
        </ul>
      ) : null}
      {/* Détection auto de CHANGEMENT (Sentinel-2) — pas d'objet ni d'identité. */}
      <div className="space-y-1 rounded-sm border border-border bg-bg/40 p-3">
        <label className="flex flex-wrap items-center gap-2 text-sm">
          <input data-site="changewatch" type="checkbox" checked={changeWatch} onChange={(e) => setChangeWatch(e.target.checked)} />
          <span className="font-medium text-fg">Surveillance changement auto (Sentinel-2)</span>
        </label>
        <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
          <span>
            Le poste compare seul le dernier passage net de chaque site au précédent et à celui
            d'avant, et signale « probable » une zone de sol nu de plus de
          </span>
          <Input
            data-site="threshold"
            className="w-16"
            inputMode="decimal"
            value={String(changeThreshold)}
            onChange={(e) => {
              const n = Number(e.target.value);
              if (Number.isFinite(n)) setChangeThreshold(n);
            }}
          />
          <span>ha qui a changé contre les deux.</span>
        </div>
        <p className="text-[11px] text-muted-foreground">
          Détection de CHANGEMENT (fosse, piste, bâtiment, engin), pas d'objet ni d'identité, sur
          tout continent : les scènes du même passage assemblées ; la réflectance des bandes, que le
          sable clair ne sature pas ; nuages, ombres et neige masqués (classification de l'ESA, 500 m
          autour) ; un voile de poussière corrigé ; la végétation écartée (NDVI). Une ombre ou un
          nuage que l'ESA n'a pas vu sur le seul passage précédent ne compte pas ; sur le passage
          récent, le passage suivant juge : « confirmé » si la zone tient, « levé » si elle a disparu.
          Mesuré sur de vrais passages : Komé et Kouri 0 à 4,8 ha d'un passage à l'autre (à Kouri,
          une ombre de 52 ha le 1er décembre, levée le 6) ; mines actives (bassins à résidus,
          fosses) 5 à 91 ha. Dès trois passages mesurés, un site ne
          signale qu'au-delà de deux fois ce qu'il change d'habitude. Un cadre masqué à plus de 50 %
          ne conclut pas. Un site toutes les 3 min.
        </p>
      </div>

      {/* Capteurs SOL : leur état est celui qu'ils disent eux-mêmes au poste. */}
      <CapteursSol />

      {/* NOS drones — suivi ami + imagerie comme SOURCE D'ANALYSE (mouvement), pas un fond. */}
      <div className="space-y-2 rounded-sm border border-border bg-bg/40 p-3">
        <div className="flex flex-wrap items-center gap-2">
          <h3 className="text-sm font-medium text-fg">Nos drones et caméras (suivi + analyse imagerie)</h3>
          <Badge tone="default">{drones.length}</Badge>
        </div>
        <p className="text-[11px] text-muted-foreground">
          Une source inscrite (drone ou <strong>caméra fixe</strong>) est intégrée à AfriControl avec ses
          paramètres de liaison : <strong>hôte, port, chemin</strong> (ou une URL directe) — et son
          <strong> journal de connexion</strong>. Un drone est reconnu <strong>ami</strong> (sa piste 1090ES
          n'est plus une intrusion). L'image (flux) devient une source d'analyse : la veille signale un
          <strong> mouvement/présence</strong> et <strong>suit plusieurs pistes</strong> (cap + vitesse,
          id par piste) — jamais une identification de personne. AfriControl <strong>suit et analyse</strong> ;
          le pilotage d'un drone par sa liaison est réglé plus bas, par le chef. Flux accepté : image fixe (snapshot JPEG) ou <strong>MJPEG</strong> ;
          le RTSP demande une passerelle.
        </p>
        <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
          <select
            data-drone="kind"
            value={drKind}
            onChange={(e) => setDrKind(e.target.value)}
            className="rounded-sm border border-border bg-bg px-2 py-1.5 text-sm text-fg"
          >
            <option value="drone">Drone</option>
            <option value="camera">Caméra</option>
          </select>
          <Input data-drone="name" placeholder="Nom (ex. Aile-01 / Cam Portail)" value={drName} onChange={(e) => setDrName(e.target.value)} />
          <Input data-drone="ident" placeholder={drKind === "camera" ? "Repère (option.)" : "Identifiant (hex ICAO / indicatif)"} value={drIdent} onChange={(e) => setDrIdent(e.target.value)} />
          <Input data-drone="site" placeholder="Site rattaché" value={drSite} onChange={(e) => setDrSite(e.target.value)} />
          <Input data-drone="host" placeholder="Hôte (ex. 10.0.0.9)" value={drHost} onChange={(e) => setDrHost(e.target.value)} />
          <Input data-drone="port" placeholder="Port (ex. 8080)" value={drPort} onChange={(e) => setDrPort(e.target.value)} />
          <Input data-drone="path" placeholder="Chemin (ex. /snapshot.jpg)" value={drPath} onChange={(e) => setDrPath(e.target.value)} />
          <Input data-drone="url" placeholder="— ou URL directe (http/https)" value={drUrl} onChange={(e) => setDrUrl(e.target.value)} className="sm:col-span-2" />
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Button data-drone="add" size="sm" variant="outline" onClick={() => void addDr()}>
            <Plus className="mr-1 size-3.5" />
            Inscrire {drKind === "camera" ? "la caméra" : "le drone"}
          </Button>
          <Button data-drone="scan" size="sm" variant="ghost" disabled={scanBusy} onClick={() => void runScan()}>
            {scanBusy ? <Loader2 className="mr-1 size-3.5 animate-spin" /> : null}
            {scanBusy ? "Scan en cours…" : "Scan auto (port/chemin)"}
          </Button>
          <Button data-drone="onvif" size="sm" variant="ghost" disabled={onvifBusy} onClick={() => void runOnvif()}>
            {onvifBusy ? <Loader2 className="mr-1 size-3.5 animate-spin" /> : null}
            {onvifBusy ? "Recherche réseau…" : "Découverte ONVIF (réseau)"}
          </Button>
          {drErr ? <span className="text-xs text-crit">{drErr}</span> : null}
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Input data-drone="range" placeholder="Plage d'un site distant (ex. 10.20.0.0/24)" value={drRange} onChange={(e) => setDrRange(e.target.value)} className="sm:w-72" />
          <Button data-drone="rangescan" size="sm" variant="ghost" disabled={rangeBusy} onClick={() => void runRange()}>
            {rangeBusy ? <Loader2 className="mr-1 size-3.5 animate-spin" /> : null}
            {rangeBusy ? "Balayage du site distant…" : "Scan de plage (longue distance)"}
          </Button>
          {bulkMsg ? <span data-drone-bulkmsg className="text-xs text-ok">{bulkMsg}</span> : null}
        </div>
        <p className="text-[10.5px] text-muted-foreground">
          <strong>Scan auto</strong> : renseigne l'<strong>hôte</strong> (ex. 10.0.0.9) puis lance — le poste
          teste les ports et chemins de flux les plus courants de NOS caméras et pré-remplit la fiche.
          <strong> Caméra sur Internet</strong> (IP publique / <strong>DDNS</strong>, souvent en <strong>HTTPS</strong>) :
          mets son hôte public (ex. <code>cam.monsite.ddns.net</code>) ou colle l'URL directe
          (<code>https://…</code>) — le scan teste aussi le <strong>HTTPS</strong> (443 / 8443).
          <strong> Découverte ONVIF</strong> : trouve les caméras du réseau <strong>sans taper d'IP</strong>
          (sonde multicast). <strong>Scan de plage</strong> : pour un site <strong>distant au bout de l'antenne</strong>,
          balaie son sous-réseau (ex. 10.20.0.0/24). <strong>« Tout inscrire »</strong> enregistre toutes les
          caméras trouvées d'un coup. La plage reste <strong>bornée à un /24</strong> (anti-abus — un balayage de
          TES réseaux, pas un scanner d'Internet de masse) ; une caméra Internet s'ajoute, elle, par son
          adresse propre. Dans tous les cas : découverte de liaison (quel équipement, quel port répond une
          image), jamais d'identité.
        </p>
        {scanRes ? (
          <div data-drone-scanres className="space-y-1 rounded-sm border border-border bg-bg/60 p-2 text-[11px]">
            {scanRes.error ? (
              <p className="text-crit">Scan : {scanRes.error}</p>
            ) : scanRes.suggested ? (
              <div className="flex flex-wrap items-center gap-2">
                <Badge tone="ok">flux trouvé</Badge>
                <span className="font-mono text-fg">
                  {scanRes.suggested.host}:{scanRes.suggested.port}{scanRes.suggested.path}
                </span>
                <span className="text-muted-foreground">({scanRes.suggested.kind === "mjpeg" ? "MJPEG" : "image"})</span>
                <Button
                  data-drone-scanuse
                  size="sm"
                  variant="outline"
                  onClick={() => applyScan(scanRes.suggested!)}
                >
                  Utiliser
                </Button>
              </div>
            ) : (
              <p className="text-warn">
                Aucun flux image trouvé automatiquement
                {scanRes.openHttpPorts.length ? ` (ports ouverts : ${scanRes.openHttpPorts.join(", ")} — identifiants peut-être requis)` : ""}.
              </p>
            )}
            {scanRes.found.length > 1 ? (
              <ul className="font-mono text-[10px] text-muted-foreground">
                {scanRes.found.slice(1).map((f) => (
                  <li key={f.url}>
                    autre : {scanRes.host}:{f.port}{f.path} ({f.kind === "mjpeg" ? "MJPEG" : "image"})
                  </li>
                ))}
              </ul>
            ) : null}
            {scanRes.rtsp.some((r) => r.open) ? (
              <p className="text-muted-foreground">
                RTSP détecté sur {scanRes.rtsp.filter((r) => r.open).map((r) => r.port).join(", ")} — non lisible
                par le navigateur : une <strong>passerelle</strong> (RTSP → MJPEG) est requise.
              </p>
            ) : null}
            <p className="text-[10px] text-muted-foreground">{scanRes.scanned} test(s) effectué(s).</p>
          </div>
        ) : null}
        {onvifRes ? (
          <div data-drone-onvifres className="space-y-1 rounded-sm border border-border bg-bg/60 p-2 text-[11px]">
            {onvifRes.error ? (
              <p className="text-crit">Découverte ONVIF : {onvifRes.error}</p>
            ) : onvifRes.devices.length === 0 ? (
              <p className="text-warn">
                Aucune caméra ONVIF n'a répondu sur le réseau. (Caméra non-ONVIF, ou multicast non routé —
                utilise alors « Scan auto » avec l'IP, ou l'URL directe.)
              </p>
            ) : (
              <>
                <p className="text-fg">{onvifRes.devices.length} caméra(s) ONVIF trouvée(s) sur le réseau :</p>
                <ul className="divide-y divide-border">
                  {onvifRes.devices.map((dev) => (
                    <li key={dev.xaddr} data-onvif-dev={dev.address} className="flex flex-wrap items-center gap-2 py-1">
                      <Badge tone="ok">ONVIF</Badge>
                      <span className="font-mono text-fg">{dev.address}</span>
                      {dev.name ? <span className="text-muted-foreground">{dev.name}</span> : null}
                      {dev.hardware ? <span className="text-muted-foreground">· {dev.hardware}</span> : null}
                      {dev.location ? <span className="text-muted-foreground">· {dev.location}</span> : null}
                      <Button data-onvif-use={dev.address} size="sm" variant="outline" className="ml-auto" onClick={() => void applyOnvif(dev)}>
                        Utiliser
                      </Button>
                    </li>
                  ))}
                </ul>
                <Button
                  data-onvif-all
                  size="sm"
                  variant="outline"
                  onClick={() => void registerAll(onvifRes.devices.map((d) => ({ host: d.host, port: d.port, name: d.name })), true)}
                >
                  Tout inscrire ({onvifRes.devices.length})
                </Button>
                <p className="text-[10px] text-muted-foreground">
                  « Utiliser » remplit l'hôte (type caméra) et enchaîne le « Scan auto » du chemin.
                  « Tout inscrire » enregistre toutes les caméras d'un coup (chemin du flux cherché pour
                  chacune). Métadonnées d'équipement (nom, modèle), jamais d'identité.
                </p>
              </>
            )}
          </div>
        ) : null}
        {rangeRes ? (
          <div data-drone-rangeres className="space-y-1 rounded-sm border border-border bg-bg/60 p-2 text-[11px]">
            {rangeRes.error ? (
              <p className="text-crit">Scan de plage : {rangeRes.error}</p>
            ) : rangeRes.cameras.length === 0 ? (
              <p className="text-warn">
                Aucune caméra trouvée sur la plage ({rangeRes.hosts} hôte(s) balayé(s)
                {rangeRes.openHosts.length ? `, ${rangeRes.openHosts.length} équipement(s) répondent` : ""}).
                Vérifie que le sous-réseau du site distant est bien routé jusqu'au poste.
              </p>
            ) : (
              <>
                <p className="text-fg">
                  {rangeRes.cameras.length} caméra(s) trouvée(s) sur {rangeRes.hosts} hôte(s) balayé(s) :
                </p>
                <ul className="divide-y divide-border">
                  {rangeRes.cameras.map((c) => (
                    <li key={c.url} data-range-cam={`${c.host}:${c.port}`} className="flex flex-wrap items-center gap-2 py-1">
                      <Badge tone="ok">{c.kind === "mjpeg" ? "MJPEG" : "image"}</Badge>
                      <span className="font-mono text-fg">{c.host}:{c.port}{c.path}</span>
                      {c.name ? <span className="text-muted-foreground">{c.name}</span> : null}
                      <Button data-range-use={`${c.host}:${c.port}`} size="sm" variant="outline" className="ml-auto" onClick={() => applyRangeCam(c)}>
                        Utiliser
                      </Button>
                    </li>
                  ))}
                </ul>
                <Button
                  data-range-all
                  size="sm"
                  variant="outline"
                  onClick={() => void registerAll(rangeRes.cameras.map((c) => ({ host: c.host, port: c.port, path: c.path, name: c.name, url: c.url })), false)}
                >
                  Tout inscrire ({rangeRes.cameras.length})
                </Button>
                <p className="text-[10px] text-muted-foreground">
                  Site <strong>distant</strong> (au bout de l'antenne) : le sous-réseau est balayé, chaque flux
                  trouvé a déjà son chemin. {rangeRes.scanned} test(s). Nom par ONVIF unicast si dispo. Jamais d'identité.
                </p>
              </>
            )}
          </div>
        ) : null}

        {/* SITES DISTANTS mémorisés : plage de chaque site, re-scan d'un clic, détection tombée/nouvelle. */}
        <div className="space-y-2 rounded-sm border border-dashed border-border p-2">
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-xs font-medium text-fg">Sites distants (plages mémorisées)</span>
            <Badge tone="default">{siteNets.length}</Badge>
            {siteNets.length > 0 ? (
              <div className="ml-auto flex items-center gap-1">
                <Button data-net-all-rescan size="sm" variant="ghost" onClick={() => void rescanGroup(siteNets)}>
                  Tout re-scanner
                </Button>
                <Button data-net-pdf size="sm" variant="ghost" onClick={() => exportNetPdf()}>
                  Export PDF périmètre
                </Button>
              </div>
            ) : null}
          </div>
          <p className="text-[10.5px] text-muted-foreground">
            Mémorise la plage réseau de chaque site (au bout de l'antenne) pour la <strong>re-scanner d'un
            clic</strong>, ou tout un <strong>secteur</strong> d'un bouton. Chaque re-scan signale une caméra
            <strong> tombée</strong> (disparue) ou une <strong>nouvelle</strong> apparue sur le périmètre.
            Présence d'équipement, jamais d'identité.
          </p>
          {siteNets.length > 0 ? (
            <div data-net-synoptic className="flex flex-wrap items-center gap-1.5">
              {sectorHealth(siteNets).map((h) => {
                const tone = h.down.length === 0 ? "ok" : h.down.length >= siteNetSectorThreshold ? "crit" : "warn";
                return (
                  <span
                    key={h.group || "_sans_"}
                    data-net-chip={h.group || "_sans_"}
                    className={`rounded-sm border px-2 py-0.5 text-[10.5px] ${tone === "crit" ? "border-crit text-crit" : tone === "warn" ? "border-warn text-warn" : "border-border text-ok"}`}
                  >
                    {h.group || "Sans secteur"} : <strong>{h.online}/{h.known}</strong> en ligne
                    {h.down.length ? ` · ${h.down.length} tombée(s)` : ""}
                  </span>
                );
              })}
            </div>
          ) : null}
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-[1fr_1fr_1fr_auto]">
            <Input data-net="name" placeholder="Nom du site (ex. Poste Est)" value={snNetName} onChange={(e) => setSnNetName(e.target.value)} />
            <Input data-net="group" placeholder="Secteur (option., ex. Secteur Est)" value={snNetGroup} onChange={(e) => setSnNetGroup(e.target.value)} />
            <Input data-net="range" placeholder="Plage (ex. 10.20.0.0/24)" value={snNetRange} onChange={(e) => setSnNetRange(e.target.value)} />
            <Button data-net="add" size="sm" variant="outline" onClick={() => void addNet()}>
              <Plus className="mr-1 size-3.5" />
              Mémoriser
            </Button>
          </div>
          {snNetErr ? <span className="text-xs text-crit">{snNetErr}</span> : null}
          {siteNets.length > 0 ? (
            <label className="flex flex-wrap items-center gap-2 text-[11px] text-fg">
              <input data-net="autowatch" type="checkbox" checked={siteNetWatch} onChange={(e) => setSiteNetWatch(e.target.checked)} />
              Re-scan automatique du périmètre
              <span className="text-muted-foreground">toutes les</span>
              <select
                data-net="cadence"
                value={siteNetCadenceMin}
                onChange={(e) => setSiteNetCadence(Number(e.target.value) || 15)}
                className="rounded-sm border border-border bg-bg px-2 py-0.5 text-[11px] text-fg"
              >
                <option value={5}>5 min</option>
                <option value={15}>15 min</option>
                <option value={30}>30 min</option>
                <option value={60}>60 min</option>
              </select>
              <span className="text-muted-foreground">→ alerte si une caméra tombe ou apparaît</span>
              <span className="text-muted-foreground">· alerte secteur si ≥</span>
              <input
                data-net="sectorthreshold"
                type="number"
                min={2}
                max={50}
                value={siteNetSectorThreshold}
                onChange={(e) => setSiteNetSectorThreshold(Math.max(2, Math.min(50, Number(e.target.value) || 2)))}
                className="w-14 rounded-sm border border-border bg-bg px-2 py-0.5 text-[11px] text-fg"
              />
              <span className="text-muted-foreground">caméras tombent (attaque coordonnée)</span>
            </label>
          ) : null}
          {siteNets.length > 0 ? (
            groupSites(siteNets).map((grp) => (
              <div key={grp.group || "_sans_"} className="space-y-1">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-[11px] font-medium text-muted-foreground">{grp.group || "Sans secteur"}</span>
                  <Badge tone="default">{grp.sites.length}</Badge>
                  {grp.group ? (
                    <Button data-net-group={grp.group} size="sm" variant="ghost" onClick={() => void rescanGroup(grp.sites)}>
                      Re-scanner le secteur
                    </Button>
                  ) : null}
                </div>
                <ul className="divide-y divide-border rounded-sm border border-border">
                  {grp.sites.map((s) => {
                    const ns = netScan[s.id] ?? {};
                    return (
                      <li key={s.id} data-net-row={s.id} className="flex flex-col gap-1 px-2 py-1.5 text-[11px]">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-fg">{s.name}</span>
                      <span className="font-mono text-muted-foreground">{s.range}</span>
                      {s.cams && s.cams.length ? <Badge tone="ok">{s.cams.length} caméra(s)</Badge> : null}
                      {s.lastScanAt ? <span className="text-muted-foreground">dernier : {new Date(s.lastScanAt).toLocaleTimeString("fr-FR")}</span> : null}
                      <div className="ml-auto flex items-center gap-1">
                        {s.history && s.history.length ? (
                          <Button data-net-log={s.id} size="sm" variant="ghost" onClick={() => setOpenNetLog(openNetLog === s.id ? null : s.id)}>
                            {openNetLog === s.id ? "Masquer journal" : `Journal (${s.history.length})`}
                          </Button>
                        ) : null}
                        <Button data-net-rescan={s.id} size="sm" variant="ghost" disabled={ns.busy} onClick={() => void rescanNet(s)}>
                          {ns.busy ? <Loader2 className="mr-1 size-3.5 animate-spin" /> : null}
                          {ns.busy ? "Balayage…" : "Re-scanner"}
                        </Button>
                        <Button data-net-remove={s.id} size="sm" variant="ghost" onClick={() => void removeSiteNet(s.id)} aria-label={`retirer ${s.name}`}>
                          <Trash2 className="size-3.5" />
                        </Button>
                      </div>
                    </div>
                    {ns.err ? <span className="text-crit">{ns.err}</span> : null}
                    {ns.at ? (
                      <div data-net-diff={s.id} className="flex flex-wrap items-center gap-2">
                        {ns.added && ns.added.length ? <span className="text-ok">+{ns.added.length} nouvelle(s) : {ns.added.join(", ")}</span> : null}
                        {ns.removed && ns.removed.length ? <span className="text-crit">−{ns.removed.length} tombée(s) : {ns.removed.join(", ")}</span> : null}
                        {(!ns.added || !ns.added.length) && (!ns.removed || !ns.removed.length) ? <span className="text-muted-foreground">aucun changement · {ns.cams?.length ?? 0} caméra(s)</span> : null}
                        {ns.cams && ns.cams.length ? (
                          <Button data-net-all={s.id} size="sm" variant="outline" onClick={() => void registerAll((ns.cams ?? []).map((c) => ({ host: c.host, port: c.port, path: c.path, name: c.name, url: c.url })), false)}>
                            Tout inscrire ({ns.cams.length})
                          </Button>
                        ) : null}
                      </div>
                    ) : null}
                    {openNetLog === s.id && s.history && s.history.length ? (
                      <ul data-net-logbox={s.id} className="rounded-sm border border-border bg-bg/60 p-2 font-mono text-[10px]">
                        {s.history.map((e, i) => (
                          <li key={i} className={e.down.length ? "text-warn" : "text-muted-foreground"}>
                            {new Date(e.at).toLocaleString("fr-FR")}
                            {e.up.length ? ` · +${e.up.join(", ")}` : ""}
                            {e.down.length ? ` · −${e.down.join(", ")} (tombée)` : ""}
                          </li>
                        ))}
                      </ul>
                    ) : null}
                      </li>
                    );
                  })}
                </ul>
              </div>
            ))
          ) : null}
        </div>

        <label className="flex flex-wrap items-center gap-2 text-xs text-fg">
          <input data-drone="watch" type="checkbox" checked={droneWatch} onChange={(e) => setDroneWatch(e.target.checked)} />
          Veille mouvement (imagerie drone)
          <span className="text-muted-foreground">seuil</span>
          <input
            data-drone="threshold"
            type="number"
            min={1}
            max={90}
            value={droneThreshold}
            onChange={(e) => setDroneThreshold(Math.max(1, Math.min(90, Number(e.target.value) || 1)))}
            className="w-16 rounded-sm border border-border bg-bg px-2 py-1 text-xs text-fg"
          />
          <span className="text-muted-foreground">% du cadre</span>
          <span className="text-muted-foreground">· cadence</span>
          <select
            data-drone="cadence"
            value={droneCadence}
            onChange={(e) => setDroneCadence(Number(e.target.value) || 15)}
            className="rounded-sm border border-border bg-bg px-2 py-1 text-xs text-fg"
          >
            <option value={15}>Normale (15 s)</option>
            <option value={5}>Rapprochée (5 s)</option>
            <option value={3}>Continue (3 s)</option>
          </select>
        </label>
        <label className="flex flex-wrap items-center gap-2 text-xs text-fg">
          <input data-drone="nightonly" type="checkbox" checked={droneNightOnly} onChange={(e) => setDroneNightOnly(e.target.checked)} />
          N'alerter que sur une fenêtre horaire (ex. nuit)
          <span className="text-muted-foreground">de</span>
          <input
            data-drone="armfrom"
            type="number"
            min={0}
            max={23}
            value={droneArmFrom}
            onChange={(e) => setDroneArmWindow(Math.max(0, Math.min(23, Number(e.target.value) || 0)), droneArmTo)}
            className="w-14 rounded-sm border border-border bg-bg px-2 py-1 text-xs text-fg"
          />
          <span className="text-muted-foreground">h à</span>
          <input
            data-drone="armto"
            type="number"
            min={0}
            max={23}
            value={droneArmTo}
            onChange={(e) => setDroneArmWindow(droneArmFrom, Math.max(0, Math.min(23, Number(e.target.value) || 0)))}
            className="w-14 rounded-sm border border-border bg-bg px-2 py-1 text-xs text-fg"
          />
          <span className="text-muted-foreground">h · hors fenêtre : suivi + journal, sans alerte</span>
        </label>
        {drones.length > 0 ? (
          <ul className="divide-y divide-border rounded-sm border border-border">
            {drones.map((d) => {
              const m = droneMotion[d.id];
              const alarmed = m?.pct != null && m.pct >= droneThreshold;
              const open = openCapture === d.id;
              const logOpen = openLog === d.id;
              const log = droneLog[d.id] ?? [];
              const last = log[0];
              const isCam = d.kind === "camera";
              const hostPort = d.host ? `${d.host}${d.port ? `:${d.port}` : ""}` : null;
              return (
                <li key={d.id} className="flex flex-col gap-1.5 px-3 py-1.5 text-xs">
                  <div className="flex flex-wrap items-center gap-2">
                    <Badge tone={isCam ? "default" : "ok"}>{isCam ? "caméra" : "ami"}</Badge>
                    <span className="text-fg">{d.name}</span>
                    <span className="text-muted-foreground">
                      {d.ident}
                      {d.site ? ` · ${d.site}` : ""}
                      {hostPort ? ` · ${hostPort}` : d.snapshotUrl ? " · flux ✓" : " · pas de flux"}
                    </span>
                    {last ? (
                      <Badge tone={last.ok ? "ok" : "warn"}>{last.ok ? "en ligne" : "injoignable"}</Badge>
                    ) : null}
                    {m?.tamper ? (
                      <Badge data-drone-tamper={d.id} tone="crit">
                        SABOTAGE · {m.tamper === "figee" ? "figée" : m.tamper === "deplacee" ? "déplacée" : "masquée"}
                      </Badge>
                    ) : m ? (
                      <Badge tone={m.error ? "warn" : alarmed ? "crit" : "default"}>
                        {m.error ? m.error : m.pct == null ? "trame de réf." : `mvt ${m.pct}%`}
                      </Badge>
                    ) : null}
                    {m && m.pct != null && !m.error ? (
                      <span className="text-muted-foreground">
                        {m.targets ? `${m.targets} piste${m.targets > 1 ? "s" : ""} · ` : ""}
                        {m.hint}
                        {m.where && m.where !== "—" ? ` · ${m.where}` : ""}
                        {m.heading && m.heading !== "immobile" ? ` · → ${m.heading}${m.speed ? ` ${m.speed}%/s` : ""}` : ""}
                      </span>
                    ) : null}
                    {m?.note ? <span className="text-warn">⚠ {m.note}</span> : null}
                    <div className="ml-auto flex items-center gap-1">
                      {log.length > 0 ? (
                        <Button data-drone-log={d.id} size="sm" variant="ghost" onClick={() => setOpenLog(logOpen ? null : d.id)}>
                          {logOpen ? "Masquer log" : "Journal"}
                        </Button>
                      ) : null}
                      {m?.frame ? (
                        <Button
                          data-drone-capture={d.id}
                          size="sm"
                          variant={alarmed ? "outline" : "ghost"}
                          onClick={() => setOpenCapture(open ? null : d.id)}
                        >
                          {open ? "Fermer" : "Capture"}
                        </Button>
                      ) : null}
                      <Button data-drone-remove={d.id} size="sm" variant="ghost" onClick={() => void removeDrone(d.id)} aria-label={`retirer ${d.name}`}>
                        <Trash2 className="size-3.5" />
                      </Button>
                    </div>
                  </div>
                  {logOpen && log.length > 0 ? (
                    <ul data-drone-logbox={d.id} className="rounded-sm border border-border bg-bg/60 p-2 font-mono text-[10.5px]">
                      {log.map((e, i) => (
                        <li key={i} className={e.ok ? "text-muted-foreground" : "text-warn"}>
                          {new Date(e.at).toLocaleTimeString("fr-FR")} · {e.ok ? "OK" : "ERR"} · {e.msg}
                        </li>
                      ))}
                    </ul>
                  ) : null}
                  {open && m?.frame ? (
                    <div className="space-y-2 rounded-sm border border-border bg-bg/60 p-2 text-[11px] text-muted-foreground">
                      {m.tamper ? (
                        <div data-drone-tamper-proof={d.id} className="space-y-1 rounded-sm border border-crit p-2">
                          <div className="font-semibold text-crit">
                            SABOTAGE — caméra {m.tamper === "figee" ? "figée" : m.tamper === "deplacee" ? "déplacée" : "masquée"}
                          </div>
                          <p>
                            {m.frameAt ? (
                              <>
                                L'image ci-dessous est la <span className="text-fg">VRAIE IMAGE</span> : la dernière vue
                                nette, prise à{" "}
                                <span className="font-mono text-fg">{new Date(m.frameAt).toLocaleTimeString("fr-FR")}</span>,
                                juste avant que la caméra soit neutralisée. Ce que la caméra montre MAINTENANT est la
                                vignette « état actuel ».
                              </>
                            ) : (
                              <>
                                Aucune vue nette n'avait encore été enregistrée sur cette source : l'image ci-dessous est
                                l'état neutralisé lui-même.
                              </>
                            )}
                          </p>
                          <p>
                            {m.tamper === "deplacee"
                              ? "La caméra ne regarde plus ce qu'elle surveillait. Si c'est vous qui l'avez re-visée, cliquez « Ré-apprendre la vue »."
                              : "Vérifier sur place / envoyer une patrouille."}{" "}
                            L'identité se lit à l'œil sur la capture — le logiciel n'en fait aucune.
                          </p>
                        </div>
                      ) : null}
                      <div className="flex flex-wrap items-center gap-1.5">
                        <Button size="sm" variant="ghost" onClick={() => setZoomCap(zoomCap === d.id ? null : d.id)}>
                          {zoomCap === d.id ? "Réduire" : "Zoom"}
                        </Button>
                        <Button data-drone-pdf={d.id} size="sm" variant="ghost" onClick={() => void exportPdf(d, m)}>
                          Export PDF
                        </Button>
                        {m.tamper ? (
                          <Button
                            data-drone-relearn={d.id}
                            size="sm"
                            variant="outline"
                            onClick={() => { requestRelearn(d.id); setRelearned(d.id); }}
                          >
                            {relearned === d.id ? "Vue ré-apprise" : "Ré-apprendre la vue"}
                          </Button>
                        ) : null}
                        {(() => {
                          const zones = sourceZones(d);
                          return (
                            <>
                              <Button
                                data-drone-roi={d.id}
                                size="sm"
                                variant={roiEdit === d.id ? "outline" : "ghost"}
                                onClick={() => {
                                  if (roiEdit === d.id) { setRoiEdit(null); setRoiPts([]); }
                                  else { setRoiEdit(d.id); setRoiPts([]); }
                                }}
                              >
                                {roiEdit === d.id ? "Annuler" : zones.length ? "Ajouter une zone" : "Définir zone"}
                              </Button>
                              {roiEdit === d.id ? (
                                <>
                                  <Button data-drone-roiclose={d.id} size="sm" variant="outline" disabled={roiPts.length < 3} onClick={() => { void setDroneZones(d.id, [...zones, roiPts]); setRoiEdit(null); setRoiPts([]); }}>
                                    Fermer la zone ({roiPts.length})
                                  </Button>
                                  <Button size="sm" variant="ghost" onClick={() => setRoiPts([])}>Vider</Button>
                                </>
                              ) : null}
                              {zones.length > 0 ? (
                                <>
                                  {zones.map((_, i) => (
                                    <Button key={i} data-drone-zonedel={`${d.id}:${i}`} size="sm" variant="ghost" onClick={() => void setDroneZones(d.id, zones.filter((__, idx) => idx !== i))}>
                                      Zone {i + 1} ✕
                                    </Button>
                                  ))}
                                  <Button size="sm" variant="ghost" onClick={() => void setDroneZones(d.id, [])}>Effacer zones</Button>
                                </>
                              ) : null}
                            </>
                          );
                        })()}
                      </div>
                      <div className="flex flex-wrap items-start gap-3">
                        <div className={`relative ${zoomCap === d.id ? "w-full" : "w-72 shrink-0"}`}>
                          <img
                            data-drone-frame={d.id}
                            src={m.frame}
                            alt={`capture ${d.name}`}
                            onClick={(e) => {
                              if (roiEdit === d.id) {
                                const r = e.currentTarget.getBoundingClientRect();
                                const x = Math.max(0, Math.min(1, (e.clientX - r.left) / r.width));
                                const y = Math.max(0, Math.min(1, (e.clientY - r.top) / r.height));
                                setRoiPts((pts) => [...pts, { x, y }]);
                              } else setZoomCap(zoomCap === d.id ? null : d.id);
                            }}
                            className={`block h-auto w-full rounded-sm border border-border ${roiEdit === d.id ? "cursor-crosshair" : "cursor-zoom-in"}`}
                          />
                          {(() => {
                            const zones = sourceZones(d);
                            const drawn = roiEdit === d.id ? [...zones, roiPts] : zones;
                            const polys = drawn.filter((poly) => poly.length >= 2);
                            return polys.length > 0 ? (
                              <svg data-drone-roisvg={d.id} className="pointer-events-none absolute inset-0 h-full w-full" viewBox="0 0 1 1" preserveAspectRatio="none">
                                {polys.map((poly, i) => (
                                  <polygon key={i} points={poly.map((p) => `${p.x},${p.y}`).join(" ")} fill="rgba(120,200,255,0.15)" stroke="rgba(120,200,255,0.95)" strokeWidth={0.005} />
                                ))}
                              </svg>
                            ) : null;
                          })()}
                          {m.tamper && m.frameAt ? (
                            <span className="absolute left-1 top-1 rounded-sm border border-crit bg-bg/80 px-1 py-0.5 font-mono text-[9.5px] text-crit">
                              VRAIE IMAGE · {new Date(m.frameAt).toLocaleTimeString("fr-FR")}
                            </span>
                          ) : null}
                        </div>
                        {/* Ce que la caméra montre MAINTENANT : la preuve qu'elle a été neutralisée. */}
                        {m.tamper && m.tamperFrame && m.tamperFrame !== m.frame ? (
                          <div className="w-40 shrink-0 space-y-1">
                            <img
                              data-drone-tamperframe={d.id}
                              src={m.tamperFrame}
                              alt={`état actuel ${d.name}`}
                              className="block h-auto w-full rounded-sm border border-crit"
                            />
                            <div className="font-mono text-[9.5px] text-crit">
                              ÉTAT ACTUEL · {new Date(m.at).toLocaleTimeString("fr-FR")}
                            </div>
                          </div>
                        ) : null}
                        <div className="min-w-0 flex-1 space-y-1">
                          {m.tamper ? (
                            <p className="text-crit">
                              Caméra {m.tamper === "figee" ? "figée" : m.tamper === "deplacee" ? "déplacée" : "masquée"} — pas
                              d'analyse de mouvement possible tant que la surveillance est neutralisée.
                            </p>
                          ) : (
                            <p className="text-fg">
                              Mouvement <strong>{m.pct}%</strong> · {m.targets ?? 0} piste{(m.targets ?? 0) > 1 ? "s" : ""} · {m.hint} · {m.where}
                            </p>
                          )}
                          {m.tracks && m.tracks.length > 0 ? (
                            <ul className="font-mono text-[10.5px]">
                              {m.tracks.map((t) => (
                                <li key={t.id}>
                                  T{t.id} · {t.where} · {t.stationary || t.heading === "immobile" ? `immobile${t.dwell ? ` ${t.dwell}s` : ""}` : <>→ {t.heading} {t.speed}%/s</>}
                                </li>
                              ))}
                            </ul>
                          ) : null}
                          {m.note ? <p className="text-warn">⚠ {m.note}</p> : null}
                          {/* RÈGLE PAR EMPLACEMENT : fenêtre nuit propre à CETTE source (sinon hérite du global). */}
                          {(() => {
                            const hasRule = typeof d.nightOnly === "boolean";
                            const from = d.armFrom ?? droneArmFrom;
                            const to = d.armTo ?? droneArmTo;
                            return (
                              <div className="flex flex-wrap items-center gap-1.5 rounded-sm border border-border bg-bg/40 px-2 py-1">
                                <label className="flex items-center gap-1.5">
                                  <input
                                    data-drone-rule={d.id}
                                    type="checkbox"
                                    checked={hasRule}
                                    onChange={(e) => void setDroneRule(d.id, e.target.checked ? { nightOnly: true, armFrom: from, armTo: to } : null)}
                                  />
                                  Fenêtre nuit propre à cette source
                                </label>
                                {hasRule ? (
                                  <>
                                    <span>de</span>
                                    <input
                                      data-drone-rulefrom={d.id}
                                      type="number"
                                      min={0}
                                      max={23}
                                      value={from}
                                      onChange={(e) => void setDroneRule(d.id, { nightOnly: true, armFrom: Math.max(0, Math.min(23, Number(e.target.value) || 0)), armTo: to })}
                                      className="w-14 rounded-sm border border-border bg-bg px-2 py-0.5 text-xs text-fg"
                                    />
                                    <span>h à</span>
                                    <input
                                      data-drone-ruleto={d.id}
                                      type="number"
                                      min={0}
                                      max={23}
                                      value={to}
                                      onChange={(e) => void setDroneRule(d.id, { nightOnly: true, armFrom: from, armTo: Math.max(0, Math.min(23, Number(e.target.value) || 0)) })}
                                      className="w-14 rounded-sm border border-border bg-bg px-2 py-0.5 text-xs text-fg"
                                    />
                                    <span>h</span>
                                  </>
                                ) : (
                                  <span className="text-muted-foreground">hérite du global ({droneNightOnly ? `nuit ${droneArmFrom}→${droneArmTo} h` : "24/24"})</span>
                                )}
                              </div>
                            );
                          })()}
                          <p>
                            Image <strong>pleine résolution</strong> : clique pour <strong>zoomer</strong> et lire la
                            scène. <strong>Plusieurs zones</strong> possibles (« Ajouter une zone ») : on n'arme que
                            DANS l'une d'elles (ignore la route). Chaque source peut avoir sa <strong>fenêtre nuit</strong>
                            propre. « Export PDF » = dossier de preuve transmissible. C'est une
                            <strong> aide à la décision</strong> : l'opérateur regarde et <strong>identifie à l'œil</strong>.
                            AfriControl ne reconnaît ni visage ni plaque, ne cible pas.
                          </p>
                          {m.level === "critique" ? <p className="text-crit">Périmètre armé : envoyer une patrouille.</p> : null}
                        </div>
                      </div>
                    </div>
                  ) : null}
                </li>
              );
            })}
          </ul>
        ) : null}
      </div>
      <DronesReglages />
    </section>
  );
}

/**
 * Comparateur avant/après d'un périmètre — deux passages Sentinel-2 datés du MÊME cadre.
 * Pas de direct : un satellite ne repasse que tous quelques jours, donc on compare deux DATES.
 * Le swipe montre l'avant et l'après ; la surcouche « Changement » allume ce qui a bougé (une piste
 * neuve, un bâtiment, un engin apparu). 10 m : jamais une voiture isolée, jamais une identité —
 * c'est une différence d'image, pas une reconnaissance d'objet. Réception / lecture seule.
 */
export function ChangeCompare() {
  const custom = useSyncExternalStore(subscribeWatchSites, watchSitesSnapshot, watchSitesServerSnapshot);
  const sites: SiteOpt[] = [
    ...MINES.map((m) => ({
      id: m.id,
      label: `${m.short} · ${MINE_REGION_LABEL[m.region]} (${m.commodity})`,
      lat: m.lat,
      lon: m.lon,
      radiusKm: m.radiusKm,
      custom: false,
    })),
    ...custom.map((s) => ({
      id: s.id,
      label: `${s.name} · ajouté`,
      lat: s.lat,
      lon: s.lon,
      radiusKm: s.radiusKm,
      custom: true,
    })),
  ];

  const [siteId, setSiteId] = useState<string>(MINES[0]?.id ?? "");
  const [pair, setPair] = useState<Pair | null>(null);
  const [busy, setBusy] = useState(false);
  const [swipe, setSwipe] = useState(50);
  const [showDiff, setShowDiff] = useState(false);
  const [ecart, setEcart] = useState<"suivant" | "45j">("suivant");
  const [mesure, setMesure] = useState<{
    brut: number;
    sol: number | null;
    veg: number | null;
    masque: number | null;
    zonesHa: number[];
    /** Part de sol nu « changé » seulement au passage précédent (ombre, nuage non classé...). */
    passagers: number | null;
    /** Le jour du passage d'avant, contre lequel le changement est confirmé. */
    contre: string | null;
  } | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  const selected = sites.find((s) => s.id === siteId) ?? sites[0];

  const analyse = () => {
    if (!selected) return;
    setBusy(true);
    setMesure(null);
    setShowDiff(false);
    fetchChangePair({ data: { lat: selected.lat, lon: selected.lon, radiusKm: selected.radiusKm, ecart } })
      .then(setPair)
      .catch((e: unknown) =>
        setPair({ ok: false, configured: true, reason: e instanceof Error ? e.message : "échec" }),
      )
      .finally(() => setBusy(false));
  };

  useEffect(() => {
    if (!pair || !pair.ok) return;
    let alive = true;
    const run = async () => {
      try {
        const px = pair.px;
        const off = document.createElement("canvas");
        off.width = px;
        off.height = px;
        const octx = off.getContext("2d", { willReadFrequently: true });
        if (!octx) return;
        const pixels = async (url: string) => {
          const img = await loadImage(url);
          octx.clearRect(0, 0, px, px);
          octx.drawImage(img, 0, 0, px, px);
          return octx.getImageData(0, 0, px, px).data;
        };
        // La réflectance si le service la donne (scènes publiques), sinon l'image pour l'œil.
        const reflectance = Boolean(pair.before.reflectanceUrl && pair.after.reflectanceUrl);
        const passage = async (sc: typeof pair.after) => ({
          img: await pixels(sc.reflectanceUrl ?? sc.dataUrl),
          ndvi: sc.ndviUrl ? await pixels(sc.ndviUrl) : null,
          scl: sc.sclUrl ? await pixels(sc.sclUrl) : undefined,
        });
        const ancien = await passage(pair.before);
        const recent = await passage(pair.after);
        const avant = pair.prior?.reflectanceUrl ? await passage(pair.prior) : null;
        if (!alive) return;
        // Avec le NDVI et la classification de l'ESA : le sol nu (orange) séparé de la végétation
        // (vert pâle), nuages, ombres et neige masqués (rien), et ce qui ne se voit pas contre le
        // passage d'avant, passager (bleu-gris).
        const { classe, brut } = mesurerPassages(ancien, recent, avant, px, px, reflectance);
        const res = classe ?? brut;
        const pct = (x: number) => Math.round(x * 1000) / 10;
        setMesure({
          brut: pct(res.changedFrac),
          sol: classe ? pct(classe.solFrac) : null,
          veg: classe ? pct(classe.vegFrac) : null,
          masque: classe && recent.scl && ancien.scl ? pct(classe.masqueFrac) : null,
          zonesHa: classe
            ? classe.zonesSol.slice(0, 3).map((z) => Math.round(hectares(z.area, pair.mpp) * 10) / 10)
            : [],
          passagers: classe && avant ? pct(classe.passagersFrac) : null,
          contre: avant && pair.prior ? pair.prior.from : null,
        });
        const canvas = canvasRef.current;
        if (canvas) {
          canvas.width = px;
          canvas.height = px;
          const ctx = canvas.getContext("2d");
          if (ctx) {
            const out = ctx.createImageData(px, px);
            out.data.set(res.overlay);
            ctx.putImageData(out, 0, 0);
          }
        }
      } catch {
        if (alive) setMesure(null);
      }
    };
    void run();
    return () => {
      alive = false;
    };
  }, [pair]);

  return (
    <div className="space-y-4">
      <SiteManager />

      <section className="space-y-4">
        <div className="space-y-2 rounded-md border border-border bg-surface p-4 hud">
          <div className="flex flex-wrap items-center gap-2">
            <GitCompare className="size-4 text-muted-foreground" aria-hidden />
            <h2 className="text-sm font-medium">Comparateur avant/après · périmètre</h2>
            <Badge tone="default">Sentinel-2 · 10 m</Badge>
          </div>
          <p className="text-sm text-muted-foreground">
            Pas de direct : un satellite ne repasse que tous les quelques jours. On compare donc deux{" "}
            <strong>passages datés</strong> du même cadre, avec leur NDVI (proche infrarouge) qui sépare
            le sol nu de la végétation. Images Sentinel-2 publiques (Microsoft Planetary Computer ; la
            clé Copernicus sert de repli) — le poste ne commande aucun satellite.
            On lit une <strong>piste neuve, un bâtiment,
            un engin apparu</strong> ; jamais une voiture isolée ni une identité (c'est une différence
            d'image, pas une reconnaissance d'objet).
          </p>
          <div className="flex flex-wrap items-end gap-2">
            <label className="flex flex-col gap-1 text-xs text-muted-foreground">
              Site
              <select
                data-change="site"
                value={siteId}
                onChange={(e) => setSiteId(e.target.value)}
                className="rounded-sm border border-border bg-bg px-2 py-1.5 text-sm text-fg"
              >
                {sites.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.label}
                  </option>
                ))}
              </select>
            </label>
            <label className="flex flex-col gap-1 text-xs text-muted-foreground">
              Écart
              <select
                data-change="ecart"
                value={ecart}
                onChange={(e) => setEcart(e.target.value === "45j" ? "45j" : "suivant")}
                className="rounded-sm border border-border bg-bg px-2 py-1.5 text-sm text-fg"
              >
                <option value="suivant">Passage précédent (comme la surveillance)</option>
                <option value="45j">Il y a ~45 jours (la saison s'y mêle)</option>
              </select>
            </label>
            <Button data-change="run" size="sm" variant="outline" disabled={busy} onClick={analyse}>
              {busy ? <Loader2 className="mr-1 size-3.5 animate-spin" /> : null}
              {busy ? "Analyse…" : "Analyser le périmètre"}
            </Button>
            {selected ? (
              <span className="text-xs text-muted-foreground">
                {selected.lat.toFixed(4)}, {selected.lon.toFixed(4)} · rayon ~{selected.radiusKm} km
              </span>
            ) : null}
          </div>
        </div>

        {pair && !pair.ok ? (
          <div className="space-y-2 rounded-md border border-border bg-surface p-4 text-sm">
            <div className="flex items-center gap-2">
              <Badge tone="crit">indisponible</Badge>
              <span className="font-mono text-xs text-crit">{pair.reason}</span>
            </div>
            {!pair.configured ? (
              <>
                <p className="text-xs text-fg">
                  Seconde source : la clé Copernicus (gratuite), qui compose la mosaïque la moins
                  nuageuse de chaque fenêtre.
                </p>
                <ol className="list-decimal space-y-1 pl-4 text-xs text-muted-foreground">
                  <li>
                    Compte gratuit sur dataspace.copernicus.eu, puis un client OAuth (Sentinel Hub &gt;
                    User settings &gt; OAuth clients).
                  </li>
                  <li>Démarrer le poste avec les deux identifiants :</li>
                </ol>
                <pre className="overflow-x-auto rounded-xs bg-bg px-2 py-1.5 font-mono text-[11px] text-fg">
                  AFRICONTROL_SENTINEL_ID=&lt;client id&gt; AFRICONTROL_SENTINEL_SECRET=&lt;secret&gt; npm run dev
                </pre>
                <p className="text-xs text-muted-foreground">
                  Lecture seule : le poste lit des images publiques, il ne commande aucun satellite.
                </p>
              </>
            ) : null}
          </div>
        ) : null}

        {pair && pair.ok ? (
          <div className="space-y-3 rounded-md border border-border bg-surface p-4">
            <div className="flex flex-wrap items-center gap-2 text-xs">
              <Badge tone="ok">ancien</Badge>
              <span className="text-muted-foreground">
                {pair.before.detail ?? `${pair.before.from} → ${pair.before.to}`}
              </span>
              <span className="text-muted-foreground">·</span>
              <Badge tone="warn">récent</Badge>
              <span className="text-muted-foreground">
                {pair.after.detail ?? `${pair.after.from} → ${pair.after.to}`}
              </span>
              <span className="ml-auto text-muted-foreground">~{pair.mpp} m/px</span>
            </div>

            <div className="relative mx-auto aspect-square w-full max-w-[560px] select-none overflow-hidden rounded-md border border-border bg-bg">
              <img
                src={pair.before.dataUrl}
                alt="périmètre, passage ancien"
                className="absolute inset-0 size-full object-cover"
                draggable={false}
              />
              <img
                src={pair.after.dataUrl}
                alt="périmètre, passage récent"
                className="absolute inset-0 size-full object-cover"
                style={{ clipPath: `inset(0 ${100 - swipe}% 0 0)` }}
                draggable={false}
              />
              <canvas
                ref={canvasRef}
                className="pointer-events-none absolute inset-0 size-full object-cover transition-opacity"
                style={{ opacity: showDiff ? 1 : 0 }}
              />
              <div className="pointer-events-none absolute inset-y-0 w-px bg-white/80" style={{ left: `${swipe}%` }} />
              <span className="pointer-events-none absolute left-2 top-2 rounded-xs bg-bg/80 px-1.5 py-0.5 text-[11px] text-fg">
                récent
              </span>
              <span className="pointer-events-none absolute right-2 top-2 rounded-xs bg-bg/80 px-1.5 py-0.5 text-[11px] text-fg">
                ancien
              </span>
            </div>

            <input
              data-change="swipe"
              type="range"
              min={0}
              max={100}
              value={swipe}
              onChange={(e) => setSwipe(Number(e.target.value))}
              className="w-full"
              aria-label="curseur avant/après"
            />

            <div className="flex flex-wrap items-center gap-3">
              <Button
                data-change="diff"
                size="sm"
                variant={showDiff ? "default" : "outline"}
                onClick={() => setShowDiff((v) => !v)}
              >
                {showDiff ? "Masquer le changement" : "Afficher le changement"}
              </Button>
              {mesure ? (
                <span data-change="mesure" className="text-xs text-muted-foreground">
                  Changement : <strong className="text-fg">{pourcent(mesure.brut)}</strong> du cadre
                  {mesure.sol != null ? (
                    <>
                      {" "}— sur sol nu (orange) <strong className="text-fg">{pourcent(mesure.sol)}</strong>
                      {mesure.contre ? `, confirmé contre le passage du ${mesure.contre}` : ""}
                      {mesure.zonesHa.length
                        ? `, plus grandes zones ${mesure.zonesHa.map((h) => `${h.toLocaleString("fr-FR")}\u00a0ha`).join(", ")}`
                        : ""}
                      {mesure.passagers != null && mesure.passagers > 0
                        ? ` ; passager (bleu-gris : seul le passage précédent différait — ombre, nuage non classé, sol mouillé) ${pourcent(mesure.passagers)}`
                        : ""}
                      {" "};{" "}végétation qui sèche ou reverdit (vert pâle) {pourcent(mesure.veg ?? 0)}
                      {mesure.masque != null
                        ? ` ; masqué (nuages, ombres, neige) ${pourcent(mesure.masque)} du cadre`
                        : ""}
                      {mesure.masque != null && mesure.masque > 50
                        ? " — trop masqué pour conclure, la surveillance ne sonne pas"
                        : ""}
                    </>
                  ) : (
                    " (sans NDVI : végétation et sol mêlés)"
                  )}
                  . Différence d'image, à confirmer à l'œil.
                </span>
              ) : null}
            </div>

            <p className="border-t border-border pt-2 text-[11px] text-muted-foreground">
              {pair.source} · 10 m. Deux passages datés, pas un « live ». Le calque allume la
              différence entre les deux passages — ce n'est ni une détection d'objet, ni une
              identification. Réception / lecture seule.
            </p>
          </div>
        ) : null}
      </section>
    </div>
  );
}
