/**
 * Détection de CHANGEMENT entre deux images datées du même cadre — différence brute d'image,
 * pas une détection d'objet ni une identité. On allume les pixels qui ont bougé entre deux passages
 * (une piste nouvelle, un bâtiment, un engin apparu), l'œil de l'opérateur tranche. Classique, réel,
 * honnête : rien n'est inventé, aucun modèle ne « reconnaît » qui que ce soit.
 *
 * Fonction pure (travaille sur des tableaux RGBA), donc testable sans canvas.
 */

export type DiffOptions = {
  /** Seuil de différence moyenne par canal (0..255) au-delà duquel un pixel est « changé ». */
  threshold?: number;
  /** Teinte RGBA posée sur les pixels changés. */
  tint?: [number, number, number, number];
  /** Somme R+G+B en-dessous de laquelle un pixel est « sans donnée » (bord, pas de passage) et ignoré. */
  noData?: number;
  /** Si vrai, le résultat inclut un masque binaire des pixels changés (pour l'analyse de zones). */
  mask?: boolean;
};

export type DiffResult = {
  /** Masque RGBA à superposer : teinte sur le changement, transparent ailleurs. */
  overlay: Uint8ClampedArray;
  /** Fraction de pixels changés (hors sans-donnée), 0..1. */
  changedFrac: number;
  /** Nombre de pixels comparés (hors sans-donnée). */
  compared: number;
  /** Masque binaire 1=changé / 0=inchangé (si opts.mask). Pour l'analyse de zones de mouvement. */
  mask?: Uint8Array;
  width: number;
  height: number;
};

/** Une zone de mouvement : son étendue (boîte), son aire en pixels, son centre. Géométrie, pas identité. */
export type MoveBlob = {
  area: number;
  x0: number;
  y0: number;
  x1: number;
  y1: number;
  cx: number;
  cy: number;
};

export type PresenceStats = {
  /** Nombre de zones de mouvement distinctes (≥ minArea). */
  count: number;
  /** Total de pixels en mouvement. */
  totalChanged: number;
  /** La plus grande zone, ou null. */
  largest: MoveBlob | null;
};

/**
 * Indice de PRÉSENCE — lecture prudente de la géométrie d'une zone de mouvement. Ce n'est PAS une
 * reconnaissance d'objet ni une identité : juste « petit/compact » vs « large/allongé », pour aider
 * l'opérateur à décider où regarder. Le mot « piéton » / « véhicule » est un INDICE à confirmer à
 * l'œil sur la capture, jamais une détermination automatique.
 */
export type PresenceHint = {
  sizePct: number;
  aspect: number;
  where: string;
  hint: string;
};

/**
 * Compare `before` et `after` (RGBA, même taille) et renvoie un calque de changement.
 * Un pixel quasi-noir dans l'une des scènes (sans passage / hors emprise) n'est jamais compté comme
 * un changement : on n'invente pas de l'activité là où il n'y a pas d'image.
 */
export function diffHeatmap(
  before: Uint8ClampedArray | Uint8Array,
  after: Uint8ClampedArray | Uint8Array,
  width: number,
  height: number,
  opts: DiffOptions = {},
): DiffResult {
  const threshold = opts.threshold ?? 30;
  const [tr, tg, tb, ta] = opts.tint ?? [255, 64, 0, 150];
  const noData = opts.noData ?? 24;
  const n = width * height;
  const overlay = new Uint8ClampedArray(n * 4);
  const mask = opts.mask ? new Uint8Array(n) : undefined;
  let changed = 0;
  let compared = 0;
  for (let i = 0; i < n; i++) {
    const p = i * 4;
    const br = before[p];
    const bg = before[p + 1];
    const bb = before[p + 2];
    const ar = after[p];
    const ag = after[p + 1];
    const ab = after[p + 2];
    if (br + bg + bb < noData || ar + ag + ab < noData) continue; // sans donnée : ignoré
    compared++;
    const d = (Math.abs(br - ar) + Math.abs(bg - ag) + Math.abs(bb - ab)) / 3;
    if (d >= threshold) {
      overlay[p] = tr;
      overlay[p + 1] = tg;
      overlay[p + 2] = tb;
      overlay[p + 3] = ta;
      if (mask) mask[i] = 1;
      changed++;
    }
  }
  return { overlay, changedFrac: compared ? changed / compared : 0, compared, mask, width, height };
}

/**
 * Le seuil de différence sur les images d'ANALYSE (réflectance de 0 à 0,65 sur 0 à 255,
 * sentinel-public.ts) : 13, soit 0,033 de réflectance en moyenne sur rouge, vert et bleu. C'est le
 * même écart physique que le seuil 34 de l'image « visual » de l'ESA (0,1007 par compte), sur lequel
 * Komé a été réglée — mais il voit enfin le désert, que l'image « visual » saturait.
 */
export const SEUIL_REFLECTANCE = 13;
/** Sur l'image d'analyse, transparent (hors scène) se lit noir : en dessous de 3, pas de donnée. */
export const NODATA_REFLECTANCE = 3;

/** Le réglage de la différence selon l'image comparée : réflectance (sans clé), ou composite à clé. */
export function reglageDiff(reflectance: boolean): { threshold: number; noData: number } {
  return reflectance
    ? { threshold: SEUIL_REFLECTANCE, noData: NODATA_REFLECTANCE }
    : { threshold: 34, noData: 24 };
}

/**
 * NDVI (en réflectances, sentinel-public.ts) sous lequel un pixel est du sol nu, du bâti ou de
 * l'eau : la valeur usuelle du sol nu. Jusqu'au 16 décembre 2026, le NDVI était calculé sur les
 * comptes bruts, décalage de 1000 compris, et tiré vers zéro (0,18 pour une savane sèche à 0,30) :
 * de la végétation clairsemée passait pour du sol nu. Mesuré à Komé avec le NDVI juste : la plus
 * grande zone de sol nu changé entre les passages du 5 et du 15 décembre passe de 10,6 à 0,8 ha.
 */
export const NDVI_SOL = 0.2;

/**
 * Les classes de la classification de scène de l'ESA (SCL) qu'on ne compare pas : 0 sans donnée,
 * 1 saturé, 2 zone sombre (ombre du relief), 3 ombre de nuage, 8 et 9 nuages, 10 cirrus, 11 neige.
 * (Les mêmes que sentinel-public.ts, qui choisit les passages assez nets.)
 */
export const SCL_MASQUEES: ReadonlySet<number> = new Set([0, 1, 2, 3, 8, 9, 10, 11]);
export const SCL_VEGETATION = 4;

/** Le NDVI d'un pixel d'une image NDVI rendue en gris (−1 → 0, +1 → 255) ; null sans donnée. */
export function ndviDuPixel(gris: Uint8ClampedArray | Uint8Array, i: number): number | null {
  if (gris[i * 4 + 3] === 0) return null;
  return (gris[i * 4] / 255) * 2 - 1;
}

/** Les classes « nuage ou ombre » dont l'ESA rate souvent les bords : on élargit leur masque. */
const SCL_NUAGE_OMBRE: ReadonlySet<number> = new Set([3, 8, 9, 10]);
/**
 * L'élargissement, en pixels du cadre (25 m) : 20 px, soit 500 m autour de chaque nuage ou ombre.
 * L'ombre d'un nuage tombe à quelques centaines de mètres de lui ; mesuré en Arabie (16 décembre
 * 2026) : avec 100 m, 5,3 % du cadre « changeait » encore au bord des ombres ; avec 500 m, 2,1 %.
 */
export const MARGE_NUAGE_PX = 20;

/**
 * Le masque des pixels qu'on ne compare pas : classes masquées à l'une des dates, et une marge de
 * `marge` pixels autour des nuages et de leurs ombres (dilatation carrée, deux passes linéaires).
 */
export function masqueComparaison(
  sclAvant: Uint8ClampedArray | Uint8Array,
  sclApres: Uint8ClampedArray | Uint8Array,
  width: number,
  height: number,
  marge = MARGE_NUAGE_PX,
): Uint8Array {
  const n = width * height;
  const masque = new Uint8Array(n);
  const nuage = new Uint8Array(n);
  const classe = (scl: Uint8ClampedArray | Uint8Array, i: number) =>
    scl[i * 4 + 3] === 0 ? 0 : scl[i * 4]!;
  for (let i = 0; i < n; i++) {
    const a = classe(sclAvant, i);
    const b = classe(sclApres, i);
    if (SCL_MASQUEES.has(a) || SCL_MASQUEES.has(b)) masque[i] = 1;
    if (SCL_NUAGE_OMBRE.has(a) || SCL_NUAGE_OMBRE.has(b)) nuage[i] = 1;
  }
  if (marge <= 0) return masque;
  // Dilatation séparable : d'abord le long des lignes, puis des colonnes.
  const lignes = new Uint8Array(n);
  for (let y = 0; y < height; y++) {
    let dernier = -Infinity;
    for (let x = 0; x < width; x++) {
      if (nuage[y * width + x]) dernier = x;
      if (x - dernier <= marge) lignes[y * width + x] = 1;
    }
    dernier = Infinity;
    for (let x = width - 1; x >= 0; x--) {
      if (nuage[y * width + x]) dernier = x;
      if (dernier - x <= marge) lignes[y * width + x] = 1;
    }
  }
  for (let x = 0; x < width; x++) {
    let dernier = -Infinity;
    for (let y = 0; y < height; y++) {
      if (lignes[y * width + x]) dernier = y;
      if (y - dernier <= marge) masque[y * width + x] = 1;
    }
    dernier = Infinity;
    for (let y = height - 1; y >= 0; y--) {
      if (lignes[y * width + x]) dernier = y;
      if (dernier - y <= marge) masque[y * width + x] = 1;
    }
  }
  return masque;
}

/** La médiane et l'écart interquartile d'un histogramme de 256 valeurs. */
function quartiles(h: Uint32Array, total: number): { q1: number; med: number; q3: number } {
  const rang = (f: number) => {
    let cumul = 0;
    const cible = f * total;
    for (let v = 0; v < 256; v++) {
      cumul += h[v]!;
      if (cumul >= cible) return v;
    }
    return 255;
  };
  return { q1: rang(0.25), med: rang(0.5), q3: rang(0.75) };
}

/**
 * NORMALISATION RADIOMÉTRIQUE RELATIVE : l'image d'avant ramenée sur celle d'après, bande par bande,
 * par la droite qui aligne leurs médianes et leurs écarts interquartiles, calculés sur les pixels
 * comparables. Un voile de poussière, une brume ou un autre éclairage, qui touche tout le cadre,
 * disparaît ; une fosse, locale, reste. Mesuré en Arabie (11 → 16 décembre 2026, voile de
 * poussière) : sans elle, 28 % du cadre « changeait ». Pente bornée à [0,5 ; 2].
 */
export function normaliserAvant(
  before: Uint8ClampedArray | Uint8Array,
  after: Uint8ClampedArray | Uint8Array,
  exclus: Uint8Array | null,
  width: number,
  height: number,
  noData = 24,
): Uint8ClampedArray {
  const n = width * height;
  const sortie = new Uint8ClampedArray(before);
  for (let c = 0; c < 3; c++) {
    const ha = new Uint32Array(256);
    const hb = new Uint32Array(256);
    let total = 0;
    for (let i = 0; i < n; i++) {
      const p = i * 4;
      if (exclus?.[i]) continue;
      if (before[p]! + before[p + 1]! + before[p + 2]! < noData) continue;
      if (after[p]! + after[p + 1]! + after[p + 2]! < noData) continue;
      ha[before[p + c]!]!++;
      hb[after[p + c]!]!++;
      total++;
    }
    if (total < 100) return new Uint8ClampedArray(before);
    const a = quartiles(ha, total);
    const b = quartiles(hb, total);
    const iqrA = Math.max(1, a.q3 - a.q1);
    const pente = Math.min(2, Math.max(0.5, (b.q3 - b.q1) / iqrA));
    for (let i = 0; i < n; i++) {
      const p = i * 4;
      if (before[p]! + before[p + 1]! + before[p + 2]! < noData) continue;
      sortie[p + c] = Math.round(b.med + (before[p + c]! - a.med) * pente);
    }
  }
  return sortie;
}

export type ChangementClasse = DiffResult & {
  /** Part des pixels avec image aux deux dates que la classification masque (nuage, ombre, neige). */
  masqueFrac: number;
  /** Part du cadre comparé qui a changé sur du sol nu aux deux dates. */
  solFrac: number;
  /** Part qui a changé là où il y a de la végétation à l'une des dates : la saison, d'abord. */
  vegFrac: number;
  /** Les zones connexes de sol nu changé (4 pixels au moins), de la plus grande à la plus petite. */
  zonesSol: MoveBlob[];
  /** Pixel par pixel : 1 si du sol nu a changé. */
  masqueSol: Uint8Array;
  /** Pixel par pixel : 1 si les deux dates ont une image comparable (ni masquée, ni hors scène). */
  comparable: Uint8Array;
};

/**
 * Le changement entre deux passages, trié par le NDVI des deux dates. Changé sur du SOL NU aux deux
 * dates (NDVI < 0,2 avant et après) : une fosse, une piste, un bâtiment, un engin, de l'eau qui
 * monte — c'est ce qui compte pour la sonnerie, et le calque le teinte en orange. Changé là où il
 * y a de la VÉGÉTATION à l'une des dates : la savane qui sèche ou reverdit, d'abord ; le calque le
 * teinte en vert pâle, à l'œil de l'opérateur. Un défrichage tombe dans cette seconde part le jour
 * où il a lieu ; le passage suivant, la fosse qui s'agrandit sur le sol nu, fait sonner.
 * Sans NDVI lisible pour un pixel, il est rangé avec la végétation : on ne sonne pas sur un doute.
 */
export function classerChangement(
  before: Uint8ClampedArray | Uint8Array,
  after: Uint8ClampedArray | Uint8Array,
  ndviAvant: Uint8ClampedArray | Uint8Array,
  ndviApres: Uint8ClampedArray | Uint8Array,
  width: number,
  height: number,
  opts: DiffOptions & {
    /**
     * La classification de scène de l'ESA (SCL) des deux passages, rendue en gris (la classe) :
     * nuages, ombres et neige masqués, végétation reconnue. Sans elle, le NDVI seul trie ; il prend
     * la neige pour du sol nu (mesuré en Mongolie : 6 057 ha « changés » sur un cadre enneigé).
     */
    sclAvant?: Uint8ClampedArray | Uint8Array;
    sclApres?: Uint8ClampedArray | Uint8Array;
    /** La marge autour des nuages et des ombres, en pixels (MARGE_NUAGE_PX par défaut). */
    margeNuage?: number;
  } = {},
): ChangementClasse {
  const { sclAvant, sclApres, margeNuage, ...diffOpts } = opts;
  const noData = opts.noData ?? 24;
  const exclus =
    sclAvant && sclApres
      ? masqueComparaison(sclAvant, sclApres, width, height, margeNuage ?? MARGE_NUAGE_PX)
      : null;
  // L'avant ramené sur l'après (voile, brume, éclairage), puis la différence.
  const avant = normaliserAvant(before, after, exclus, width, height, noData);
  const res = diffHeatmap(avant, after, width, height, { ...diffOpts, mask: true });
  const masque = res.mask!;
  const classe = (scl: Uint8ClampedArray | Uint8Array | undefined, i: number) =>
    scl ? (scl[i * 4 + 3] === 0 ? 0 : scl[i * 4]!) : null;
  let sol = 0;
  let veg = 0;
  let masques = 0;
  const masqueSol = new Uint8Array(width * height);
  const comparable = new Uint8Array(width * height);
  for (let i = 0; i < width * height; i++) {
    const ca = classe(sclAvant, i);
    const cb = classe(sclApres, i);
    const p = i * 4;
    const avecImage =
      before[p]! + before[p + 1]! + before[p + 2]! >= noData &&
      after[p]! + after[p + 1]! + after[p + 2]! >= noData;
    if (exclus?.[i]) {
      // Pas comparable : on le compte (s'il a une image aux deux dates) et on éteint son calque.
      if (avecImage) masques++;
      res.overlay[p + 3] = 0;
      masque[i] = 0;
      continue;
    }
    if (avecImage) comparable[i] = 1;
    if (!masque[i]) continue;
    const a = ndviDuPixel(ndviAvant, i);
    const b = ndviDuPixel(ndviApres, i);
    const vegetationEsa = ca === SCL_VEGETATION || cb === SCL_VEGETATION;
    if (a != null && b != null && a < NDVI_SOL && b < NDVI_SOL && !vegetationEsa) {
      sol++;
      masqueSol[i] = 1;
      continue;
    }
    veg++;
    res.overlay[p] = 190;
    res.overlay[p + 1] = 220;
    res.overlay[p + 2] = 90;
    res.overlay[p + 3] = 70;
  }
  // Les parts se lisent sur ce qui est comparable : les pixels masqués ne comptent ni pour ni contre.
  const comparables = res.compared - masques;
  return {
    ...res,
    changedFrac: comparables > 0 ? (sol + veg) / comparables : 0,
    mask: opts.mask ? masque : undefined,
    masqueFrac: res.compared ? masques / res.compared : 0,
    solFrac: comparables > 0 ? sol / comparables : 0,
    vegFrac: comparables > 0 ? veg / comparables : 0,
    zonesSol: allBlobs(masqueSol, width, height, 4).sort((x, y) => y.area - x.area),
    masqueSol,
    comparable,
  };
}

/** Le calque des changements passagers : bleu-gris, à l'œil de l'opérateur, sans compter. */
const TEINTE_PASSAGER: [number, number, number, number] = [150, 175, 215, 120];

export type ChangementConfirme = ChangementClasse & {
  /** Part du cadre comparé qui a changé sur du sol nu, mais seulement au passage précédent. */
  passagersFrac: number;
};

/*
 * Mesuré le 16 décembre 2026 sur de vraies séries : à Kouri Bougoudi, le passage du 1er décembre
 * portait des taches sombres (ombres de nuages fins, ou sable mouillé) que la classification de
 * l'ESA n'a pas vues (sol nu à 99,7 % sur 48 km). Absentes le 26 novembre comme le 6 décembre,
 * elles faisaient « changer » les deux paires qui le touchent de 52,3 et 55,9 ha. À Escondida, un
 * nuage blanc sur le sol clair, non classé, faisait 568 ha. Aucun masque instantané n'est parfait
 * sur sol clair.
 */
/**
 * Le changement CONFIRMÉ contre le passage d'avant. `recent` compare le passage précédent au
 * récent ; `avant`, le passage d'avant celui-là au même récent. Un pixel de sol nu changé ne compte
 * que s'il a aussi changé contre le passage d'avant (ou s'il n'y est pas comparable : nuage, hors
 * scène — on ne peut alors pas le juger, il compte). Sinon, le récent ressemble au passage d'avant :
 * c'est le passage précédent qui était seul différent — ombre, nuage non classé, sol mouillé,
 * poussière — et le changement est PASSAGER : teinté bleu-gris, il ne compte pas.
 */
export function confirmerContreAvant(
  recent: ChangementClasse,
  avant: ChangementClasse,
  width: number,
  height: number,
): ChangementConfirme {
  const n = width * height;
  const masqueSol = new Uint8Array(n);
  const overlay = new Uint8ClampedArray(recent.overlay);
  let confirmes = 0;
  let passagers = 0;
  for (let i = 0; i < n; i++) {
    if (!recent.masqueSol[i]) continue;
    if (avant.masqueSol[i] || !avant.comparable[i]) {
      masqueSol[i] = 1;
      confirmes++;
      continue;
    }
    passagers++;
    overlay.set(TEINTE_PASSAGER, i * 4);
  }
  // Mêmes dénominateurs que `recent` : la part de sol nu qui reste, et celle qui était passagère.
  const total = confirmes + passagers;
  const parPixel = total > 0 ? recent.solFrac / total : 0;
  return {
    ...recent,
    overlay,
    masqueSol,
    solFrac: confirmes * parPixel,
    passagersFrac: passagers * parPixel,
    changedFrac: recent.changedFrac - passagers * parPixel,
    zonesSol: allBlobs(masqueSol, width, height, 4).sort((x, y) => y.area - x.area),
  };
}

/** Les images décodées d'un passage : réflectance (ou image à clé), NDVI, classification de l'ESA. */
export type PassagePixels = {
  img: Uint8ClampedArray | Uint8Array;
  ndvi: Uint8ClampedArray | Uint8Array | null;
  scl?: Uint8ClampedArray | Uint8Array;
};

/**
 * La mesure d'un site, la même pour le comparateur et la surveillance : le passage précédent
 * (`ancien`) contre le récent, trié par NDVI et classification, puis confirmé contre le passage
 * d'avant (`avant`) s'il y en a un. Sans NDVI (composites à clé) : la différence brute seule.
 * `contreAvant` (le passage d'avant contre le récent) sert à juger, au passage suivant, une zone
 * apparue (partQuiTient).
 */
export function mesurerPassages(
  ancien: PassagePixels,
  recent: PassagePixels,
  avant: PassagePixels | null,
  width: number,
  height: number,
  reflectance: boolean,
): { classe: ChangementConfirme | null; brut: DiffResult; contreAvant: ChangementClasse | null } {
  const reglage = reglageDiff(reflectance);
  if (!ancien.ndvi || !recent.ndvi) {
    const brut = diffHeatmap(ancien.img, recent.img, width, height, { ...reglage, mask: true });
    return { classe: null, brut, contreAvant: null };
  }
  const classer = (a: PassagePixels, r: PassagePixels) =>
    classerChangement(a.img, r.img, a.ndvi!, r.ndvi!, width, height, {
      ...reglage,
      sclAvant: a.scl,
      sclApres: r.scl,
    });
  const paire = classer(ancien, recent);
  if (!avant?.ndvi) return { classe: { ...paire, passagersFrac: 0 }, brut: paire, contreAvant: null };
  const contreAvant = classer(avant, recent);
  return { classe: confirmerContreAvant(paire, contreAvant, width, height), brut: paire, contreAvant };
}

/**
 * Une zone apparue au passage précédent tient-elle au passage récent ? `apparu` compare le passage
 * d'avant au précédent (là où la zone est apparue), `ensuite` le même passage d'avant au récent.
 * Dans la boîte de la zone : la part des pixels apparus qui ont encore changé, sur ceux qu'on peut
 * juger (comparables au récent). `jugeable` dit la part des pixels apparus qu'on a pu juger.
 */
export function partQuiTient(
  apparu: ChangementClasse,
  ensuite: ChangementClasse,
  zone: { x0: number; y0: number; x1: number; y1: number },
  width: number,
): { part: number; jugeable: number } {
  let apparus = 0;
  let juges = 0;
  let tiennent = 0;
  for (let y = zone.y0; y <= zone.y1; y++) {
    for (let x = zone.x0; x <= zone.x1; x++) {
      const i = y * width + x;
      if (!apparu.masqueSol[i]) continue;
      apparus++;
      if (!ensuite.comparable[i]) continue;
      juges++;
      if (ensuite.masqueSol[i]) tiennent++;
    }
  }
  return { part: juges ? tiennent / juges : 0, jugeable: apparus ? juges / apparus : 0 };
}

/** La surface d'une zone en hectares, à `mpp` mètres par pixel. */
export function hectares(pixels: number, mpp: number): number {
  return (pixels * mpp * mpp) / 10_000;
}

/**
 * Regroupe les pixels en mouvement en ZONES connexes (4-connexité, pile itérative — pas de récursion).
 * Renvoie TOUTES les zones ≥ minArea (boîte + aire + centre). Pure : géométrie de changement, aucun
 * modèle, aucune identité.
 */
export function allBlobs(mask: Uint8Array, width: number, height: number, minArea = 4): MoveBlob[] {
  const n = width * height;
  const seen = new Uint8Array(n);
  const stack: number[] = [];
  const blobs: MoveBlob[] = [];
  for (let start = 0; start < n; start++) {
    if (!mask[start] || seen[start]) continue;
    let area = 0;
    let x0 = width;
    let y0 = height;
    let x1 = -1;
    let y1 = -1;
    let sx = 0;
    let sy = 0;
    stack.length = 0;
    stack.push(start);
    seen[start] = 1;
    while (stack.length) {
      const idx = stack.pop()!;
      const x = idx % width;
      const y = (idx - x) / width;
      area++;
      sx += x;
      sy += y;
      if (x < x0) x0 = x;
      if (y < y0) y0 = y;
      if (x > x1) x1 = x;
      if (y > y1) y1 = y;
      if (x > 0 && mask[idx - 1] && !seen[idx - 1]) { seen[idx - 1] = 1; stack.push(idx - 1); }
      if (x < width - 1 && mask[idx + 1] && !seen[idx + 1]) { seen[idx + 1] = 1; stack.push(idx + 1); }
      if (y > 0 && mask[idx - width] && !seen[idx - width]) { seen[idx - width] = 1; stack.push(idx - width); }
      if (y < height - 1 && mask[idx + width] && !seen[idx + width]) { seen[idx + width] = 1; stack.push(idx + width); }
    }
    if (area < minArea) continue;
    blobs.push({ area, x0, y0, x1, y1, cx: sx / area, cy: sy / area });
  }
  return blobs;
}

/**
 * Fusionne les zones dont les boîtes sont proches (à ≤ gap px). Un objet qui se déplace produit en
 * différence d'image deux bandes (départ + arrivée) : on les recolle pour qu'UNE cible = UNE zone,
 * au lieu de deux. Centre pondéré par l'aire. Pure.
 */
export function mergeNearbyBlobs(blobs: MoveBlob[], gap: number): MoveBlob[] {
  const items = blobs.map((b) => ({ ...b }));
  let merged = true;
  while (merged) {
    merged = false;
    outer: for (let i = 0; i < items.length; i++) {
      for (let j = i + 1; j < items.length; j++) {
        const a = items[i]!;
        const b = items[j]!;
        const near =
          a.x0 - gap <= b.x1 && b.x0 - gap <= a.x1 && a.y0 - gap <= b.y1 && b.y0 - gap <= a.y1;
        if (!near) continue;
        const area = a.area + b.area;
        items[i] = {
          area,
          x0: Math.min(a.x0, b.x0),
          y0: Math.min(a.y0, b.y0),
          x1: Math.max(a.x1, b.x1),
          y1: Math.max(a.y1, b.y1),
          cx: (a.cx * a.area + b.cx * b.area) / area,
          cy: (a.cy * a.area + b.cy * b.area) / area,
        };
        items.splice(j, 1);
        merged = true;
        break outer;
      }
    }
  }
  return items;
}

/**
 * Agrégat de présence : nombre de zones ≥ minArea, total de pixels changés, et la plus grande zone.
 */
export function blobStats(mask: Uint8Array, width: number, height: number, minArea = 4): PresenceStats {
  let totalChanged = 0;
  for (let i = 0; i < mask.length; i++) totalChanged += mask[i] ? 1 : 0;
  const blobs = allBlobs(mask, width, height, minArea);
  let largest: MoveBlob | null = null;
  for (const b of blobs) if (!largest || b.area > largest.area) largest = b;
  return { count: blobs.length, totalChanged, largest };
}

/**
 * Indice de présence prudent à partir de la plus grande zone. Le label piéton/véhicule est un
 * INDICE (à confirmer à l'œil), jamais une détermination : la géométrie d'un diff ne reconnaît
 * personne ni rien.
 */
export function presenceHint(largest: MoveBlob | null, width: number, height: number): PresenceHint {
  if (!largest) return { sizePct: 0, aspect: 1, where: "—", hint: "aucune zone nette" };
  const sizePct = Math.round((largest.area / (width * height)) * 1000) / 10;
  const w = largest.x1 - largest.x0 + 1;
  const h = largest.y1 - largest.y0 + 1;
  const aspect = Math.round((w / Math.max(1, h)) * 100) / 100;
  const fx = largest.cx / width;
  const fy = largest.cy / height;
  const hx = fx < 0.34 ? "gauche" : fx > 0.66 ? "droite" : "centre";
  const hy = fy < 0.34 ? "haut" : fy > 0.66 ? "bas" : "milieu";
  const where = `${hy}-${hx}`;
  let hint: string;
  if (sizePct < 0.8) hint = "mouvement ténu";
  else if (sizePct < 2.5 && aspect <= 1.1) hint = "silhouette compacte (piéton possible)";
  else if (sizePct >= 4 && aspect >= 1.3) hint = "masse large (véhicule possible)";
  else hint = "présence indéterminée";
  return { sizePct, aspect, where, hint };
}

/** Luminance perçue (Rec. 601) d'un pixel RGBA à l'offset p. */
function lumAt(px: Uint8ClampedArray | Uint8Array, p: number): number {
  return 0.299 * px[p]! + 0.587 * px[p + 1]! + 0.114 * px[p + 2]!;
}

/**
 * Changement GLOBAL d'image (éclairage, exposition, voile) : une part énorme du cadre bascule d'un
 * coup. À distinguer d'une intrusion (locale) pour ne pas sonner une fausse alerte et ré-étalonner.
 */
export function isGlobalChange(changedFrac: number, thr = 0.45): boolean {
  return changedFrac >= thr;
}

/**
 * Avant-plan = pixels dont la luminance s'écarte du fond au-delà du seuil. Renvoie le même objet que
 * diffHeatmap (overlay + masque + fraction), mais contre le MODÈLE DE FOND, pas la trame précédente.
 */
export function foregroundDiff(
  bg: Float32Array,
  cur: Uint8ClampedArray | Uint8Array,
  width: number,
  height: number,
  opts: DiffOptions = {},
): DiffResult {
  const threshold = opts.threshold ?? 30;
  const [tr, tg, tb, ta] = opts.tint ?? [255, 64, 0, 150];
  const noData = opts.noData ?? 24;
  const n = width * height;
  const overlay = new Uint8ClampedArray(n * 4);
  const mask = opts.mask ? new Uint8Array(n) : undefined;
  let changed = 0;
  let compared = 0;
  for (let i = 0; i < n; i++) {
    const p = i * 4;
    if (cur[p]! + cur[p + 1]! + cur[p + 2]! < noData) continue; // sans donnée
    compared++;
    if (Math.abs(lumAt(cur, p) - bg[i]!) >= threshold) {
      overlay[p] = tr;
      overlay[p + 1] = tg;
      overlay[p + 2] = tb;
      overlay[p + 3] = ta;
      if (mask) mask[i] = 1;
      changed++;
    }
  }
  return { overlay, changedFrac: compared ? changed / compared : 0, compared, mask, width, height };
}

/**
 * Direction ÉCRAN d'un déplacement (dx vers la droite, dy vers le bas dans le repère image).
 * Renvoie un libellé 8 secteurs, ou « immobile ». C'est le SENS de la piste à l'écran, pas un cap
 * géographique : le suivi reste une aide, jamais une identité.
 */
export function frameHeading(dx: number, dy: number): string {
  if (Math.abs(dx) < 1e-6 && Math.abs(dy) < 1e-6) return "immobile";
  // atan2 avec -dy : l'axe Y image pointe vers le bas, on le retourne pour que « haut » = +90°.
  let a = (Math.atan2(-dy, dx) * 180) / Math.PI; // (-180, 180], 0 = droite, 90 = haut
  if (a < 0) a += 360; // [0, 360)
  const sectors = [
    "droite",
    "haut-droite",
    "haut",
    "haut-gauche",
    "gauche",
    "bas-gauche",
    "bas",
    "bas-droite",
  ];
  const i = Math.round(a / 45) % 8;
  return sectors[i]!;
}

/**
 * Le seuil de sonnerie d'un site, en hectares : le seuil réglé par le chef, ou deux fois ce que le
 * site change d'habitude (médiane de ses passages précédents) dès qu'on en a trois. Mesuré le 16
 * décembre 2026 sur des sites réels : les sites calmes (Komé, Tibesti, Hassi Messaoud, Mt
 * Whaleback) changent de 0 à 11 ha d'un passage à l'autre, les mines qui travaillent (Essakane,
 * Tasiast, Kibali, Escondida, Super Pit, Mahd adh Dhahab) de 24 à 80 ha. Un seuil unique sonnerait
 * à chaque passage sur une mine active, ou jamais sur un site calme.
 */
export function seuilDuSite(seuil: number, habituel: readonly number[]): number {
  if (habituel.length < 3) return seuil;
  const tries = [...habituel].sort((a, b) => a - b);
  const m = tries.length / 2;
  const mediane =
    tries.length % 2 ? tries[Math.floor(m)]! : (tries[m - 1]! + tries[m]!) / 2;
  return Math.max(seuil, 2 * mediane);
}
