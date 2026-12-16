import { LiveWatch } from "@/components/vigilair/live-watch";
import { WatchPoll } from "@/components/vigilair/watch-poll";
import { GuardWatch } from "@/components/vigilair/guard-watch";
import { ZoneWatch } from "@/components/vigilair/zone-watch";
import { WatchMode } from "@/components/vigilair/watch-mode";
import { IdleLock } from "@/components/vigilair/idle-lock";
import { ChefSealHost } from "@/components/vigilair/chef-seal";
import { useEffect, useRef, useSyncExternalStore } from "react";
import { useCurrentUserState } from "@/lib/auth/use-current-user";
import { allBlobs, blobStats, classerChangement, foregroundDiff, frameHeading, hectares, isGlobalChange, mergeNearbyBlobs, mesurerPassages, partQuiTient, presenceHint, reglageDiff, seuilDuSite } from "@/lib/vigilair/change-diff";
import { createRing, medianBackground, pushLuma, type FrameRing } from "@/lib/vigilair/motion-bg";
import {
  blendSignature,
  DEFAULT_TAMPER_CFG,
  EMPTY_TAMPER,
  framesNearlyIdentical,
  isClearFrame,
  luminanceStats,
  sceneSignature,
  signatureDistance,
  stepTamper,
  type TamperTrack,
} from "@/lib/vigilair/tamper";
import { takeRelearn } from "@/lib/vigilair/tamper-relearn";
import { confirmedTracks, detectOcclusions, isStationary, stepTracker, type Track2D } from "@/lib/vigilair/track2d";
import { inArmWindow, pointInPolygon } from "@/lib/vigilair/zones2d";
import { heurePoste } from "@/lib/vigilair/format";
import { fetchChangePair } from "@/lib/vigilair/live-feeds";
import { fetchDroneFrame } from "@/lib/vigilair/drones-api";
import { chargerImage } from "@/lib/vigilair/drones-dessin";
import { imagePourFond } from "@/lib/vigilair/drones-suivi";
import { dronesSnapshot, dronesServerSnapshot, effectiveUrl, hydrateDrones, scanRangeClient, sourceArmRule, sourceZones, subscribeDrones } from "@/lib/vigilair/drones";
import { hydrateSiteNets, recordSiteScan, siteNetsSnapshot, siteNetsServerSnapshot, subscribeSiteNets } from "@/lib/vigilair/sitenets";
import { MINES } from "@/lib/vigilair/mines";
import { routeHazards } from "@/lib/vigilair/nav";
import { useVigilair } from "@/lib/vigilair/store";
import { startTelemetry } from "@/lib/vigilair/telemetry";
import type { Threat } from "@/lib/vigilair/types";
import { hydrateSensors, sensorsSnapshot, sensorsServerSnapshot, subscribeSensors } from "@/lib/vigilair/ground-sensors";
import { avisAlarmeVue, type Avis } from "@/lib/vigilair/ground-sensors-core";
import { hydrateRoutes } from "@/lib/vigilair/routes";
import { hydrateFromServer, subscribeWatchSites, watchSitesSnapshot, watchSitesServerSnapshot } from "@/lib/vigilair/watch-sites";

/** Survives les changements de route — AppShell se démonte, pas le 1090 ni le quart. */
export function VigilairRuntime() {
  const { user, isPending } = useCurrentUserState();
  if (isPending || !user) return null;
  return (
    <>
      <LiveWatch />
      <TelemetryWatch />
      <WatchPoll />
      <GuardWatch />
      <ZoneWatch />
      <WatchMode />
      <IdleLock />
      <ChefSealHost />
      <WatchSitesHydrate />
      <NavWatch />
      <ChangeWatch />
      <SensorWatch />
      <DroneWatch />
      <SiteNetWatch />
    </>
  );
}

/**
 * Re-scan PÉRIODIQUE des sites distants (plages réseau mémorisées). À chaque tour, balaie chaque site,
 * compare aux caméras vues au tour précédent et SONNE si une caméra est TOMBÉE (disparue) ou si une
 * NOUVELLE est apparue sur le périmètre. C'est de la présence d'ÉQUIPEMENT réseau — jamais d'identité.
 * Silencieux si désactivé ou si aucun site mémorisé. Cadence en minutes (balayage lourd, on espace).
 */
function SiteNetWatch() {
  const on = useVigilair((s) => s.siteNetWatch);
  const cadenceMin = useVigilair((s) => s.siteNetCadenceMin);
  const sectorThreshold = useVigilair((s) => s.siteNetSectorThreshold);
  const pushAlert = useVigilair((s) => s.pushAlert);
  const sites = useSyncExternalStore(subscribeSiteNets, siteNetsSnapshot, siteNetsServerSnapshot);
  const sitesRef = useRef(sites);
  sitesRef.current = sites;
  useEffect(() => {
    void hydrateSiteNets();
  }, []);
  useEffect(() => {
    if (!on) return;
    let cancelled = false;
    const period = Math.max(1, Math.min(120, cadenceMin || 15)) * 60 * 1000;
    const thr = Math.max(2, Math.min(50, Math.round(sectorThreshold) || 2));
    const run = async () => {
      // Tombées de CE cycle agrégées par SECTEUR → détecter une attaque coordonnée (plusieurs caméras
      // d'un même secteur qui lâchent en même temps).
      const bySector = new Map<string, string[]>();
      for (const s of sitesRef.current) {
        if (cancelled) return;
        try {
          const res = await scanRangeClient(s.range);
          if (res.error) continue;
          const addrs = res.cameras.map((c) => `${c.host}:${c.port}`);
          const diff = await recordSiteScan(s.id, addrs);
          if (cancelled) return;
          if (diff.removed.length) {
            const g = (s.group ?? "").trim() || "Sans secteur";
            bySector.set(g, [...(bySector.get(g) ?? []), ...diff.removed]);
          }
          if (diff.removed.length || diff.added.length) {
            const parts: string[] = [];
            if (diff.removed.length) parts.push(`${diff.removed.length} caméra(s) TOMBÉE(S) : ${diff.removed.join(", ")}`);
            if (diff.added.length) parts.push(`${diff.added.length} NOUVELLE(S) : ${diff.added.join(", ")}`);
            pushAlert({
              id: `sitenet-${s.id}-${Date.now()}`,
              trackId: "",
              at: Date.now(),
              level: diff.removed.length ? "critique" : "elevee",
              title: `${s.name} · changement caméras réseau`,
              body: `${parts.join(" · ")}. Présence réseau (équipement) sur le périmètre, sans identité.`,
              acked: false,
            });
          }
        } catch {
          /* site injoignable : on réessaie au prochain tour */
        }
      }
      if (cancelled) return;
      // Alerte SECTEUR : plusieurs caméras d'un même secteur tombées sur ce cycle = possible coordination.
      for (const [g, downs] of bySector) {
        if (downs.length >= thr) {
          pushAlert({
            id: `sitenet-sector-${g}-${Date.now()}`,
            trackId: "",
            at: Date.now(),
            level: "critique",
            title: `${g} · ${downs.length} caméras tombées — attaque coordonnée possible`,
            body: `${downs.length} caméras du secteur hors ligne en même temps (${downs.join(", ")}). Vérifier le secteur / envoyer une patrouille. Présence réseau, sans identité.`,
            acked: false,
          });
        }
      }
    };
    const first = window.setTimeout(() => void run(), 5000);
    const timer = window.setInterval(() => void run(), period);
    return () => {
      cancelled = true;
      window.clearTimeout(first);
      window.clearInterval(timer);
    };
  }, [on, cadenceMin, sectorThreshold, pushAlert]);
  return null;
}

/**
 * Veille MOUVEMENT sur l'imagerie de NOS drones. Pour chaque drone qui expose une image fixe
 * (station sol / nacelle), récupère une trame via le proxy serveur, la compare à la précédente
 * (diff par pixel) et SONNE si une part du cadre a bougé au-delà du seuil. C'est de la détection de
 * MOUVEMENT / PRÉSENCE — jamais d'identification de personne ni de désignation. L'imagerie est une
 * SOURCE D'ANALYSE, pas un fond. Un drone par tick ; silencieux si pas d'URL ou station injoignable.
 */
function DroneWatch() {
  const on = useVigilair((s) => s.droneWatch);
  const threshold = useVigilair((s) => s.droneThreshold);
  const cadence = useVigilair((s) => s.droneCadence);
  const nightOnly = useVigilair((s) => s.droneNightOnly);
  const armFrom = useVigilair((s) => s.droneArmFrom);
  const armTo = useVigilair((s) => s.droneArmTo);
  const pushAlert = useVigilair((s) => s.pushAlert);
  const setDroneMotion = useVigilair((s) => s.setDroneMotion);
  const pushDroneLog = useVigilair((s) => s.pushDroneLog);
  const drones = useSyncExternalStore(subscribeDrones, dronesSnapshot, dronesServerSnapshot);
  const idx = useRef(0);
  /** Fond MULTI-TRAMES par drone (anneau de N trames → médiane) + nombre de trames vues (warmup). */
  const ringRef = useRef<Map<string, FrameRing>>(new Map());
  const warmRef = useRef<Map<string, number>>(new Map());
  const lastAlert = useRef<Map<string, number>>(new Map());
  /** Détection de SABOTAGE : état par caméra, trame précédente, luminance précédente, cooldown. */
  const tamperRef = useRef<Map<string, TamperTrack>>(new Map());
  const prevLumaRef = useRef<Map<string, Uint8Array>>(new Map());
  /** Luminance moyenne de la trame précédente, par caméra : sert à mesurer la BRUTALITÉ d'une chute. */
  const prevMeanRef = useRef<Map<string, number>>(new Map());
  const lastTamper = useRef<Map<string, number>>(new Map());
  /**
   * Dernière trame NETTE de la vue NORMALE, par caméra. C'est LA vraie image : quand l'objectif est
   * couvert ou la caméra détournée, la trame du moment ne montre plus rien — la preuve utile est
   * celle-ci, prise juste avant la neutralisation.
   */
  const lastClearRef = useRef<Map<string, { url: string; at: number }>>(new Map());
  /** Signature de la vue de RÉFÉRENCE apprise par caméra (pour repérer une caméra détournée). */
  const viewRef = useRef<Map<string, number[]>>(new Map());
  /** Trames consécutives où la zone d'une présence immobile est VIDE (→ elle est partie, on libère). */
  const emptyStreak = useRef<Map<string, number>>(new Map());
  /** Pistage multi-cibles, par drone (sans identité) : pistes en cours, prochain id, heure du relevé. */
  const tracksRef = useRef<Map<string, Track2D[]>>(new Map());
  const seedRef = useRef<Map<string, number>>(new Map());
  const lastAt = useRef<Map<string, number>>(new Map());

  useEffect(() => {
    if (!on) return;
    const watched = drones.filter((d) => effectiveUrl(d));
    if (watched.length === 0) return;
    let dead = false;
    const PX = 128;

    // Une caméra retirée laissait derrière elle son fond, ses pistes, sa trame de référence et sa
    // dernière image nette — jamais libérés, et ressuscités tels quels si on réinscrivait le même id.
    // On purge ce qui n'est plus surveillé.
    const vivants = new Set(watched.map((d) => d.id));
    for (const m of [
      ringRef, warmRef, lastAlert, tamperRef, prevLumaRef, prevMeanRef, lastTamper,
      lastClearRef, viewRef, emptyStreak, tracksRef, seedRef, lastAt,
    ]) {
      for (const id of [...m.current.keys()]) if (!vivants.has(id)) m.current.delete(id);
    }

    const norm = (s?: string) => (s ?? "").trim().toLowerCase();
    /** Le site du drone est-il un PÉRIMÈTRE ARMÉ (mine, ou site surveillé armé) ? → alerte critique. */
    const isArmedPerimeter = (site?: string) => {
      const s = norm(site);
      if (!s) return false;
      if (MINES.some((m) => norm(m.short) === s || norm(m.name) === s)) return true;
      return watchSitesSnapshot().some((w) => norm(w.name) === s && w.armed !== false);
    };

    const analyse = async () => {
      if (dead) return;
      const drone = watched[idx.current % watched.length]!;
      idx.current++;
      const url = effectiveUrl(drone)!;
      try {
        const res = await fetchDroneFrame({ data: { url } });
        if (dead) return;
        if (!res.ok || !res.dataUrl) {
          setDroneMotion(drone.id, { pct: null, at: Date.now(), error: res.error ?? "trame indisponible" });
          pushDroneLog(drone.id, { at: Date.now(), ok: false, msg: res.error ?? "trame indisponible" });
          return;
        }
        const img = await chargerImage(res.dataUrl);
        if (dead) return;
        // La même image sert de fond de carte, si le chef a calé cette source.
        void imagePourFond(drone, img);
        const off = document.createElement("canvas");
        off.width = PX;
        off.height = PX;
        const ctx = off.getContext("2d", { willReadFrequently: true });
        if (!ctx) return;
        ctx.drawImage(img, 0, 0, PX, PX);
        const cur = ctx.getImageData(0, 0, PX, PX);

        // SABOTAGE CAMÉRA : l'intrus (souvent interne) qui veut « se passer » de la caméra la NEUTRALISE
        // — objectif couvert/bombé/aspergé (image noire ou uniforme), ou flux gelé/bouclé (trames
        // identiques). On ne reconnaît personne, mais on voit que la surveillance a été sabotée.
        const curLuma = new Uint8Array(PX * PX);
        for (let i = 0, pph = 0; pph < curLuma.length; i += 4, pph++) {
          curLuma[pph] = (cur.data[i]! * 299 + cur.data[i + 1]! * 587 + cur.data[i + 2]! * 114) / 1000;
        }
        const tstats = luminanceStats(curLuma);
        // Chute de luminance depuis la trame précédente : c'est ce qui sépare un objectif qu'on couvre
        // (chute brutale) de la nuit qui tombe (baisse de quelques points par trame).
        const prevMean = prevMeanRef.current.get(drone.id);
        const drop = prevMean == null ? 0 : prevMean - tstats.mean;
        prevMeanRef.current.set(drone.id, tstats.mean);
        const prevL = prevLumaRef.current.get(drone.id);
        const sameAsPrev = prevL ? framesNearlyIdentical(curLuma, prevL) : false;
        prevLumaRef.current.set(drone.id, curLuma);

        // CAMÉRA DÉTOURNÉE : celui qui sait qu'un objectif masqué déclenche l'alerte tourne la caméra
        // (mur, ciel, sol) — image claire et vivante, invisible aux deux tests ci-dessus. On compare donc
        // le MOTIF de la scène à la vue de référence apprise. Le motif est centré avant comparaison : le
        // jour qui tombe ou un phare ne compte pas, seule la géométrie de la vue compte.
        const clear = isClearFrame(tstats);
        const sig = sceneSignature(curLuma, PX);
        if (takeRelearn(drone.id)) viewRef.current.delete(drone.id); // l'opérateur a re-visé volontairement
        const refSig = viewRef.current.get(drone.id);
        let sigFar = false;
        if (clear) {
          if (!refSig) viewRef.current.set(drone.id, sig); // première vue nette = vue de référence
          else sigFar = signatureDistance(refSig, sig) >= DEFAULT_TAMPER_CFG.movedDist;
        }
        // La preuve, c'est la dernière trame nette de la vue NORMALE : on ne la remplace pas par une
        // trame d'une vue déjà suspecte, sinon on perdrait justement l'image qui sert à quelque chose.
        if (clear && !sigFar) lastClearRef.current.set(drone.id, { url: res.dataUrl, at: Date.now() });

        const tam = stepTamper(tamperRef.current.get(drone.id) ?? EMPTY_TAMPER, { mean: tstats.mean, variance: tstats.variance, sameAsPrev, sigFar, drop });
        tamperRef.current.set(drone.id, tam.track);
        if (tam.verdict) {
          const label = tam.verdict === "figee" ? "figée" : tam.verdict === "deplacee" ? "déplacée" : "masquée";
          // LA VRAIE IMAGE : la trame du moment ne montre plus rien d'exploitable (noire, bâchée, ou
          // tournée vers un mur). Ce qu'il faut à l'opérateur, c'est la dernière vue NETTE d'avant la
          // neutralisation — c'est elle qui part en preuve (et dans le dossier PDF). La trame du moment
          // reste attachée à côté : elle prouve que la caméra a bien été neutralisée.
          const shot = lastClearRef.current.get(drone.id);
          setDroneMotion(drone.id, {
            pct: null,
            at: Date.now(),
            tamper: tam.verdict,
            note: `sabotage : ${tam.reason}`,
            frame: shot?.url ?? res.dataUrl,
            frameAt: shot?.at,
            tamperFrame: res.dataUrl,
            level: "critique",
          });
          pushDroneLog(drone.id, { at: Date.now(), ok: false, msg: `sabotage : caméra ${label}` });
          const lastT = lastTamper.current.get(drone.id) ?? 0;
          if (Date.now() - lastT > 5 * 60 * 1000) {
            lastTamper.current.set(drone.id, Date.now());
            const quoi =
              tam.verdict === "deplacee"
                ? "La caméra ne regarde plus ce qu'elle surveillait"
                : "La caméra est neutralisée";
            const preuve = shot
              ? ` Dernière image nette conservée : ${new Date(shot.at).toLocaleTimeString("fr-FR")} — à lire à l'œil dans « Capture ».`
              : " Aucune image nette n'avait encore été prise sur cette source.";
            pushAlert({
              id: `tamper-${drone.id}-${Date.now()}`,
              trackId: "",
              at: Date.now(),
              level: "critique",
              title: `${drone.name} · SABOTAGE caméra (${label})`,
              body: `${tam.reason}. ${quoi} — quelqu'un cherche peut-être à passer sans être filmé (intrus interne ?). Vérifier sur place / envoyer une patrouille.${preuve} Détection de signal, sans identité.`,
              acked: false,
            });
            navBeep();
          }
          return; // caméra neutralisée : on n'analyse pas le mouvement et on ne nourrit pas le fond
        }
        // Rien d'anormal : la vue de référence suit la dérive LÉGITIME de la scène (végétation, saisons,
        // véhicule garé pour de bon). On n'adapte QUE sur une vue qui colle encore à la référence : sinon
        // la référence glisserait vers la vue suspecte pendant le délai de grâce et affaiblirait la
        // détection — une vue sabotée ne devient jamais la nouvelle normale toute seule.
        if (clear && !sigFar && refSig) viewRef.current.set(drone.id, blendSignature(refSig, sig));

        // Fond MULTI-TRAMES : la médiane des N dernières trames. Un objet qui traverse ne décale pas
        // la médiane, un éclair d'une trame est rejeté → détection plus stable, sans bandes.
        let ring = ringRef.current.get(drone.id);
        if (!ring) {
          ring = createRing(PX * PX, 5);
          pushLuma(ring, cur.data);
          ringRef.current.set(drone.id, ring);
          warmRef.current.set(drone.id, 0);
          setDroneMotion(drone.id, { pct: null, at: Date.now() });
          return;
        }
        const bg = medianBackground(ring);
        const WARMUP = 3;
        const warm = (warmRef.current.get(drone.id) ?? 0) + 1;
        warmRef.current.set(drone.id, warm);
        const diff = foregroundDiff(bg, cur.data, PX, PX, { threshold: 34, mask: true });
        if (warm <= WARMUP) {
          // La fenêtre se remplit : on ne mesure pas encore, on nourrit juste le fond.
          pushLuma(ring, cur.data);
          setDroneMotion(drone.id, { pct: null, at: Date.now() });
          return;
        }
        const pct = Math.round(diff.changedFrac * 1000) / 10;
        const now2 = Date.now();
        const prevAt = lastAt.current.get(drone.id) ?? now2 - (Math.max(2, cadence || 15) * 1000);
        const dt = Math.max(0.2, (now2 - prevAt) / 1000);
        lastAt.current.set(drone.id, now2);
        // maxMisses 4 : une piste survit à un croisement court ; stationaryGrace énorme : une présence
        // immobile est tenue indéfiniment (on la libère nous-mêmes quand sa zone redevient vide).
        const TRK = { gate: PX * 0.4, maxMisses: 4, maxTrail: 8, stillEps: 3, stationaryGrace: 100000 };

        // PARADE ÉCLAIRAGE : un basculement GLOBAL (exposition, voile, nuage, phare) fait virer une
        // énorme part du cadre d'un coup. La médiane rejette déjà un flash bref ; ici on n'alerte pas
        // et on laisse la fenêtre absorber un vrai changement durable.
        if (isGlobalChange(diff.changedFrac)) {
          pushLuma(ring, cur.data);
          const coast = stepTracker(tracksRef.current.get(drone.id) ?? [], [], seedRef.current.get(drone.id) ?? 1, TRK);
          tracksRef.current.set(drone.id, coast.tracks);
          seedRef.current.set(drone.id, coast.nextId);
          setDroneMotion(drone.id, { pct, at: now2, note: "variation d'éclairage — ré-étalonnage" });
          return;
        }

        const stats = diff.mask ? blobStats(diff.mask, PX, PX, 6) : { count: 0, totalChanged: 0, largest: null };
        const hint = presenceHint(stats.largest, PX, PX);

        // Pistage MULTI-CIBLES par soustraction de fond (sans identité) : un objet = une zone à sa
        // position → recollage minime. On attache une SIGNATURE D'APPARENCE (luminance moyenne + aire)
        // à chaque zone, pour désambiguïser au croisement — « le plus clair/grand », jamais « qui ».
        const meanLum = (b: { x0: number; y0: number; x1: number; y1: number }) => {
          let s = 0;
          let n = 0;
          for (let y = b.y0; y <= b.y1; y++)
            for (let x = b.x0; x <= b.x1; x++) {
              const p = (y * PX + x) * 4;
              s += 0.299 * cur.data[p]! + 0.587 * cur.data[p + 1]! + 0.114 * cur.data[p + 2]!;
              n++;
            }
          return n ? s / n : 0;
        };
        // Zones d'intérêt (plusieurs secteurs possibles) : ne garder que les présences DANS L'UNE
        // d'elles (ignore la route). Aucune zone = toute l'image surveillée.
        const zones = sourceZones(drone);
        const detections = (diff.mask ? mergeNearbyBlobs(allBlobs(diff.mask, PX, PX, 6), 3) : [])
          .filter((b) => zones.length === 0 || zones.some((z) => pointInPolygon({ x: b.cx / PX, y: b.cy / PX }, z)))
          .map((b) => ({ cx: b.cx, cy: b.cy, lum: meanLum(b), area: b.area }));
        const prevTracks = tracksRef.current.get(drone.id) ?? [];
        const occ = detectOcclusions(prevTracks, detections, TRK.gate);
        const stepped = stepTracker(prevTracks, detections, seedRef.current.get(drone.id) ?? 1, { ...TRK, appearanceWeight: 0.15 });
        let confirmed = confirmedTracks(stepped.tracks, 2, TRK.stationaryGrace);

        // LIBÉRATION d'une présence immobile : tant que sa zone montre de l'avant-plan, on la tient ;
        // dès qu'elle est VIDE plusieurs trames (l'objet est vraiment parti), on l'abandonne.
        const regionDensity = (m: Uint8Array, cx: number, cy: number, r: number) => {
          let on = 0;
          let tot = 0;
          const x0 = Math.max(0, Math.round(cx) - r);
          const x1 = Math.min(PX - 1, Math.round(cx) + r);
          const y0 = Math.max(0, Math.round(cy) - r);
          const y1 = Math.min(PX - 1, Math.round(cy) + r);
          for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) { tot++; on += m[y * PX + x] ? 1 : 0; }
          return tot ? on / tot : 0;
        };
        const released = new Set<number>();
        const RELEASE = 4;
        for (const t of confirmed) {
          const key = `${drone.id}:${t.id}`;
          if (!isStationary(t)) { emptyStreak.current.delete(key); continue; }
          const empty = !diff.mask || regionDensity(diff.mask, t.cx, t.cy, 8) < 0.03;
          const s = empty ? (emptyStreak.current.get(key) ?? 0) + 1 : 0;
          emptyStreak.current.set(key, s);
          if (s >= RELEASE) { released.add(t.id); emptyStreak.current.delete(key); }
        }
        const keptTracks = released.size > 0 ? stepped.tracks.filter((t) => !released.has(t.id)) : stepped.tracks;
        tracksRef.current.set(drone.id, keptTracks);
        seedRef.current.set(drone.id, stepped.nextId);
        if (released.size > 0) confirmed = confirmed.filter((t) => !released.has(t.id));

        // GEL du fond sous TOUTE piste confirmée : sa zone ne nourrit jamais la médiane. Un objet en
        // mouvement ne pollue donc pas le fond sur son passage, et surtout un intrus qui se FIGE reste
        // de l'avant-plan — donc TENU indéfiniment — jusqu'à ce qu'il reparte (zone vide → libérée).
        let freeze: Uint8Array | undefined;
        const still = confirmed;
        if (still.length > 0) {
          freeze = new Uint8Array(PX * PX);
          const r = 10;
          for (const t of still) {
            const x0 = Math.max(0, Math.round(t.cx) - r);
            const x1 = Math.min(PX - 1, Math.round(t.cx) + r);
            const y0 = Math.max(0, Math.round(t.cy) - r);
            const y1 = Math.min(PX - 1, Math.round(t.cy) + r);
            for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) freeze[y * PX + x] = 1;
          }
        }
        pushLuma(ring, cur.data, bg, freeze);

        const whereOf = (cx: number, cy: number) => {
          const hx = cx / PX < 0.34 ? "gauche" : cx / PX > 0.66 ? "droite" : "centre";
          const hy = cy / PX < 0.34 ? "haut" : cy / PX > 0.66 ? "bas" : "milieu";
          return `${hy}-${hx}`;
        };
        const tracksOut = confirmed
          .map((t) => ({
            id: t.id,
            heading: frameHeading(t.vx, t.vy),
            speed: Math.round(((Math.hypot(t.vx, t.vy) / PX) * 100 / dt) * 10) / 10,
            where: whereOf(t.cx, t.cy),
            stationary: isStationary(t),
            dwell: isStationary(t) ? Math.round((t.still ?? 0) * dt) : undefined,
          }))
          .sort((a, b) => a.id - b.id);
        // Piste principale (la plus établie) pour l'affichage compact.
        const primary = confirmed.slice().sort((a, b) => b.hits - a.hits)[0];
        const heading = primary ? frameHeading(primary.vx, primary.vy) : undefined;
        const speed = primary
          ? Math.round(((Math.hypot(primary.vx, primary.vy) / PX) * 100 / dt) * 10) / 10
          : undefined;
        const note = occ > 0 ? "croisement de pistes (un id peut s'échanger)" : undefined;

        // Capture de preuve en PLEINE RÉSOLUTION (plafonnée) : l'image NETTE de la caméra, pour que
        // l'agent la lise/zoome lui-même, avec de fines annotations (boîtes + trace + labels). Pas de
        // voile orange qui masquerait la scène. L'œil humain lit — aucune reconnaissance.
        let frame: string | undefined;
        try {
          const natW = img.naturalWidth || PX;
          const natH = img.naturalHeight || PX;
          const capScale = Math.min(1, 960 / Math.max(natW, natH));
          const capW = Math.max(1, Math.round(natW * capScale));
          const capH = Math.max(1, Math.round(natH * capScale));
          const sx = capW / PX; // la grille d'analyse (128²) → résolution capture (indépendant X/Y)
          const sy = capH / PX;
          const comp = document.createElement("canvas");
          comp.width = capW;
          comp.height = capH;
          const cctx = comp.getContext("2d");
          if (cctx) {
            cctx.drawImage(img, 0, 0, capW, capH);
            if (stats.largest) {
              cctx.strokeStyle = "rgba(120,230,160,0.95)";
              cctx.lineWidth = 2;
              cctx.strokeRect(stats.largest.x0 * sx, stats.largest.y0 * sy, (stats.largest.x1 - stats.largest.x0 + 1) * sx, (stats.largest.y1 - stats.largest.y0 + 1) * sy);
            }
            cctx.font = `${Math.max(10, Math.round(11 * sy))}px monospace`;
            for (const t of confirmed) {
              if (t.trail.length >= 2) {
                cctx.strokeStyle = "rgba(120,200,255,0.9)";
                cctx.lineWidth = 1.5;
                cctx.beginPath();
                cctx.moveTo(t.trail[0]!.x * sx, t.trail[0]!.y * sy);
                for (let i = 1; i < t.trail.length; i++) cctx.lineTo(t.trail[i]!.x * sx, t.trail[i]!.y * sy);
                cctx.stroke();
              }
              cctx.fillStyle = "rgba(120,200,255,0.95)";
              cctx.beginPath();
              cctx.arc(t.cx * sx, t.cy * sy, 3, 0, Math.PI * 2);
              cctx.fill();
              cctx.fillText(`T${t.id}`, Math.min(capW - 16, t.cx * sx + 5), Math.max(11, t.cy * sy - 5));
            }
            frame = comp.toDataURL("image/jpeg", 0.85);
          }
        } catch {
          /* capture indisponible : l'alerte et les chiffres suffisent */
        }

        const armed = pct >= threshold && isArmedPerimeter(drone.site);
        const level: "elevee" | "critique" = armed ? "critique" : "elevee";
        const armedShown = pct >= threshold || confirmed.length > 0; // une présence immobile peut tenir sans % de mouvement
        setDroneMotion(drone.id, {
          pct,
          at: Date.now(),
          zones: stats.count,
          targets: confirmed.length,
          tracks: tracksOut,
          hint: hint.hint,
          where: hint.where,
          heading,
          speed,
          note,
          frame,
          level: armedShown ? level : undefined,
        });
        pushDroneLog(drone.id, {
          at: now2,
          ok: true,
          msg: `${pct}% · ${confirmed.length} piste${confirmed.length > 1 ? "s" : ""}${note ? ` · ${note}` : ""}`,
        });

        // ARMEMENT DE NUIT : hors de la fenêtre horaire, on continue à suivre et journaliser, mais on
        // N'ALERTE PAS. La règle PROPRE à la source (par emplacement) l'emporte sur le réglage global.
        // L'heure du POSTE (celle du bandeau), pas celle du PC : un PC réglé en UTC décalait la
        // fenêtre d'une heure.
        const rule = sourceArmRule(drone, { nightOnly, from: armFrom, to: armTo });
        const armedTime = !rule.nightOnly || inArmWindow(heurePoste(Date.now()), rule.from, rule.to);
        if (armedTime && (pct >= threshold || confirmed.length > 0)) {
          const last = lastAlert.current.get(drone.id) ?? 0;
          if (Date.now() - last > 10 * 60 * 1000) {
            lastAlert.current.set(drone.id, Date.now());
            const nT = tracksOut.length;
            const pistesTxt = nT > 0 ? `${nT} piste${nT > 1 ? "s" : ""} · ` : `${hint.hint} · `;
            const detail = tracksOut
              .slice(0, 3)
              .map((t) => `T${t.id} ${t.stationary ? `immobile${t.dwell ? ` ${t.dwell}s` : ""}` : `→ ${t.heading}${t.speed ? ` ${t.speed}%/s` : ""}`}`)
              .join(" · ");
            const occTxt = note ? ` · ${note}` : "";
            const patrol = armed ? " · périmètre armé : vérifier la capture, envoyer une patrouille" : "";
            pushAlert({
              id: `drone-motion-${drone.id}-${Date.now()}`,
              trackId: "",
              at: Date.now(),
              level,
              title: armed ? "Présence sur périmètre armé (drone)" : "Mouvement détecté (imagerie drone)",
              body: `${drone.name} · ${pct}% du cadre · ${pistesTxt}${detail || hint.where}${occTxt} · ${drone.site || "site"}${patrol} · suivi/présence, identification à l'œil sur la capture`,
              acked: false,
            });
            navBeep();
          }
        }
      } catch {
        if (!dead) setDroneMotion(drone.id, { pct: null, at: Date.now(), error: "analyse impossible" });
      }
    };

    const everyMs = Math.max(2, cadence || 15) * 1000; // cadence réglable (rapproché = suivi quasi continu)
    const first = window.setTimeout(() => void analyse(), 4000);
    const timer = window.setInterval(() => void analyse(), everyMs);
    return () => {
      dead = true;
      window.clearTimeout(first);
      window.clearInterval(timer);
    };
  }, [on, threshold, cadence, nightOnly, armFrom, armTo, drones, pushAlert, setDroneMotion, pushDroneLog]);

  return null;
}

/**
 * Capteurs sol : la liste relue sur le poste toutes les 3 s. Une alarme, une panne ou un silence
 * sonnent au bandeau avec le texte et l'id de la veille du serveur, qui les a déjà dits au chef ; une
 * alarme finie entre deux lectures aussi (son début change). À l'ouverture : l'état présent seul.
 */
function SensorWatch() {
  const sensors = useSyncExternalStore(subscribeSensors, sensorsSnapshot, sensorsServerSnapshot);
  const pushAlert = useVigilair((s) => s.pushAlert);
  const vus = useRef<Set<string>>(new Set());
  const alarmeVue = useRef<Map<string, number | null>>(new Map());
  useEffect(() => {
    void hydrateSensors();
    const t = window.setInterval(() => void hydrateSensors(), 3000);
    return () => window.clearInterval(t);
  }, []);
  useEffect(() => {
    const sonner = (a: Avis | null) => {
      if (!a || vus.current.has(a.id)) return;
      vus.current.add(a.id);
      pushAlert({
        id: a.id,
        trackId: "",
        at: Date.now(),
        level: a.niveau === "info" ? "faible" : a.niveau,
        title: a.titre,
        body: a.corps,
        acked: false,
      });
    };
    for (const s of sensors) {
      sonner(s.avis);
      if (!alarmeVue.current.has(s.id)) {
        alarmeVue.current.set(s.id, s.derniereAlarme);
      } else if (s.derniereAlarme !== alarmeVue.current.get(s.id)) {
        alarmeVue.current.set(s.id, s.derniereAlarme);
        sonner(avisAlarmeVue(s));
      }
    }
  }, [sensors, pushAlert]);
  return null;
}

type ZonePx = { x0: number; y0: number; x1: number; y1: number };

/** Ce que la surveillance lit d'un site au dernier passage. */
type VuSite = {
  /** La plus grande zone de sol nu changé, confirmée contre le passage d'avant (ha). */
  ha: number;
  /** Les jours du passage précédent, du récent, et du passage d'avant s'il y en a un. */
  avant: string;
  apres: string;
  contre: string | null;
  zone: ZonePx | null;
  /** Une zone apparue au passage précédent tient-elle au récent ? null si on ne peut pas juger. */
  juger: (zone: ZonePx) => { part: number; jugeable: number } | null;
};

/**
 * Scanne un site : la plus grande zone de SOL NU qui a changé entre le dernier passage Sentinel-2
 * net et le précédent, CONFIRMÉE contre le passage d'avant (une ombre ou un nuage du seul passage
 * précédent ne compte pas), en hectares, et les dates. Le NDVI écarte la végétation qui sèche ou
 * reverdit ; sans NDVI (repli sur les composites Copernicus), toute zone changée compte. null si
 * pas de paire, ou si moins de la moitié du cadre est comparable.
 */
async function scanSiteChange(lat: number, lon: number, radiusKm: number): Promise<VuSite | null> {
  const pair = await fetchChangePair({ data: { lat, lon, radiusKm, ecart: "suivant" } });
  if (!pair.ok) return null;
  const px = pair.px;
  const off = document.createElement("canvas");
  off.width = px;
  off.height = px;
  const ctx = off.getContext("2d", { willReadFrequently: true });
  if (!ctx) return null;
  const pixels = async (url: string) => {
    const img = await chargerImage(url);
    ctx.clearRect(0, 0, px, px);
    ctx.drawImage(img, 0, 0, px, px);
    return ctx.getImageData(0, 0, px, px).data;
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
  const { classe, brut, contreAvant } = mesurerPassages(ancien, recent, avant, px, px, reflectance);
  // Moins de la moitié du cadre comparable aux deux dates (nuages, ombres, neige) : on ne conclut
  // pas, on ne sonne pas.
  if (classe && classe.masqueFrac > 0.5) return null;
  const zones = classe
    ? classe.zonesSol
    : allBlobs(brut.mask!, px, px, 4).sort((x, y) => y.area - x.area);
  const z = zones[0];
  return {
    ha: Math.round(hectares(z?.area ?? 0, pair.mpp) * 10) / 10,
    avant: pair.before.from,
    apres: pair.after.from,
    contre: avant ? (pair.prior?.from ?? null) : null,
    zone: z ? { x0: z.x0, y0: z.y0, x1: z.x1, y1: z.y1 } : null,
    juger: (zone) => {
      if (!avant?.ndvi || !ancien.ndvi || !contreAvant) return null;
      // La zone est apparue entre le passage d'avant et le précédent ; tient-elle au récent ?
      const apparu = classerChangement(avant.img, ancien.img, avant.ndvi, ancien.ndvi, px, px, {
        ...reglageDiff(reflectance),
        sclAvant: avant.scl,
        sclApres: ancien.scl,
      });
      return partQuiTient(apparu, contreAvant, zone, px);
    },
  };
}

/**
 * Ce que chaque site change d'habitude, d'un passage à l'autre : la plus grande zone de sol nu
 * changé (ha) de ses dernières paires, gardée dans ce navigateur (12 au plus par site). Illisible
 * ou indisponible : rien, et le seuil réglé s'applique seul.
 */
const CLE_HABITUEL = "vigilair-changement-habituel";
type Habituel = Record<string, { apres: string; ha: number }[]>;
function lireHabituel(): Habituel {
  try {
    const j = JSON.parse(localStorage.getItem(CLE_HABITUEL) ?? "{}") as Habituel;
    return j && typeof j === "object" ? j : {};
  } catch {
    return {};
  }
}
function noterHabituel(site: string, apres: string, ha: number): void {
  try {
    const h = lireHabituel();
    const l = (h[site] ?? []).filter((x) => x.apres !== apres);
    l.push({ apres, ha });
    h[site] = l.slice(-12);
    localStorage.setItem(CLE_HABITUEL, JSON.stringify(h));
  } catch {
    /* stockage plein ou interdit : la mesure reste valable, seule l'habitude manque */
  }
}

/** Une mesure levée (ombre, nuage non classé) ne dit rien de l'habitude du site : on l'oublie. */
function oublierHabituel(site: string, apres: string): void {
  try {
    const h = lireHabituel();
    if (!h[site]) return;
    h[site] = h[site].filter((x) => x.apres !== apres);
    localStorage.setItem(CLE_HABITUEL, JSON.stringify(h));
  } catch {
    /* stockage interdit : l'habitude garde la mesure */
  }
}

/**
 * Les zones PROBABLES en attente de leur passage suivant, une par site : le jour où elle est
 * apparue, sa surface, sa boîte en pixels du cadre. Gardées dans ce navigateur.
 */
const CLE_ATTENTE = "vigilair-changement-attente";
type Attente = { apres: string; ha: number; zone: ZonePx };
function lireAttentes(): Record<string, Attente> {
  try {
    const j = JSON.parse(localStorage.getItem(CLE_ATTENTE) ?? "{}") as Record<string, Attente>;
    return j && typeof j === "object" ? j : {};
  } catch {
    return {};
  }
}
function noterAttente(site: string, a: Attente | null): void {
  try {
    const t = lireAttentes();
    if (a) t[site] = a;
    else delete t[site];
    localStorage.setItem(CLE_ATTENTE, JSON.stringify(t));
  } catch {
    /* stockage interdit : la zone ne sera pas jugée au passage suivant */
  }
}

/**
 * Surveillance CHANGEMENT auto : passe en revue les sites (miniers + ajoutés), un toutes les 3 min,
 * compare le dernier passage Sentinel-2 net au précédent et à celui d'avant, et signale PROBABLE une
 * zone de sol nu au-dessus du seuil du site ; au passage suivant, CONFIRMÉ ou LEVÉ. Détection de
 * CHANGEMENT, pas d'objet ni d'identité.
 */
function ChangeWatch() {
  const on = useVigilair((s) => s.changeWatch);
  const threshold = useVigilair((s) => s.changeThreshold);
  const pushAlert = useVigilair((s) => s.pushAlert);
  const custom = useSyncExternalStore(subscribeWatchSites, watchSitesSnapshot, watchSitesServerSnapshot);
  const idx = useRef(0);
  const lastAlert = useRef<Map<string, number>>(new Map());

  useEffect(() => {
    if (!on) return;
    const sites = [
      ...MINES.map((m) => ({ id: m.id, name: m.short, lat: m.lat, lon: m.lon, radiusKm: m.radiusKm })),
      ...custom.map((s) => ({ id: s.id, name: s.name, lat: s.lat, lon: s.lon, radiusKm: s.radiusKm })),
    ];
    if (sites.length === 0) return;
    let dead = false;
    const scan = async () => {
      if (dead) return;
      const site = sites[idx.current % sites.length]!;
      idx.current++;
      let vu: Awaited<ReturnType<typeof scanSiteChange>> = null;
      try {
        vu = await scanSiteChange(site.lat, site.lon, site.radiusKm);
      } catch {
        vu = null;
      }
      if (dead || vu == null) return;
      const alerte = (cle: string, level: "faible" | "moderee" | "elevee", title: string, body: string) => {
        if (lastAlert.current.has(cle)) return;
        lastAlert.current.set(cle, Date.now());
        pushAlert({
          id: `site-change-${site.id}-${Date.now()}`,
          trackId: "",
          at: Date.now(),
          level,
          title,
          body,
          acked: false,
          lat: site.lat,
          lon: site.lon,
        });
      };
      const ha = (x: number) => `${x.toLocaleString("fr-FR")} ha`;
      // 1) La zone probable du passage d'avant se juge au passage suivant : elle tient (fosse,
      //    piste, bâtiment) ou elle a disparu (ombre, nuage non classé, sol mouillé, poussière).
      const attente = lireAttentes()[site.id];
      if (attente && attente.apres === vu.avant) {
        noterAttente(site.id, null);
        const j = vu.juger(attente.zone);
        const cle = `${site.id}:juge:${attente.apres}`;
        if (j && j.jugeable >= 0.25 && j.part >= 0.5)
          alerte(
            cle,
            "elevee",
            "Changement confirmé au site",
            `${site.name} · la zone de ${ha(attente.ha)} apparue au passage du ${attente.apres} est toujours là au passage du ${vu.apres} (${Math.round(j.part * 100)} % de ses pixels, Sentinel-2) · ouvrir le comparateur avant/après`,
          );
        else if (j && j.jugeable >= 0.25) {
          oublierHabituel(site.id, attente.apres);
          alerte(
            cle,
            "faible",
            "Changement levé au site",
            `${site.name} · la zone de ${ha(attente.ha)} du passage du ${attente.apres} a disparu au passage du ${vu.apres} : passagère (ombre, nuage non classé, sol mouillé, poussière)`,
          );
        } else
          alerte(
            cle,
            "faible",
            "Changement non jugé au site",
            `${site.name} · la zone de ${ha(attente.ha)} du passage du ${attente.apres} n'a pas pu être jugée au passage du ${vu.apres} (trop masqué) · à revoir au comparateur`,
          );
      } else if (attente && attente.apres < vu.avant) {
        // Plus jugeable : un passage net a manqué entre-temps.
        noterAttente(site.id, null);
      }
      // 2) Le passage récent : une zone de sol nu, confirmée contre le passage d'avant, au-dessus du
      //    seuil du site (le réglage, ou deux fois ce qu'il change d'habitude) est PROBABLE ; le
      //    passage suivant la confirme ou la lève.
      const habituel = (lireHabituel()[site.id] ?? []).filter((x) => x.apres !== vu.apres).map((x) => x.ha);
      const seuil = seuilDuSite(threshold, habituel);
      noterHabituel(site.id, vu.apres, vu.ha);
      if (vu.ha >= seuil && vu.zone) {
        // Une alerte par site et par paire de passages : la même paire revient à chaque tour tant
        // qu'aucun nouveau passage net n'est arrivé (tous les 2 à 5 jours) ; elle ne resonne pas.
        const cle = `${site.id}:${vu.avant}:${vu.apres}`;
        if (!lastAlert.current.has(cle)) noterAttente(site.id, { apres: vu.apres, ha: vu.ha, zone: vu.zone });
        alerte(
          cle,
          "moderee",
          "Changement probable au site",
          `${site.name} · ${ha(vu.ha)} de sol nu ont changé au passage du ${vu.apres} contre celui du ${vu.avant}${vu.contre ? ` et celui du ${vu.contre}` : ""} (Sentinel-2)${seuil > threshold ? ` · d'habitude ${ha(seuil / 2)}` : ""} · confirmé ou levé au passage suivant · ouvrir le comparateur avant/après`,
        );
      }
    };
    const first = window.setTimeout(() => void scan(), 8000);
    const timer = window.setInterval(() => void scan(), 180_000); // un site toutes les 3 min
    return () => {
      dead = true;
      window.clearTimeout(first);
      window.clearInterval(timer);
    };
  }, [on, threshold, custom, pushAlert]);

  return null;
}

/** Bip court (WebAudio) — deux tons descendants. Silencieux si le navigateur bloque le son. */
function navBeep() {
  try {
    const AC = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AC) return;
    const ctx = new AC();
    const o = ctx.createOscillator();
    const g = ctx.createGain();
    o.type = "sine";
    g.gain.value = 0.07;
    o.connect(g);
    g.connect(ctx.destination);
    o.frequency.setValueAtTime(880, ctx.currentTime);
    o.frequency.setValueAtTime(620, ctx.currentTime + 0.16);
    o.start();
    o.stop(ctx.currentTime + 0.32);
    window.setTimeout(() => void ctx.close().catch(() => undefined), 600);
  } catch {
    /* pas de son disponible : l'alerte visuelle suffit */
  }
}

/**
 * Surveille la ROUTE ACTIVE : quand un phénomène réel surgit à moins de 25 km de l'axe (et qu'il
 * n'y était pas), pousse une alerte dans le bandeau et sonne (si l'alarme est armée). Toujours monté,
 * donc ça guide même quand on n'est pas sur l'onglet Navigation. Réception seule.
 */
function NavWatch() {
  const navRoute = useVigilair((s) => s.navRoute);
  const phenomena = useVigilair((s) => s.phenomena);
  const navAlarm = useVigilair((s) => s.navAlarm);
  const pushAlert = useVigilair((s) => s.pushAlert);
  const seen = useRef<Set<string>>(new Set());
  const sig = useRef<string>("");

  useEffect(() => {
    if (!navRoute || navRoute.points.length < 2) {
      seen.current.clear();
      sig.current = "";
      return;
    }
    // Clé POSITIONNELLE (lieu + type) : un même foyer ne re-sonne pas même si son id change d'un relevé à l'autre.
    const keyOf = (h: { kind: string; lat: number; lon: number }) => `${h.kind}:${h.lat.toFixed(2)},${h.lon.toFixed(2)}`;
    const haz = routeHazards(
      navRoute.points,
      phenomena.map((p) => ({ id: p.id, kind: p.kind, level: p.level, lat: p.lat, lon: p.lon, title: p.title })),
      25,
      5,
    );
    const nextSig = JSON.stringify(navRoute.points);
    if (nextSig !== sig.current) {
      // route changée : on repart sur un suivi neuf (les obstacles présents ne re-sonnent pas en boucle)
      sig.current = nextSig;
      seen.current = new Set(haz.map(keyOf));
      return;
    }
    const fresh = haz.filter((h) => !seen.current.has(keyOf(h)));
    for (const h of haz) seen.current.add(keyOf(h));
    if (fresh.length > 0) {
      const h0 = fresh[0]!;
      pushAlert({
        id: `nav-haz-${keyOf(h0)}`,
        trackId: "",
        at: Date.now(),
        level: (h0.level as Threat) ?? "elevee",
        title: "Obstacle sur la route active",
        body: `${h0.title} · à ${Math.round(h0.alongKm)} km sur l'axe · ${Math.round(h0.offsetKm)} km à ${h0.side} · dévier ou demi-tour`,
        acked: false,
        lat: h0.lat,
        lon: h0.lon,
      });
      if (navAlarm) navBeep();
    }
  }, [navRoute, phenomena, navAlarm, pushAlert]);

  return null;
}

/** Fraîcheur des liaisons, historique court et fil d'événements de la console. */
function TelemetryWatch() {
  useEffect(() => startTelemetry(), []);
  return null;
}

/** Charge les sites surveillés partagés du poste au démarrage, et re-synchronise au retour de focus. */
function WatchSitesHydrate() {
  useEffect(() => {
    const sync = () => {
      void hydrateFromServer();
      void hydrateRoutes();
      void hydrateSensors();
      void hydrateDrones();
    };
    sync();
    window.addEventListener("focus", sync);
    return () => window.removeEventListener("focus", sync);
  }, []);
  return null;
}
