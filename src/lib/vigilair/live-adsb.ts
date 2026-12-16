/** 1090ES dump1090 / readsb — fusion en pistes AfriControl. AfriControl n'émet pas. */

import type { Phenomenon } from "./capture";
import { PLATFORM_BY_ID } from "./catalog.ts";
import { droneDeclare } from "./drones-oaci.ts";
import type { DroneEntendu } from "./drones-entendus.ts";
import {
  checkJump,
  coastRadiusKm,
  deadReckon,
  DEFAULT_COAST_CFG,
  DUP_ADDR_RUN,
  FRESH_S,
  noteJump,
  stepCoast,
  suspectActive,
} from "./coast.ts";
import { idStatut, observationNouvelle, typeConnuDe } from "./id-confiance.ts";
import {
  altAged,
  declaredRcKm,
  gnssDegraded,
  JAM_MIN_SAMPLE,
  posSourceOf,
  type PosSource,
} from "./integrity.ts";
import { FRIEND_BY_ID } from "./catalog-friends.ts";
import { AO, haversineKm, theaterOf } from "./geo.ts";
import type { IffFix, ModeSReply, Track, UasClass } from "./types";

export const LIVE_CREDIT =
  "Capteurs réels · antenne 1090 du poste (dump1090) · 1090ES adsb.fi/adsb.lol (readsb) · METAR/TAF/SIGMET NOAA · GNSS NIC + NOAA SWPC · FTTJ AWC · registre adsbdb. Pas un radar primaire FATL. AfriControl n'émet pas.";

export type LiveAc = {
  hex: string;
  flight: string;
  /**
   * Indicatif réellement ÉMIS par l'appareil. `flight` se replie sur l'immatriculation, puis sur
   * l'adresse, pour l'affichage : sans ce drapeau, le repli passait pour un indicatif émis.
   */
  flightTx: boolean;
  /**
   * Messages reçus de cette adresse par la source : tous les récepteurs de l'agrégateur, ou notre
   * décodeur pour l'antenne. Preuve qu'elle n'est pas un fantôme de décodage. null = inconnu.
   */
  messages: number | null;
  lat: number;
  lon: number;
  altM: number;
  gsKmh: number;
  track: number;
  climbMs: number;
  squawk: string | null;
  icaoType: string | null;
  reg: string | null;
  rssi: number | null;
  emergency: string | null;
  seenS: number;
  onGround: boolean;
  category: string | null;
  nic: number | null;
  nacp: number | null;
  sil: number | null;
  military: boolean;
  /**
   * Provenance de la POSITION : émise par l'aéronef (ADS-B, donc porteuse d'un NIC) ou calculée par
   * multilatération depuis le réseau de récepteurs (aucun NIC). Sans cette distinction, l'absence
   * de NIC d'une piste MLAT passait pour un GNSS dégradé — et fabriquait de faux brouillages.
   */
  posSource: PosSource;
  /** Rayon de confinement annoncé (m), relayé tel quel par l'agrégateur. 0 ou absent = inconnu. */
  rcM: number | null;
  /** « antenne » : entendu par le récepteur du poste ; sinon agrégateur réseau (adsb.fi / adsb.lol). */
  via?: "antenne" | "reseau";
};

export type SigmetRow = {
  fir: string;
  firName: string;
  hazard: string;
  qualifier: string | null;
  raw: string;
  coords: { lat: number; lon: number }[];
  validFrom: string | null;
  validTo: string | null;
  inAo: boolean;
};

export type JamCell = {
  lat: number;
  lon: number;
  n: number;
  bad: number;
  pct: number;
  level: "low" | "medium" | "high";
};

export type SourceHealth = {
  id: string;
  label: string;
  ok: boolean;
  detail: string;
};

/**
 * L'antenne du poste : sa position, et d'où on la sait — un fix GPS réel, le réglage
 * AFRICONTROL_ANTENNE, ou par défaut (FTTJ). Centre de l'écran radar du poste.
 */
export type PositionAntenne = { lat: number; lon: number; origine: "gps" | "reglage" | "defaut" };

export type LivePicture = {
  at: number;
  /** Heure du dernier relevé par liaison, quand elle diffère de `at` (antenne vs réseau en cache). */
  sourceAt?: Record<string, number>;
  source: string;
  aircraft: LiveAc[];
  /** L'antenne du poste (l'image de la console la porte toujours ; un relevé réseau seul, non). */
  antenne?: PositionAntenne;
  /** Avions à moins de 120 km de l'antenne du poste. */
  localN: number;
  sahelN: number;
  emergencies: LiveAc[];
  metar: MetarRow[];
  taf: TafRow[];
  space: SpaceWx;
  sigmets: SigmetRow[];
  jam: JamCell[];
  airport: AirportRow | null;
  alerts: SwpcAlert[];
  solar: SolarDay;
  sources: SourceHealth[];
  errors: string[];
  phenomena: Phenomenon[];
  /** Balayage total activé par le chef : les ancres mondiales entrent aussi dans la rotation. */
  continentSweep?: boolean;
  /**
   * Les drones de la liste militaire d'adsb.fi entendus en Mode S sans position (drones-entendus.ts),
   * que les cellules ne rendent jamais ; `at`, l'heure de la liste. Absent : liste non lue depuis
   * 10 min.
   */
  dronesEntendus?: { at: number; rows: DroneEntendu[] };
};

export type MetarRow = {
  icao: string;
  name: string;
  raw: string;
  tempC: number | null;
  dewC: number | null;
  windDir: number | null;
  windKt: number | null;
  visM: number | null;
  qnh: number | null;
  wx: string | null;
  cat: string | null;
  lat: number | null;
  lon: number | null;
  obsAt: string | null;
};

export type TafRow = {
  icao: string;
  raw: string;
};

export type SpaceWx = {
  kp: number;
  kpTime: string | null;
  gScale: string;
  note: string;
  gpsWeek: number;
  gpsTowS: number;
  xrayClass: string;
  xrayFlux: number | null;
  xrayAt: string | null;
};

export type AirportRow = {
  icao: string;
  name: string;
  lat: number;
  lon: number;
  elevM: number;
  rwy: string | null;
  rwyM: number | null;
  freqs: string | null;
  country: string | null;
};

export type SwpcAlert = {
  code: string;
  at: string | null;
  kind: string;
  title: string;
  impact: string | null;
};

export type SolarDay = {
  sunrise: string;
  sunset: string;
  civilBegin: string;
  civilEnd: string;
  dayLengthMin: number;
  nightOps: boolean;
};

export function isLiveFeed(t: { feed?: string | null }): boolean {
  return t.feed === "adsb";
}

export function countLive(tracks: Track[]): {
  n: number;
  local: number;
  emergency: number;
  military: number;
  uav: number;
} {
  let n = 0;
  let local = 0;
  let emergency = 0;
  let military = 0;
  let uav = 0;
  for (const t of tracks) {
    if (t.idState === "perdu" || t.feed !== "adsb") continue;
    n += 1;
    if (haversineKm(t.lat, t.lon, AO.centerLat, AO.centerLon) <= 120) local += 1;
    if (t.emergency) emergency += 1;
    if (t.military) military += 1;
    if (droneDeclare(t)) uav += 1;
  }
  return { n, local, emergency, military, uav };
}

export function emergencyLabel(code: string | null | undefined): string | null {
  if (!code) return null;
  const c = code.toLowerCase();
  if (c === "7700" || c === "general") return "7700 urgence générale";
  if (c === "7600" || c === "nordo") return "7600 panne radio";
  if (c === "7500" || c === "unlawful") return "7500 intervention illicite";
  if (c === "lifeguard") return "lifeguard / médical";
  if (c === "minfuel") return "minfuel";
  if (c === "downed") return "downed";
  if (c === "none") return null;
  return code;
}

function squawkOf(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const s = raw.replace(/\D/g, "").slice(0, 4);
  return s.length === 4 ? s : null;
}

function num(v: unknown): number | null {
  return typeof v === "number" && Number.isFinite(v) ? v : null;
}

export function parseDump1090(ac: unknown[]): LiveAc[] {
  const out: LiveAc[] = [];
  for (const row of ac) {
    if (!row || typeof row !== "object") continue;
    const r = row as Record<string, unknown>;
    const lat = num(r.lat);
    const lon = num(r.lon);
    if (lat == null || lon == null) continue;
    if (lat < -90 || lat > 90 || lon < -180 || lon > 180) continue;
    const hex = String(r.hex ?? "").toLowerCase().replace(/^~/, "");
    if (!/^[0-9a-f]{6}$/.test(hex)) continue;
    const altBaro = r.alt_baro;
    const onGround = altBaro === "ground" || r.airground === "gnd";
    const altFt =
      num(altBaro) ??
      num(r.alt_geom) ??
      (onGround ? 0 : null);
    if (altFt == null) continue;
    const gsKt = num(r.gs) ?? num(r.tas) ?? 0;
    const track = num(r.track) ?? num(r.true_heading) ?? num(r.mag_heading) ?? 0;
    const roc = num(r.baro_rate) ?? num(r.geom_rate) ?? 0;
    // « @@@@@@@@ » = indicatif non transmis : immatriculation, sinon adresse — pour l'AFFICHAGE.
    // Qu'un indicatif ait été émis est une preuve d'identité à part entière : gardée à part.
    const emis = String(r.flight ?? "").replace(/@/g, "").trim();
    const flight = (emis || String(r.r ?? hex).trim()).toUpperCase().slice(0, 8);
    const sq = squawkOf(r.squawk);
    const emRaw =
      (typeof r.emergency === "string" && r.emergency !== "none" ? r.emergency : null) ??
      (sq === "7700" || sq === "7600" || sq === "7500" ? sq : null);
    const dbFlags = num(r.dbFlags) ?? 0;
    out.push({
      hex,
      flight: flight || hex.toUpperCase(),
      flightTx: emis !== "",
      messages: num(r.messages),
      lat,
      lon,
      altM: onGround ? 0 : altFt * 0.3048,
      gsKmh: gsKt * 1.852,
      track: ((track % 360) + 360) % 360,
      climbMs: roc * 0.00508,
      squawk: sq,
      icaoType: typeof r.t === "string" && r.t ? r.t : null,
      reg: typeof r.r === "string" && r.r ? r.r : null,
      rssi: num(r.rssi),
      emergency: emergencyLabel(emRaw),
      seenS: num(r.seen_pos) ?? num(r.seen) ?? 0,
      onGround,
      category: typeof r.category === "string" ? r.category : null,
      nic: num(r.nic),
      nacp: num(r.nac_p) ?? num(r.nacp),
      sil: num(r.sil),
      military: dbFlags % 2 === 1 || r.military === true,
      posSource: posSourceOf(typeof r.type === "string" ? r.type : null),
      rcM: num(r.rc),
    });
  }
  return out;
}

const TYPE_MAP: { prefix: string; id: string }[] = [
  { prefix: "A38", id: "asecna-wide" },
  { prefix: "A35", id: "asecna-wide" },
  { prefix: "A33", id: "asecna-wide" },
  { prefix: "A34", id: "asecna-wide" },
  { prefix: "A30", id: "asecna-wide" },
  { prefix: "B77", id: "asecna-wide" },
  { prefix: "B78", id: "asecna-wide" },
  { prefix: "B74", id: "asecna-wide" },
  { prefix: "A31", id: "asecna-a320" },
  { prefix: "A32", id: "asecna-a320" },
  { prefix: "A20", id: "asecna-a320" },
  { prefix: "A21", id: "asecna-a320" },
  { prefix: "A19", id: "asecna-a320" },
  { prefix: "B73", id: "asecna-b737" },
  { prefix: "B38", id: "asecna-b737" },
  { prefix: "B39", id: "asecna-b737" },
  { prefix: "AT7", id: "asecna-atr72" },
  { prefix: "AT4", id: "asecna-atr72" },
  { prefix: "E17", id: "asecna-e190" },
  { prefix: "E19", id: "asecna-e190" },
  { prefix: "E29", id: "asecna-e190" },
  { prefix: "DH8", id: "asecna-atr72" },
  { prefix: "C13", id: "asecna-unk" },
  { prefix: "GLF", id: "asecna-biz" },
  { prefix: "CL6", id: "asecna-biz" },
  { prefix: "C56", id: "asecna-biz" },
  { prefix: "C68", id: "asecna-biz" },
  { prefix: "F2T", id: "asecna-biz" },
  { prefix: "E50", id: "asecna-biz" },
  { prefix: "E55", id: "asecna-biz" },
  { prefix: "PC1", id: "asecna-biz" },
  { prefix: "BE4", id: "asecna-biz" },
  { prefix: "C208", id: "asecna-unk" },
];

export function platformIdForType(t: string | null): string {
  if (!t) return "asecna-unk";
  const u = t.toUpperCase();
  for (const row of TYPE_MAP) {
    if (u.startsWith(row.prefix)) return row.id;
  }
  return "asecna-unk";
}

/**
 * Ce que le transpondeur a dit, sans rien ajouter. Une trame DF17 n'est rapportée que si la
 * position a vraiment été ÉMISE par l'appareil (ADS-B) ; une position MLAT du réseau, ou de source
 * non annoncée, ne devient pas un squitter qu'on n'a pas entendu. L'heure est celle de la mesure.
 */
function mintLiveIff(ac: LiveAc, posAt: number): IffFix {
  const icao24 = ac.hex.toUpperCase();
  const adsb = ac.posSource === "adsb";
  const replies: ModeSReply[] = adsb
    ? [
        {
          id: `df17-${ac.hex}-${posAt}`,
          df: "DF17",
          label: "ADS-B squitter 1090ES",
          icao24,
          at: posAt,
          siteId: ac.via === "antenne" ? "antenne-1090" : "live-1090",
          siteName: ac.via === "antenne" ? "1090ES antenne du poste" : "1090ES réseau",
          bds: "0,5",
          payload: `${ac.lat.toFixed(4)} ${ac.lon.toFixed(4)} FL${Math.max(0, Math.round(ac.altM / 30.48))}`,
          solicited: false,
        },
      ]
    : [];
  return {
    mode: adsb ? "ADS-B" : "S",
    squawk: ac.squawk ?? "0000",
    icao24,
    flightId: ac.flight,
    surveillance: adsb ? "adsb" : "modes",
    replies,
  };
}

function classFromCategory(cat: string | null): UasClass | null {
  if (!cat) return null;
  const c = cat.toUpperCase();
  if (c === "B6") return "fixed-wing";
  if (c === "A7") return "vtol";
  return null;
}

/**
 * Vieillit l'âge déclaré d'un lot de positions RESSERVI depuis un cache.
 *
 * Une image gardée puis rendue telle quelle annonce des positions « vues à l'instant » qui portent
 * en réalité l'âge du cache en plus. Le recalage d'âge appliqué à l'ingestion lit précisément ce
 * champ : il sous-corrige alors d'autant, et le symbole reste en arrière — jusqu'à 4,4 km à
 * 800 km/h pour un cache de 20 s. C'est la même erreur que celle corrigée à l'ingestion, qui se
 * réintroduit une couche plus haut si on n'y prend pas garde.
 *
 * Les avions entendus par NOTRE antenne sont relevés à chaque appel et ne vieillissent donc pas
 * avec le cache réseau : les vieillir aussi les rejetterait dans le passé sans raison.
 */
export function ageLiveAc(list: LiveAc[], ageS: number): LiveAc[] {
  if (!(ageS > 0)) return list;
  return list.map((a) => (a.via === "antenne" ? a : { ...a, seenS: a.seenS + ageS }));
}

export function liveAcToTrack(ac: LiveAc, now: number, prev?: Track): Track {
  // RECALAGE D'ÂGE. Un agrégateur réseau livre des positions déjà vieilles (champ `seen`), et le
  // relevé lui-même n'a lieu que toutes les ~20 s. Prendre l'heure de réception pour l'heure
  // d'observation plaçait le symbole jusqu'à plusieurs kilomètres à côté, sans rien en dire : à
  // 800 km/h, 20 s valent 4,4 km. On garde donc la mesure BRUTE avec son heure réelle, et on
  // affiche le meilleur estimé pour MAINTENANT en avançant la piste à l'estime.
  const ageS = Math.max(0, ac.seenS);
  const posAt = now - ageS * 1000;
  const est = deadReckon({ lat: ac.lat, lon: ac.lon, heading: ac.track, speedKmh: ac.gsKmh }, ageS);
  // L'altitude vieillit comme la position. L'enjeu est modeste (2 pistes sur 881 fausses de plus de
  // 150 m) mais le plafond d'alerte site est à 1500 m, donc une descente de 370 m compte. Le taux
  // est BORNÉ : certains relevés annoncent +33 245 ft/min (169 m/s), et les appliquer tels quels
  // ajouterait de l'erreur au lieu d'en retirer.
  const altM = altAged(ac.altM, ac.climbMs, ageS, DEFAULT_COAST_CFG.maxClimbMs);
  // Ce que l'aéronef admet ignorer de sa propre position : rayon annoncé, sinon table NIC, sinon
  // plancher prudent pour une position calculée. Jamais un point exact par défaut.
  const rc = declaredRcKm(ac);
  // Un drone qui se déclare (catégorie B6, ou type OACI de drone) est la plate-forme « UAS ADS-B ».
  const uav = droneDeclare(ac) !== null;
  const platId = uav ? "adsb-uav" : platformIdForType(ac.icaoType);
  const plat =
    PLATFORM_BY_ID[platId] ?? FRIEND_BY_ID[platId] ?? FRIEND_BY_ID["asecna-unk"]!;
  // La mesure BRUTE et son heure réelle : c'est elle qui sert à comparer deux relevés. Toujours la
  // plus récente : un avion immobile qui se tait doit être compté silencieux depuis son DERNIER
  // relevé, pas depuis son premier à cette position.
  const fix = { lat: ac.lat, lon: ac.lon, at: posAt, altM: ac.altM };
  // Un relevé ne compte que s'il apporte une position NOUVELLE : un agrégateur qui resert le même
  // rapport n'ajoute ni un plot à la trace, ni une preuve à la confirmation.
  const nouvelle = observationNouvelle(prev?.fix, fix);
  const trail = !prev
    ? [{ lat: ac.lat, lon: ac.lon }]
    : nouvelle
      ? [...prev.trail, { lat: ac.lat, lon: ac.lon }].slice(-80)
      : prev.trail;
  const fixes = (prev ? (prev.fixes ?? 1) : 0) + (nouvelle ? 1 : 0);
  // Un indicatif REÇU reste une preuve acquise : l'agrégateur cesse parfois de le relayer (3 avions
  // sur 73 mesurés, aucun n'ayant changé d'indicatif). On garde alors le dernier indicatif émis
  // plutôt que de retomber sur l'immatriculation : un libellé et un score qui ne clignotent pas.
  // Un indicatif nouvellement émis remplace l'ancien.
  const garde = !ac.flightTx && prev?.callsignTx === true;
  const callsign = garde ? prev.callsign : ac.flight;
  const callsignTx = ac.flightTx || garde;
  // Statut et confiance PROVISOIRES, sans incohérence (inconnue ici) : la fusion les arrête une
  // fois l'état de l'adresse connu.
  const idBase = idStatut({
    type: typeConnuDe(plat.id),
    immatriculation: Boolean(ac.reg),
    indicatif: callsignTx,
    observations: fixes,
    messages: ac.messages ?? 0,
    incoherences: 0,
    seuilDoublon: DUP_ADDR_RUN,
  });
  const dist = haversineKm(est.lat, est.lon, AO.centerLat, AO.centerLon);
  const corridor =
    dist <= 120
      ? "Volume ident FTTJ · 1090ES"
      : dist <= 2500
        ? "FIR Sahel / AES · 1090ES"
        : "1090ES hors théâtre";
  const catClass = classFromCategory(ac.category);
  return {
    id: `live-${ac.hex}`,
    callsign,
    // Meilleur estimé pour MAINTENANT (mesure recalée de son âge), pas la mesure telle quelle.
    lat: est.lat,
    lon: est.lon,
    fix,
    fixes,
    messages: ac.messages,
    altM,
    heading: ac.track,
    speedKmh: ac.gsKmh,
    climbMs: ac.climbMs,
    trail,
    truePlatformId: plat.id,
    // Plus de « confirmé » d'office : le statut suit les preuves (deux relevés cohérents au moins,
    // un type déclaré, une adresse saine). Recalculé en fin de fusion avec l'état de l'adresse.
    idState: idBase.etat,
    // Plus de 99 % tapé en dur : la confiance découle des preuves d'identité réellement portées.
    // Ici sans incohérence (inconnue à ce stade) ; la fusion la recalcule une fois l'état connu.
    confidence: idBase.score,
    confidenceNote: idBase.motif,
    callsignTx,
    origin: "XX",
    classGuess: catClass ?? plat.uasClass,
    hypotheses: [{ platformId: plat.id, score: idBase.score }],
    sensors: [ac.via === "antenne" ? "antenne" : "reseau"],
    firstSeen: prev?.firstSeen ?? now,
    // Heure RÉELLE de l'observation : c'est elle qui dit si la piste est fraîche ou muette.
    lastUpdate: posAt,
    dwellS: prev ? prev.dwellS + Math.max(0, (now - prev.lastUpdate) / 1000) : 0,
    // Heure de la PREMIÈRE confirmation réelle, conservée ensuite : pas l'heure de naissance. Elle
    // n'est posée que sur le statut ARRÊTÉ (`avecStatutId`), jamais sur ce statut provisoire.
    confirmedAt: prev?.confirmedAt ?? null,
    coast: ageS >= FRESH_S ? { silentS: Math.round(ageS), radiusKm: coastRadiusKm(ac.gsKmh, ageS) } : undefined,
    // Le CPA site est calculé par le store après la fusion (il lui faut les zones vivantes).
    cpa: prev?.cpa ?? null,
    // Verrou « déjà prévenu », à PRÉSERVER d'un relevé à l'autre : la piste est reconstruite à
    // chaque tour, le remettre à zéro rejouerait l'alerte en boucle. Il valait « true » en dur,
    // ce qui interdisait purement et simplement l'alerte d'approche sur le trafic réel.
    siteWarned: prev?.siteWarned ?? false,
    launchFix: prev?.launchFix ?? {
      lat: ac.lat,
      lon: ac.lon,
      at: posAt,
      method: ac.via === "antenne" ? "1090ES antenne du poste" : "1090ES réseau",
    },
    locked: prev?.locked ?? false,
    corridor,
    // ASECNA = trafic du théâtre (bande Sahel, AES, Tchad). Ailleurs sur le continent (Maghreb,
    // Égypte, Afrique australe) : civil coopératif, neutre — pas « ami ASECNA ». Un appareil
    // MILITAIRE n'est ni l'un ni l'autre : ASECNA est la navigation aérienne civile ; il reste
    // inconnu, à identifier. Avant, un militaire au-dessus du Tchad était peint « ami ASECNA ».
    friendKind:
      uav || ac.military
        ? undefined
        : theaterOf(ac.lat, ac.lon) !== "monde"
          ? (plat.friendKind ?? "asecna")
          : "civil",
    iff: mintLiveIff(ac, posAt),
    feed: "adsb",
    icaoType: ac.icaoType,
    reg: ac.reg,
    emergency: ac.emergency,
    rssi: ac.rssi,
    nic: ac.nic,
    nacp: ac.nacp,
    posSource: ac.posSource,
    posRcKm: rc.km,
    posRcNote: rc.note,
    military: ac.military,
    category: ac.category,
    nation: icaoNation(ac.hex),
  };
}

/**
 * Extrapole une piste depuis sa dernière MESURE. Partir de `lat`/`lon` — qui sont déjà un estimé
 * avancé de l'âge du relevé — compterait cet âge deux fois et éloignerait le symbole à chaque tour.
 */
function coastFrom(t: Track, now: number) {
  const f = t.fix ?? { lat: t.lat, lon: t.lon, at: t.lastUpdate };
  return stepCoast(
    { lat: f.lat, lon: f.lon, heading: t.heading, speedKmh: t.speedKmh, lastUpdate: f.at },
    now,
  );
}

export function mergeLiveTracks(
  existing: Track[],
  incoming: LiveAc[],
  now: number,
): { tracks: Track[]; born: Track[]; emergencies: Track[] } {
  const prevByHex = new Map<string, Track>();
  for (const t of existing) {
    if (t.feed === "adsb") prevByHex.set(t.id.slice(5), t);
  }
  const seen = new Set<string>();
  const nextLive: Track[] = [];
  const born: Track[] = [];
  const emergencies: Track[] = [];
  for (const ac of incoming) {
    if (seen.has(ac.hex)) continue;
    seen.add(ac.hex);
    const prev = prevByHex.get(ac.hex);
    const t = liveAcToTrack(ac, now, prev);
    // PLAUSIBILITÉ : une position n'est acceptée que si elle est atteignable depuis la précédente
    // dans le temps écoulé. Sinon la trame est fausse (brouillage, décodage raté, falsification) :
    // on REFUSE le saut, on garde la piste à l'estime et on le signale à l'opérateur.
    if (prev && prev.feed === "adsb") {
      // On compare les positions ET les altitudes MESURÉES sur leur VRAI intervalle d'observation.
      // Comparer les estimés mélangerait deux instants différents et fabriquerait de faux « sauts » :
      // l'altitude extrapolée d'un rapport resservi bouge avec son âge, et sur l'intervalle quasi nul
      // entre deux copies du même rapport, quelques mètres faisaient plus de 80 m/s — 294 refus à
      // tort en 5 min sur trafic réel, puis autant d'adresses ICAO déclarées douteuses.
      const a = prev.fix ?? { lat: prev.lat, lon: prev.lon, at: prev.lastUpdate, altM: prev.altM };
      const b = t.fix ?? { lat: t.lat, lon: t.lon, at: t.lastUpdate, altM: t.altM };
      const v = checkJump(a, b, (b.at - a.at) / 1000);
      if (!v.ok) {
        const dr = coastFrom(prev, now);
        // Un relevé refusé isolé, c'est une trame ratée. Plusieurs d'affilée, c'est que la position
        // fait du ping-pong : deux émetteurs se partagent très probablement la même adresse ICAO.
        // Le dédoublonnage par adresse, en amont, ne peut pas le voir — il garde juste le dernier.
        const st = noteJump(prev.suspect, now, v.reason ?? "relevé incohérent");
        nextLive.push({
          ...prev,
          lat: dr.lat,
          lon: dr.lon,
          coast: { silentS: Math.round(dr.silentS), radiusKm: dr.radiusKm },
          suspectJump: st.label,
          suspect: { run: st.run, since: st.since, at: st.at },
        });
        continue;
      }
    }
    // Un relevé crédible n'efface pas un épisode en cours : l'anomalie est une propriété de
    // l'ADRESSE sur la durée, pas du dernier relevé. Deux émetteurs qui alternent donnent une bonne
    // trame sur deux — tout effacer ici rendrait le doublon indétectable.
    if (prev && suspectActive(prev.suspect, now)) {
      t.suspectJump = prev.suspectJump;
      t.suspect = prev.suspect;
    }
    nextLive.push(t);
    if (!prev) born.push(t);
    if (t.emergency && (!prev || prev.emergency !== t.emergency)) emergencies.push(t);
  }
  // PISTE MUETTE : on ne la laisse plus figée à sa dernière position en se faisant passer pour un
  // retour vivant. On la tient EN MÉMOIRE — position extrapolée à l'estime, incertitude croissante —
  // puis on l'abandonne au-delà du délai. Un transpondeur qu'on coupe se voit, au lieu de disparaître.
  const stale: Track[] = [];
  for (const [hex, t] of prevByHex) {
    if (seen.has(hex)) continue;
    const dr = coastFrom(t, now);
    if (dr.drop) {
      stale.push({ ...t, idState: "perdu", lastUpdate: now });
    } else {
      stale.push({
        ...t,
        lat: dr.lat,
        lon: dr.lon,
        coast: { silentS: Math.round(dr.silentS), radiusKm: dr.radiusKm },
        lastUpdate: t.lastUpdate,
      });
    }
  }
  const rest = existing.filter((t) => t.feed !== "adsb");
  // La confiance d'identification n'est connue qu'ICI : c'est seulement après la fusion qu'on sait
  // si un épisode de relevés incohérents pèse sur l'adresse. Elle BOUGE donc avec la preuve — un
  // doublon d'adresse la fait chuter, son extinction la rétablit — au lieu d'un 99 % figé.
  const vivants = [...nextLive, ...stale.filter((t) => t.idState !== "perdu")].map((t) =>
    avecStatutId(t, now),
  );
  return {
    tracks: [...vivants, ...rest],
    born,
    emergencies,
  };
}

/**
 * Statut et confiance d'identification ARRÊTÉS d'une piste réelle, à partir de ses preuves
 * d'identité COURANTES — y compris l'état de son adresse, qui n'est connu qu'en fin de fusion.
 * C'est aussi le seul endroit qui pose l'heure de confirmation : sur le statut provisoire d'un
 * relevé, une piste en plein épisode d'incohérences était datée « confirmée » alors qu'elle
 * restait candidate. Un épisode refermé ne pèse plus : l'adresse est redevenue saine.
 */
export function avecStatutId(t: Track, now: number): Track {
  const incoherences = suspectActive(t.suspect, now) ? (t.suspect?.run ?? 0) : 0;
  const s = idStatut({
    type: typeConnuDe(t.truePlatformId),
    immatriculation: Boolean(t.reg),
    indicatif: t.callsignTx === true,
    observations: t.fixes ?? 1,
    messages: t.messages ?? 0,
    incoherences,
    seuilDoublon: DUP_ADDR_RUN,
  });
  return {
    ...t,
    idState: s.etat,
    confirmedAt: t.confirmedAt ?? (s.etat === "confirme" ? now : null),
    confidence: s.score,
    confidenceNote: s.motif,
    hypotheses: [{ platformId: t.hypotheses[0]?.platformId ?? t.truePlatformId, score: s.score }],
  };
}

export function gpsTime(at = Date.now()): { week: number; towS: number } {
  const GPS_EPOCH = Date.UTC(1980, 0, 6, 0, 0, 0);
  const leapMs = 18_000;
  const gpsMs = at - GPS_EPOCH + leapMs;
  const week = Math.floor(gpsMs / 604_800_000);
  const towS = (gpsMs % 604_800_000) / 1000;
  return { week, towS };
}

/** Allocation OACI des adresses Mode S 24 bits — Annexe 10, pas une estimation. */
const ICAO_RANGES: [number, number, string][] = [
  [0x004000, 0x0043ff, "Zimbabwe"],
  [0x006000, 0x006fff, "Mozambique"],
  [0x008000, 0x00ffff, "Afrique du Sud"],
  [0x010000, 0x017fff, "Égypte"],
  [0x018000, 0x01ffff, "Libye"],
  [0x020000, 0x027fff, "Maroc"],
  [0x028000, 0x02ffff, "Tunisie"],
  [0x030000, 0x0303ff, "Botswana"],
  [0x032000, 0x032fff, "Burundi"],
  [0x034000, 0x034fff, "Cameroun"],
  [0x035000, 0x0353ff, "Comores"],
  [0x036000, 0x036fff, "Congo"],
  [0x038000, 0x038fff, "Côte d'Ivoire"],
  [0x03e000, 0x03efff, "Gabon"],
  [0x040000, 0x040fff, "Éthiopie"],
  [0x042000, 0x042fff, "Guinée équatoriale"],
  [0x044000, 0x044fff, "Ghana"],
  [0x046000, 0x046fff, "Guinée"],
  [0x048000, 0x0483ff, "Guinée-Bissau"],
  [0x04a000, 0x04a3ff, "Lesotho"],
  [0x04c000, 0x04cfff, "Kenya"],
  [0x050000, 0x050fff, "Liberia"],
  [0x054000, 0x054fff, "Madagascar"],
  [0x058000, 0x058fff, "Malawi"],
  [0x05c000, 0x05cfff, "Mali"],
  [0x05e000, 0x05e3ff, "Mauritanie"],
  [0x060000, 0x0603ff, "Maurice"],
  [0x062000, 0x062fff, "Niger"],
  [0x064000, 0x064fff, "Nigeria"],
  [0x068000, 0x068fff, "Ouganda"],
  [0x06a000, 0x06a3ff, "Qatar"],
  [0x06c000, 0x06cfff, "Centrafrique"],
  [0x06e000, 0x06efff, "Rwanda"],
  [0x070000, 0x070fff, "Sénégal"],
  [0x074000, 0x0743ff, "Seychelles"],
  [0x076000, 0x0763ff, "Sierra Leone"],
  [0x078000, 0x078fff, "Somalie"],
  [0x07a000, 0x07a3ff, "Eswatini"],
  [0x07c000, 0x07cfff, "Soudan"],
  [0x080000, 0x080fff, "Tanzanie"],
  [0x084000, 0x084fff, "Tchad"],
  [0x088000, 0x088fff, "Togo"],
  [0x08a000, 0x08afff, "Zambie"],
  [0x08c000, 0x08cfff, "RDC"],
  [0x090000, 0x090fff, "Angola"],
  [0x094000, 0x0943ff, "Bénin"],
  [0x096000, 0x0963ff, "Cap-Vert"],
  [0x098000, 0x0983ff, "Djibouti"],
  [0x09a000, 0x09afff, "Gambie"],
  [0x09c000, 0x09cfff, "Burkina Faso"],
  [0x09e000, 0x09e3ff, "São Tomé"],
  [0x0a0000, 0x0a7fff, "Algérie"],
  [0x0c0000, 0x0cffff, "Canada"],
  [0x0d0000, 0x0d7fff, "Mexique"],
  [0x0e0000, 0x0effff, "Amérique centrale"],
  [0x300000, 0x33ffff, "Italie"],
  [0x340000, 0x37ffff, "Espagne"],
  [0x380000, 0x3bffff, "France"],
  [0x3c0000, 0x3fffff, "Allemagne"],
  [0x400000, 0x43ffff, "Royaume-Uni"],
  [0x440000, 0x447fff, "Autriche"],
  [0x448000, 0x44ffff, "Belgique"],
  [0x450000, 0x457fff, "Bulgarie"],
  [0x458000, 0x45ffff, "Danemark"],
  [0x468000, 0x46ffff, "Finlande"],
  [0x470000, 0x477fff, "Grèce"],
  [0x478000, 0x47ffff, "Hongrie"],
  [0x480000, 0x487fff, "Norvège"],
  [0x488000, 0x48ffff, "Pays-Bas"],
  [0x490000, 0x497fff, "Pologne"],
  [0x498000, 0x49ffff, "Portugal"],
  [0x4a0000, 0x4a7fff, "Tchéquie"],
  [0x4a8000, 0x4affff, "Roumanie"],
  [0x4b0000, 0x4b7fff, "Suède"],
  [0x4b8000, 0x4bffff, "Suisse"],
  [0x4c8000, 0x4cffff, "Turquie"],
  [0x500000, 0x5003ff, "Saint-Marin"],
  [0x502000, 0x5023ff, "Irlande"],
  [0x600000, 0x6003ff, "Arménie"],
  [0x600800, 0x600bff, "Biélorussie"],
  [0x601000, 0x6013ff, "Géorgie"],
  [0x680000, 0x6803ff, "Azerbaïdjan"],
  [0x710000, 0x717fff, "Arabie saoudite"],
  [0x718000, 0x71ffff, "Corée du Sud"],
  [0x740000, 0x747fff, "Israël"],
  [0x750000, 0x77ffff, "Iran"],
  [0x780000, 0x7bffff, "Chine"],
  [0x7c0000, 0x7fffff, "Australie"],
  [0x800000, 0x83ffff, "Inde"],
  [0x840000, 0x87ffff, "Japon"],
  [0x880000, 0x887fff, "Thaïlande"],
  [0x888000, 0x88ffff, "VNM / KHM / LAO"],
  [0x890000, 0x890fff, "Liban"],
  [0x8a0000, 0x8a7fff, "Émirats"],
  [0x900000, 0x9fffff, "Océanie"],
  [0xa00000, 0xafffff, "États-Unis"],
  [0xc00000, 0xc3ffff, "Canada"],
  [0xc80000, 0xc87fff, "Nouvelle-Zélande"],
  [0xe00000, 0xe3ffff, "Argentine"],
  [0xe40000, 0xe7ffff, "Brésil"],
  [0xe80000, 0xe80fff, "Chili"],
  [0xf00000, 0xf07fff, "Fédération de Russie"],
];

export function icaoNation(hex: string): string | null {
  const n = parseInt(hex.replace(/[^0-9a-f]/gi, "").slice(0, 6), 16);
  if (!Number.isFinite(n)) return null;
  let lo = 0;
  let hi = ICAO_RANGES.length - 1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    const row = ICAO_RANGES[mid]!;
    if (n < row[0]) hi = mid - 1;
    else if (n > row[1]) lo = mid + 1;
    else return row[2];
  }
  return null;
}

function watClock(minUtc: number): string {
  let m = Math.round(minUtc) + 60;
  m = ((m % 1440) + 1440) % 1440;
  const h = Math.floor(m / 60);
  const mm = m % 60;
  return `${String(h).padStart(2, "0")}:${String(mm).padStart(2, "0")}`;
}

function hourAngle(latRad: number, decl: number, zenithDeg: number): number | null {
  const cosHa =
    Math.cos((zenithDeg * Math.PI) / 180) / (Math.cos(latRad) * Math.cos(decl)) -
    Math.tan(latRad) * Math.tan(decl);
  if (cosHa <= -1 || cosHa >= 1) return null;
  return Math.acos(cosHa);
}

/** Lever / coucher / crépuscule civil FTTJ — NOAA Solar Calculator, WAT (UTC+1). */
export function solarFttj(at = Date.now()): SolarDay {
  const lat = 12.1337;
  const lon = 15.034;
  const d = new Date(at);
  const start = Date.UTC(d.getUTCFullYear(), 0, 0);
  const doy = (Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()) - start) / 86_400_000;
  const gamma = (2 * Math.PI) / 365 * (doy - 1 + 12 / 24);
  const eqtime =
    229.18 *
    (0.000075 +
      0.001868 * Math.cos(gamma) -
      0.032077 * Math.sin(gamma) -
      0.014615 * Math.cos(2 * gamma) -
      0.040849 * Math.sin(2 * gamma));
  const decl =
    0.006918 -
    0.399912 * Math.cos(gamma) +
    0.070257 * Math.sin(gamma) -
    0.006758 * Math.cos(2 * gamma) +
    0.000907 * Math.sin(2 * gamma) -
    0.002697 * Math.cos(3 * gamma) +
    0.00148 * Math.sin(3 * gamma);
  const latRad = (lat * Math.PI) / 180;
  const haRise = hourAngle(latRad, decl, 90.833) ?? 1.5;
  const haCivil = hourAngle(latRad, decl, 96) ?? haRise + 0.2;
  const sunrise = 720 - 4 * (lon + (haRise * 180) / Math.PI) - eqtime;
  const sunset = 720 - 4 * (lon - (haRise * 180) / Math.PI) - eqtime;
  const civilBegin = 720 - 4 * (lon + (haCivil * 180) / Math.PI) - eqtime;
  const civilEnd = 720 - 4 * (lon - (haCivil * 180) / Math.PI) - eqtime;
  const nowMin = d.getUTCHours() * 60 + d.getUTCMinutes() + d.getUTCSeconds() / 60;
  return {
    sunrise: watClock(sunrise),
    sunset: watClock(sunset),
    civilBegin: watClock(civilBegin),
    civilEnd: watClock(civilEnd),
    dayLengthMin: Math.max(0, Math.round(sunset - sunrise)),
    nightOps: nowMin < sunrise || nowMin > sunset,
  };
}

/**
 * Indice de BROUILLAGE GNSS par cellule : la proportion d'aéronefs qui annoncent eux-mêmes une
 * position dégradée. Deux corrections, l'une et l'autre mesurées sur un relevé réel de 881 avions :
 *
 *  1) Seules les pistes qui ÉMETTENT une position sont interrogées. Le NIC est une propriété du
 *     message de position ADS-B ; une piste MLAT est localisée par nos récepteurs et n'en émet
 *     aucun, donc son NIC absent ne dit rien de l'état de son GNSS. En les comptant, le poste
 *     affichait 9 cellules de « brouillage élevé » là où il n'y en avait qu'une — 8 artefacts purs,
 *     et une carte de brouillage fictive au-dessus de l'Europe.
 *
 *  2) Un effectif minimal. Sur le même lot, 7 cellules sur 28 comptent moins de 10 aéronefs :
 *     « 1 dégradé sur 2 » s'affichait « 50 % », ce qui est du bruit présenté comme un fait.
 */
export function jamFromAircraft(ac: LiveAc[]): JamCell[] {
  const grid = new Map<string, { n: number; bad: number; lat: number; lon: number }>();
  for (const a of ac) {
    // Pas de position émise : rien à conclure sur son GNSS, ni dans un sens ni dans l'autre.
    if (a.nic == null && a.nacp == null) continue;
    if (a.posSource !== "adsb") continue;
    const gi = Math.round(a.lat / 2) * 2;
    const gj = Math.round(a.lon / 2) * 2;
    const k = `${gi}:${gj}`;
    const g = grid.get(k) ?? { n: 0, bad: 0, lat: gi, lon: gj };
    g.n += 1;
    if (gnssDegraded(a)) g.bad += 1;
    grid.set(k, g);
  }
  const out: JamCell[] = [];
  for (const g of grid.values()) {
    if (g.n < JAM_MIN_SAMPLE) continue;
    const pct = (g.bad / g.n) * 100;
    const level: JamCell["level"] = pct > 10 ? "high" : pct >= 2 ? "medium" : "low";
    out.push({ lat: g.lat, lon: g.lon, n: g.n, bad: g.bad, pct, level });
  }
  return out.sort((a, b) => b.pct - a.pct).slice(0, 24);
}

export function xrayClassOf(flux: number | null): string {
  if (flux == null || flux <= 0) return "—";
  if (flux >= 1e-4) return `X${(flux / 1e-4).toFixed(1)}`;
  if (flux >= 1e-5) return `M${(flux / 1e-5).toFixed(1)}`;
  if (flux >= 1e-6) return `C${(flux / 1e-6).toFixed(1)}`;
  if (flux >= 1e-7) return `B${(flux / 1e-7).toFixed(1)}`;
  return `A${(flux / 1e-8).toFixed(1)}`;
}

export function nicLabel(nic: number | null): string {
  if (nic == null) return "—";
  if (nic >= 8) return `NIC ${nic} OK`;
  if (nic >= 5) return `NIC ${nic} moyen`;
  return `NIC ${nic} dégradé`;
}
