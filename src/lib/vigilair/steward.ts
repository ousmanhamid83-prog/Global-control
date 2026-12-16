import type { SatLayer } from "./sat.ts";

export const STEWARD_PARAMS = [
  {
    id: "photo",
    group: "Image",
    label: "Photo ≤ 60 min",
    detail:
      "Vue large : passe en IR quand l'image visible au centre a plus de 60 min (la nuit, l'image du jour), revient au visible avec l'image de l'heure.",
  },
  {
    id: "affinage",
    group: "Image",
    label: "Affinage",
    detail: "Contraste et saturation de l'imagerie visible.",
  },
  {
    id: "relief",
    group: "Image",
    label: "Massifs",
    detail: "Crêtes et relief sur la carte.",
  },
  {
    id: "marine",
    group: "Image",
    label: "Hydro",
    detail: "Carte marine, lacs, Chari et Logone.",
  },
  {
    id: "vis",
    group: "Image",
    label: "Visible",
    detail: "Couche visible : l'image de l'heure, celle du jour la nuit, l'archive datée de près.",
  },
  {
    id: "ir",
    group: "Image",
    label: "IR 10.5",
    detail: "Couche infrarouge.",
  },
  {
    id: "th",
    group: "Image",
    label: "Thermique",
    detail: "Couche thermique.",
  },
  {
    id: "nv",
    group: "Image",
    label: "Nuit",
    detail: "Couche nuit.",
  },
  {
    id: "rel",
    group: "Image",
    label: "Relief",
    detail: "Couche relief.",
  },
  {
    id: "veille",
    group: "Détection",
    label: "Veille",
    detail: "Le poste passe en veille.",
  },
  {
    id: "live",
    group: "Détection",
    label: "1090",
    detail: "Pistes ADS-B en lecture.",
  },
  {
    id: "amis",
    group: "Détection",
    label: "Amis",
    detail: "Trafic ASECNA et nos drones.",
  },
  {
    id: "feu",
    group: "Détection",
    label: "Feu VIIRS",
    detail: "Signale si le thermique se tait.",
  },

  {
    id: "etiquettes",
    group: "Radar",
    label: "Étiquettes",
    detail: "Indicatifs sur l'écran radar.",
  },
  {
    id: "traces",
    group: "Radar",
    label: "Traînées",
    detail: "Trajectoires sur l'écran radar.",
  },
  {
    id: "mesure",
    group: "Poste",
    label: "Mesure",
    detail: "Outil de mesure sur la carte.",
  },
  {
    id: "bulles",
    group: "Poste",
    label: "Bulles",
    detail: "Outil de pose d'une bulle GPS.",
  },
  {
    id: "auto",
    group: "Poste",
    label: "Veille auto",
    detail: "La veille choisit la couche toute seule.",
  },
  {
    id: "horloge",
    group: "Poste",
    label: "Horloge",
    detail: "Le flux du poste tourne.",
  },
  {
    id: "hebdo",
    group: "Poste",
    label: "Hebdo",
    detail: "Vide le cache image au jour et à l'heure UTC.",
  },
] as const;

export type StewardParamId = (typeof STEWARD_PARAMS)[number]["id"];
export type StewardFlags = Record<StewardParamId, boolean>;

export function emptyFlags(): StewardFlags {
  return {
    photo: false,
    affinage: false,
    relief: false,
    marine: false,
    vis: false,
    ir: false,
    th: false,
    nv: false,
    rel: false,
    veille: false,
    live: false,
    amis: false,
    feu: false,
    etiquettes: false,
    traces: false,
    mesure: false,
    bulles: false,
    auto: false,
    horloge: false,
    hebdo: false,
  };
}

export type StewardAct =
  | { id: "vis-ir"; text: string }
  | { id: "ir-vis"; text: string }
  | { id: "weekly"; text: string }
  | { id: "note"; text: string };

const WEEK_MS = 6 * 24 * 60 * 60 * 1000;

export function weeklyDue(opts: {
  now: number;
  weeklyDay: number;
  weeklyHour: number;
  lastWeeklyAt: number;
}): boolean {
  if (opts.lastWeeklyAt > 0 && opts.now - opts.lastWeeklyAt < WEEK_MS) return false;
  const d = new Date(opts.now);
  return d.getUTCDay() === opts.weeklyDay && d.getUTCHours() === opts.weeklyHour;
}

/** Décisions sûres. Aucune émission, aucun acquittement, aucun personnel. */
/**
 * L'image visible au centre de la vue, telle que la règle « Photo ≤ 60 min » la lit : en vue
 * large, son âge en minutes (null : pas d'image) ; en vue fine, l'archive datée, où l'IR à 2 km ne
 * montrerait rien ; null tout court : pas encore lue, la règle attend.
 */
export type PhotoCentre = { vue: "large"; ageMin: number | null } | { vue: "fine" } | null;

export function planSteward(opts: {
  now: number;
  photo: PhotoCentre;
  satLayer: SatLayer;
  heldIr: boolean;
  firms: number;
  firmsSilent: boolean;
  flags: StewardFlags;
  weeklyDay: number;
  weeklyHour: number;
  lastWeeklyAt: number;
}): StewardAct[] {
  const acts: StewardAct[] = [];
  const p = opts.photo;
  if (
    opts.flags.photo &&
    opts.satLayer === "vis" &&
    p?.vue === "large" &&
    (p.ageMin == null || p.ageMin > 60)
  ) {
    acts.push({
      id: "vis-ir",
      text:
        p.ageMin == null
          ? "Pas d'image visible au centre. Passage en IR 10.5."
          : `Image visible au centre de ${p.ageMin} min, plus de 60. Passage en IR 10.5.`,
    });
  } else if (opts.flags.photo && opts.heldIr && opts.satLayer === "ir" && p) {
    if (p.vue === "fine") {
      acts.push({ id: "ir-vis", text: "Vue fine : retour au visible, l'archive datée." });
    } else if (p.ageMin != null && p.ageMin <= 45) {
      acts.push({
        id: "ir-vis",
        text: `Image visible revenue, ${p.ageMin} min. Retour au visible.`,
      });
    }
  }
  if (opts.flags.feu && opts.firmsSilent && opts.firms === 0) {
    acts.push({ id: "note", text: "VIIRS silencieux. Le passage suivant relit les points." });
  }
  if (
    opts.flags.hebdo &&
    weeklyDue({
      now: opts.now,
      weeklyDay: opts.weeklyDay,
      weeklyHour: opts.weeklyHour,
      lastWeeklyAt: opts.lastWeeklyAt,
    })
  ) {
    acts.push({
      id: "weekly",
      text: "Maintenance hebdomadaire : cache image vidé, scènes relues.",
    });
  }
  return acts;
}
