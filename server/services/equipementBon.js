// ─────────────────────────────────────────────────────────────
// services/equipementBon.js — Équipement saisi dans un bon → parc du client
// ─────────────────────────────────────────────────────────────
// Quand le technicien ne choisit pas un équipement du parc mais remplit les
// champs du masque qui le décrivent (Type d'équipement, Marque, Référence,
// N° de série, Fluide, Charge — à la main ou par photo de la plaque), le bon
// enregistré crée l'équipement dans la fiche client, ou le rattache à
// l'équipement déjà connu (même n° de série, sinon même marque + modèle),
// dont seules les rubriques vides sont complétées.
// ─────────────────────────────────────────────────────────────

import Equipement, { cleClient, libelleEquipement } from "../models/equipement.js";

const sansAccent = s => String(s || "").normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().trim();
const n = s => String(s || "").normalize("NFD").replace(/[̀-ͯ]/g, "").toUpperCase().replace(/[^A-Z0-9]+/g, "");

/* Rubrique d'équipement décrite par un champ du masque (même règle que _bonCleEquip
   de saisie.html, + fluide et charge) : 'type' | 'marque' | 'modele' | 'numeroSerie' | 'fluide' | 'chargeKg' | '' */
export function cleChampEquipement(c) {
  if (!c || (c.type !== "texte" && c.type !== "liste")) return "";
  const l = sansAccent(c.libelle);
  if (/marque/.test(l)) return "marque";
  if (/serie/.test(l)) return "numeroSerie";
  if (/reference|modele/.test(l)) return "modele";
  if (/type.*(equipement|appareil|materiel)/.test(l) || /^(l')?(equipement|appareil)$/.test(l)) return "type";
  if (/fluide/.test(l)) return "fluide";
  if (/^charge|charge.*(kg|fluide)/.test(l)) return "chargeKg";   // pas « prise en charge »
  return "";
}

/* Caractéristiques de l'équipement lues dans les réponses du bon, ou null. */
export function equipementDepuisReponses(champs, reponses) {
  const v = {};
  for (const c of champs || []) {
    const k = cleChampEquipement(c);
    if (!k || v[k]) continue;
    const val = reponses ? reponses[c.id] : "";
    if (typeof val === "string" && val.trim()) v[k] = val.trim().slice(0, 200);
  }
  // Masque sans champ « N° de série » : le n° est écrit dans la référence, « AWO-E-AC 151.A16 (7975120303985126) »
  if (!v.numeroSerie && v.modele) {
    const m = /^(.*?)\s*\(([^()]*\d[^()]*)\)\s*$/.exec(v.modele);
    if (m && m[1].trim() && n(m[2]).length >= 4 && !/^(code|module|plaque|r[ée]f|art)\b/i.test(m[2].trim())) { v.modele = m[1].trim(); v.numeroSerie = m[2].trim(); }
  }
  if (v.fluide) {
    let f = v.fluide.toUpperCase().replace(/\s|-/g, "");
    if (/^\d/.test(f)) f = "R" + f;
    v.fluide = f.slice(0, 40);
  }
  if (v.chargeKg !== undefined) {
    const x = Number(String(v.chargeKg).replace(",", ".").replace(/[^\d.]/g, ""));
    v.chargeKg = Number.isFinite(x) && x > 0 ? Math.round(x * 1000) / 1000 : null;
  }
  if (!v.marque && !v.modele && !v.numeroSerie) return null;   // un simple type ne suffit pas à créer une fiche
  return v;
}

/* Photos de plaque envoyées par le mobile : 2 max, JPEG/PNG en data URL, 800 Ko max chacune. Sinon null. */
export function photosPlaqueValides(v) {
  if (!Array.isArray(v)) return null;
  const ok = v.filter(p => typeof p === "string" && /^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/=\s]+$/.test(p) && p.length < 1100000).slice(0, 2);
  return ok.length ? ok : null;
}

/* Copie figée de l'équipement conservée dans le bon. */
export function copieEquipement(e) {
  return {
    type: e.type || "", marque: e.marque || "", modele: e.modele || "", numeroSerie: e.numeroSerie || "",
    emplacement: e.emplacement || "", fluide: e.fluide || "", chargeKg: e.chargeKg ?? null,
    detectionPermanente: e.detectionPermanente || "", code: e.code || "",
    detenteurNom: e.detenteurNom || "", detenteurQualite: e.detenteurQualite || "", detenteurSiret: e.detenteurSiret || "",
    libelle: libelleEquipement(e)
  };
}

/* Crée ou retrouve l'équipement saisi dans le bon. Renvoie { equipement (lean), cree } ou null. */
export async function rattacherEquipementSaisi({ clientId, chantier, champs, reponses, creePar, photos }) {
  const photosPlaque = photosPlaqueValides(photos);
  const saisi = equipementDepuisReponses(champs, reponses);
  if (!saisi) return null;
  const clientCle = cleClient(chantier);
  if (!clientCle) return null;

  const existants = await Equipement.find({ clientId, clientCle }).lean();
  const ex = (saisi.numeroSerie && existants.find(e => e.numeroSerie && n(e.numeroSerie) === n(saisi.numeroSerie)))
    || existants.find(e => n(e.marque) === n(saisi.marque) && n(e.modele) === n(saisi.modele) && (saisi.modele || saisi.marque)
         && (!e.numeroSerie || !saisi.numeroSerie));
  if (ex) {
    const maj = {};
    for (const [k, val] of Object.entries(saisi)) if ((ex[k] == null || ex[k] === "") && val != null && val !== "") maj[k] = val;
    if (photosPlaque) { maj.photosPlaque = photosPlaque; maj.photosPlaqueLe = new Date(); }   // photos les plus récentes
    if (Object.keys(maj).length) await Equipement.updateOne({ _id: ex._id }, { $set: { ...maj, modifieLe: new Date() } });
    return { equipement: { ...ex, ...maj }, cree: false };
  }
  const nomSansRef = String(chantier).trim().replace(/\s+\d{2}-\d{2}-\d+\s*$/, "").trim();
  const e = await Equipement.create({
    clientId, clientCle, clientNom: nomSansRef,
    type: saisi.type || "", marque: saisi.marque || "", modele: saisi.modele || "", numeroSerie: saisi.numeroSerie || "",
    fluide: saisi.fluide || "", chargeKg: saisi.chargeKg ?? null,
    ...(photosPlaque ? { photosPlaque, photosPlaqueLe: new Date() } : {}),
    creePar: creePar || "bon d'intervention"
  });
  return { equipement: e.toObject(), cree: true };
}
