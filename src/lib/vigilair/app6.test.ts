import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { affiliationOf } from "./app6.ts";
import { isCooperatif, isFriend } from "./friends.ts";
import { liveAcToTrack, type LiveAc } from "./live-adsb.ts";
import type { Track } from "./types.ts";

const FAIBLE = "faible" as const;
const ELEVEE = "elevee" as const;

function track(over: Partial<Track>): Track {
  return {
    id: "t",
    callsign: "TEST",
    lat: 12,
    lon: 15,
    altM: 1000,
    heading: 90,
    speedKmh: 200,
    climbMs: 0,
    trail: [],
    truePlatformId: "adsb-uav",
    idState: "detecte",
    confidence: 90,
    origin: null,
    classGuess: null,
    hypotheses: [{ platformId: "adsb-uav", score: 90 }],
    sensors: [],
    firstSeen: 0,
    lastUpdate: 0,
    dwellS: 0,
    confirmedAt: 0,
    cpa: null,
    siteWarned: true,
    launchFix: null,
    locked: false,
    corridor: "",
    feed: "adsb",
    ...over,
  } as Track;
}

describe("affiliation APP-6", () => {
  it("un ami ASECNA est AMI", () => {
    assert.equal(affiliationOf(track({ friendKind: "asecna" }), FAIBLE).affiliation, "ami");
  });

  it("notre drone inscrit est AMI, et son nom est donné", () => {
    const r = affiliationOf(track({ friendKind: "drone", ownDrone: "Aile-03" }), FAIBLE);
    assert.deepEqual(r, { affiliation: "ami", reason: "Notre drone · Aile-03" });
  });

  it("une piste sans IFF ni mandat reste INCONNU, jamais hostile par défaut", () => {
    assert.equal(affiliationOf(track({ origin: "XX" }), FAIBLE).affiliation, "inconnu");
    assert.equal(affiliationOf(track({ origin: null }), FAIBLE).affiliation, "inconnu");
  });

  it("un mandat CN à menace élevée est HOSTILE ; à faible menace, SUSPECT", () => {
    assert.equal(affiliationOf(track({ origin: "CN" }), ELEVEE).affiliation, "hostile");
    assert.equal(affiliationOf(track({ origin: "CN" }), FAIBLE).affiliation, "suspect");
  });

  it("un 1090ES civil confirmé hors mandat est NEUTRE", () => {
    const t = track({ feed: "adsb", idState: "confirme", origin: "XX", military: false, category: "A3" });
    assert.equal(affiliationOf(t, FAIBLE).affiliation, "neutre");
  });

  it("un civil hors zone ASECNA est NEUTRE, pas ami", () => {
    const t = track({ feed: "adsb", idState: "confirme", origin: "XX", friendKind: "civil", category: "A3" });
    assert.equal(affiliationOf(t, FAIBLE).affiliation, "neutre");
  });
});

/** Un avion entendu en 1090, tel que l'agrégateur le rend (valeurs d'un A320 réel au FL350). */
function avion(over: Partial<LiveAc> = {}): LiveAc {
  return {
    hex: "3c6444",
    flight: "DLH570",
    flightTx: true,
    messages: 40,
    lat: 12.2,
    lon: 15.1,
    altM: 10668,
    gsKmh: 820,
    track: 180,
    climbMs: 0,
    squawk: "2000",
    icaoType: "A20N",
    reg: null,
    rssi: -12,
    emergency: null,
    seenS: 3,
    onGround: false,
    category: "A3",
    nic: 8,
    nacp: 9,
    sil: null,
    military: false,
    posSource: "adsb",
    rcM: null,
    ...over,
  };
}

describe("ami, coopératif, inconnu : ce que le 1090 dit d'un avion", () => {
  const T = Date.UTC(2026, 11, 6, 11, 40);

  it("un avion de ligne au-dessus du Tchad est ASECNA, ami ; au-dessus de Paris, civil neutre", () => {
    const tchad = liveAcToTrack(avion(), T);
    assert.equal(tchad.friendKind, "asecna");
    assert.equal(isFriend(tchad), true);
    assert.equal(affiliationOf(tchad, FAIBLE).affiliation, "ami");
    const paris = liveAcToTrack(avion({ lat: 48.86, lon: 2.35 }), T);
    assert.equal(paris.friendKind, "civil");
    assert.equal(isFriend(paris), false);
    assert.equal(isCooperatif(paris), true);
    assert.notEqual(affiliationOf(paris, FAIBLE).affiliation, "ami");
  });

  it("un militaire au-dessus du Tchad n'est pas ASECNA : il reste inconnu, à identifier", () => {
    const mil = liveAcToTrack(avion({ hex: "ae1234", flight: "RCH123", military: true }), T);
    assert.equal(mil.friendKind, undefined);
    assert.equal(isFriend(mil), false);
    assert.equal(isCooperatif(mil), false);
    assert.equal(affiliationOf(mil, FAIBLE).affiliation, "inconnu");
  });
});

