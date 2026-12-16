/** Affiliation des pistes RÉELLES : nos drones, le trafic ASECNA du théâtre, le civil coopératif. */
import type { FriendKind, Track } from "./types";

/**
 * AMI au sens APP-6 : le trafic ASECNA du théâtre et nos drones confirmés par le chef. Le cadre vert
 * de la carte, la bascule « Amis », le filtre « Ami » et le compte du bandeau disent tous cette même
 * chose. Aucune piste n'est dite FATL : le poste ne lit pas l'IFF militaire (les fiches FATL du
 * catalogue restent des fiches).
 */
export function isFriend(t: { friendKind?: FriendKind | null }): boolean {
  return t.friendKind === "asecna" || t.friendKind === "drone";
}

/**
 * Trafic COOPÉRATIF : il se déclare en clair (ASECNA, civil hors du théâtre, nos drones). Ce n'est
 * pas une piste C-UAS : la posture, les raids et les bulles l'ignorent. Le civil y est NEUTRE, pas
 * ami. Avant, les deux notions portaient le même nom, avec deux définitions dans le code : le civil
 * était « ami » pour les filtres et « neutre » pour le cadre APP-6.
 */
export function isCooperatif(t: { friendKind?: FriendKind | null }): boolean {
  return isFriend(t) || t.friendKind === "civil";
}

export function friendLabel(kind: FriendKind): string {
  return kind === "fatl"
    ? "FATL"
    : kind === "civil"
      ? "Civil"
      : kind === "drone"
        ? "Drone"
        : "ASECNA";
}

export function friendBlurb(kind: FriendKind): string {
  if (kind === "civil") {
    return "Trafic civil 1090ES hors zone ASECNA — coopératif, affiliation neutre. Pas une piste C-UAS.";
  }
  if (kind === "drone") {
    return "Un de NOS drones (registre du poste), sa piste 1090ES confirmée par le chef : suivi comme ami, pas une intrusion.";
  }
  return "Trafic IFR ASECNA (FIR FTTT) — ADS-B / Mode S. Plan de vol civil, pas un UAS.";
}

/** Pistes amies réellement entendues : nos drones (appariés par le chef) et le trafic ASECNA. */
export function countFriends(tracks: Track[]): { drone: number; asecna: number; n: number } {
  let drone = 0;
  let asecna = 0;
  for (const t of tracks) {
    if (t.idState === "perdu") continue;
    if (t.friendKind === "drone") drone += 1;
    else if (t.friendKind === "asecna") asecna += 1;
  }
  return { drone, asecna, n: drone + asecna };
}
