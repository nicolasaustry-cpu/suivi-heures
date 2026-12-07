// ─────────────────────────────────────────────────────────────
// routes/equipement.js — Parc d'équipements des clients
// ─────────────────────────────────────────────────────────────
// Fait partie du module Bons d'intervention : protégé par la même activation
// (entreprise.bonsInterventionActifs).
//
// Bureau (PC, token) :
//   GET    /api/equipements                 → tous les équipements du client (+ dernière intervention)
//   POST   /api/equipements                 → créer   { clientNom, type, marque, modele, numeroSerie, … }
//   PUT    /api/equipements/:id             → modifier
//   DELETE /api/equipements/:id             → supprimer (les bons gardent leur copie)
//   GET    /api/equipements/:id/photos      → photos de la plaque signalétique (prises sur mobile)
//   (les listes ne renvoient pas les photos, seulement leur nombre : nbPhotosPlaque)
//   POST   /api/equipements/import          → import en lot (ex. installations Organilog)
// Mobile (codeEmploye + salarieId dans le corps) :
//   POST   /api/equipements/mobile/liste    { chantier } → équipements du client de ce chantier
//   POST   /api/equipements/mobile/creer    { chantier, type, marque, modele, numeroSerie, photosPlaque? }
//   POST   /api/equipements/mobile/modifier { chantier, id, type, marque, modele, numeroSerie,
//                                             + facultatifs : toute rubrique de la fiche installation (sauf technicien) }
//   POST   /api/equipements/mobile/lire-plaque { images: [dataURL, dataURL?] }
//        → lecture IA de la plaque signalétique : { type, marque, modele, numeroSerie, fluide,
//          chargeKg, incertains[], lisible } — rien n'est enregistré, le technicien valide.
//          Plafond mensuel par entreprise : variable EQUIP_PLAQUES_PLAFOND_MOIS (défaut 500).
//
// Chaque équipement renvoyé porte sa « fiche installation » calculée :
//   derniereIntervention, nbBons, dernierBon { numero, date, masqueNom, salarieNom },
//   reglementaire { fluide, famille, teqCO2, seuil, frequenceMois, dernierControle,
//                   prochainControle, etat, message, aCompleter[] }  (CERFA 15497)
// ─────────────────────────────────────────────────────────────

import express from "express";
import { verifyToken } from "../middleware/authMiddleware.js";
import Donnees from "../models/donnees.js";
import { refusBons } from "../services/accesBons.js";
import Equipement, { cleClient } from "../models/equipement.js";
import BonIntervention from "../models/bonIntervention.js";
import { resoudreContexteMobile } from "./bonIntervention.js";
import { situation } from "../cerfa/cerfa15497.js";
import { lirePlaqueEquipement } from "../services/lectureEtiquette.js";
import { copieEquipement, rattacherEquipementSaisi, photosPlaqueValides } from "../services/equipementBon.js";
import MasqueIntervention from "../models/masqueIntervention.js";
import { ScanCompteur } from "../models/scanPieces.js";

const router = express.Router();
const U = s => String(s == null ? "" : s).trim().toUpperCase();

/* Champs modifiables, nettoyés. */
function assainir(b) {
  const t = (v, n) => String(v == null ? "" : v).trim().slice(0, n);
  const charge = b.chargeKg === "" || b.chargeKg == null ? null : Number(String(b.chargeKg).replace(",", "."));
  return {
    type: t(b.type, 120),
    marque: t(b.marque, 120),
    modele: t(b.modele, 200),
    numeroSerie: t(b.numeroSerie, 120),
    emplacement: t(b.emplacement, 200),
    miseEnService: /^\d{4}-\d{2}-\d{2}$/.test(b.miseEnService || "") ? b.miseEnService : "",
    fluide: t(b.fluide, 40),
    chargeKg: Number.isFinite(charge) ? Math.round(charge * 1000) / 1000 : null,
    notes: t(b.notes, 2000),
    // Fiche installation
    code: t(b.code, 60),
    categorie: t(b.categorie, 120),
    identificationCommerciale: t(b.identificationCommerciale, 200),
    dateAchat: /^\d{4}-\d{2}-\d{2}$/.test(b.dateAchat || "") ? b.dateAchat : "",
    technicienId: t(b.technicienId, 60),
    technicienNom: t(b.technicienNom, 120),
    acces: t(b.acces, 1000),
    detectionPermanente: ["oui", "non"].includes(String(b.detectionPermanente || "").toLowerCase()) ? String(b.detectionPermanente).toLowerCase() : "",
    detenteurNom: t(b.detenteurNom, 200),
    detenteurQualite: t(b.detenteurQualite, 120),
    detenteurSiret: t(b.detenteurSiret, 20).replace(/\s+/g, "")
  };
}
const vide = e => !e.type && !e.marque && !e.modele && !e.numeroSerie;

/* Fiche installation : ajoute à chaque équipement sa dernière intervention
   (date, n° de bon, type de bon, technicien), son nombre de bons, la date du
   dernier contrôle d'étanchéité (CERFA 15497 joint à un bon) et la situation
   réglementaire qui en découle (seuil, fréquence, prochaine échéance). */
async function avecInterventions(clientId, equipements) {
  if (!equipements.length) return [];
  const ids = equipements.map(e => e._id);
  const [stats, controles, photos] = await Promise.all([
    BonIntervention.aggregate([
      { $match: { clientId, equipementId: { $in: ids } } },
      { $sort: { dateIntervention: -1, creeLe: -1 } },
      { $group: { _id: "$equipementId", nbBons: { $sum: 1 },
        derniere: { $first: "$dateIntervention" }, numero: { $first: "$numero" },
        masqueNom: { $first: "$masqueNom" }, salarieNom: { $first: "$salarieNom" } } }
    ]),
    BonIntervention.aggregate([
      { $match: { clientId, equipementId: { $in: ids }, "cerfas.code": "15497" } },
      { $unwind: "$cerfas" },
      { $match: { "cerfas.code": "15497", $or: [
        { "cerfas.valeurs.Case_CtrlPerio": true }, { "cerfas.valeurs.Case_CtrlNonPerio": true }, { "cerfas.valeurs.Case_MiseService": true }] } },
      { $group: { _id: "$equipementId", dernier: { $max: "$dateIntervention" } } }
    ]),
    Equipement.aggregate([
      { $match: { _id: { $in: ids }, "photosPlaque.0": { $exists: true } } },
      { $project: { n: { $size: "$photosPlaque" } } }
    ])
  ]);
  const nbPhotos = new Map(photos.map(p => [String(p._id), p.n]));
  const parId = new Map(stats.map(s => [String(s._id), s]));
  const ctrl = new Map(controles.map(c => [String(c._id), c.dernier || ""]));
  return equipements.map(e => {
    const s = parId.get(String(e._id));
    const { photosPlaque, ...sansPhotos } = e;   // photos servies à part (GET /:id/photos)
    return {
      ...sansPhotos,
      nbPhotosPlaque: nbPhotos.get(String(e._id)) || 0,
      derniereIntervention: s?.derniere || "",
      nbBons: s?.nbBons || 0,
      dernierBon: s ? { numero: s.numero || "", date: s.derniere || "", masqueNom: s.masqueNom || "", salarieNom: s.salarieNom || "" } : null,
      reglementaire: situation(e, ctrl.get(String(e._id)) || "")
    };
  });
}

async function contextePC(req, res) {
  const clientId = U(req.user?.clientId);
  const doc = await Donnees.findOne({ clientId }, "entreprise");
  const refus = await refusBons(clientId, doc?.entreprise);   // licence Plus + activation page Entreprise
  if (refus) {
    // 409 et non 403 : sync.js déconnecte sur tout 401/403 d'une route /api/.
    res.status(409).json({ ok: false, inactif: true, message: refus });
    return null;
  }
  return clientId;
}

async function chargerEquipement(req, res, clientId) {
  let e = null;
  try { e = await Equipement.findById(req.params.id); } catch (_) { e = null; }
  if (!e || U(e.clientId) !== clientId) { res.status(404).json({ ok: false, message: "Équipement introuvable" }); return null; }
  return e;
}

/* Reprise des bons enregistrés avant que l'équipement saisi dans le bon ne rejoigne
   le parc : traitée une seule fois par bon (equipementRepris), à l'ouverture du parc. */
async function reprendreEquipementsDesBons(clientId) {
  const bons = await BonIntervention.find({ clientId, equipementId: null, equipementRepris: { $ne: true } },
    "chantier masqueId masqueChamps reponses salarieNom").limit(300).lean();
  const masques = new Map();
  for (const b of bons) {
    let champs = Array.isArray(b.masqueChamps) && b.masqueChamps.length ? b.masqueChamps : null;
    if (!champs) {
      const k = String(b.masqueId);
      if (!masques.has(k)) masques.set(k, (await MasqueIntervention.findById(b.masqueId, "champs").lean())?.champs || []);
      champs = masques.get(k);
    }
    const maj = { equipementRepris: true };
    try {
      const r = await rattacherEquipementSaisi({ clientId, chantier: b.chantier, champs, reponses: b.reponses || {}, creePar: b.salarieNom || "bon d'intervention" });
      if (r) { maj.equipementId = r.equipement._id; maj.equipement = copieEquipement(r.equipement); }
    } catch (e) { console.error("Reprise équipement du bon", String(b._id), e.message); continue; }
    await BonIntervention.updateOne({ _id: b._id, equipementId: null }, { $set: maj });
  }
}

// ── Bureau : liste ──
router.get("/", verifyToken, async (req, res) => {
  try {
    const clientId = await contextePC(req, res); if (!clientId) return;
    try { await reprendreEquipementsDesBons(clientId); } catch (e) { console.error("Reprise équipements des bons", e.message); }
    const liste = await Equipement.find({ clientId }, "-photosPlaque").sort({ clientCle: 1, creeLe: 1 }).lean();
    res.json({ ok: true, equipements: await avecInterventions(clientId, liste) });
  } catch (err) { res.status(500).json({ ok: false, message: err.message }); }
});

// ── Bureau : créer ──
router.post("/", verifyToken, async (req, res) => {
  try {
    const clientId = await contextePC(req, res); if (!clientId) return;
    const clientNom = String(req.body.clientNom || "").trim();
    const clientCle = cleClient(clientNom);
    if (!clientCle) return res.status(400).json({ ok: false, message: "Client manquant" });
    const champs = assainir(req.body);
    if (vide(champs)) return res.status(400).json({ ok: false, message: "Renseignez au moins le type, la marque, le modèle ou le n° de série" });
    const e = await Equipement.create({ clientId, clientCle, clientNom, ...champs, creePar: "bureau" });
    const [complet] = await avecInterventions(clientId, [e.toObject()]);
    res.json({ ok: true, equipement: complet });
  } catch (err) { res.status(500).json({ ok: false, message: err.message }); }
});

// ── Bureau : import en lot (installations Organilog…) ──
// Un équipement déjà présent chez le même client (même n° d'installation d'origine,
// sinon même n° de série, sinon même marque + modèle) n'est pas recréé : seules
// ses rubriques VIDES sont complétées (fiche installation), rien n'est écrasé.
router.post("/import", verifyToken, async (req, res) => {
  try {
    const clientId = await contextePC(req, res); if (!clientId) return;
    const liste = Array.isArray(req.body.equipements) ? req.body.equipements : [];
    if (liste.length > 5000) return res.status(400).json({ ok: false, message: "5 000 équipements maximum par import" });
    const existants = await Equipement.find({ clientId }).lean();
    const n = s => String(s || "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toUpperCase().replace(/[^A-Z0-9]+/g, "");
    // Doublon : même identifiant d'origine (n° d'installation Organilog), sinon même n° de série,
    // sinon même marque + modèle chez le même client
    const signature = e => e.refExterne ? "R|" + e.refExterne
      : e.numeroSerie ? e.clientCle + "|S|" + n(e.numeroSerie) : e.clientCle + "|M|" + n(e.marque) + "|" + n(e.modele);
    const vus = new Map(existants.map(e => [signature(e), e]));
    const rapport = { crees: 0, ignores: 0, completes: 0, invalides: 0 };
    const aCreer = [], aCompleter = [];
    for (const b of liste) {
      const clientNom = String(b?.clientNom || "").trim();
      const clientCle = cleClient(clientNom);
      const champs = assainir(b || {});
      if (!clientCle || vide(champs)) { rapport.invalides++; continue; }
      const refExterne = String(b?.refExterne || "").trim().slice(0, 80);
      const e = { clientId, clientCle, clientNom, ...champs, refExterne, creePar: "import Organilog" };
      const sig = signature(e);
      const ex = vus.get(sig);
      if (ex) {
        if (!ex._id) { rapport.ignores++; continue; }            // doublon dans le fichier lui-même
        const maj = {};
        for (const [k, v] of Object.entries(champs)) {
          const actuel = ex[k];
          if ((actuel == null || actuel === "") && v != null && v !== "") maj[k] = v;
        }
        if (Object.keys(maj).length) { aCompleter.push({ updateOne: { filter: { _id: ex._id, clientId }, update: { $set: { ...maj, modifieLe: new Date() } } } }); Object.assign(ex, maj); rapport.completes++; }
        else rapport.ignores++;
        continue;
      }
      vus.set(sig, e); aCreer.push(e);
    }
    if (aCreer.length) await Equipement.insertMany(aCreer);
    if (aCompleter.length) await Equipement.bulkWrite(aCompleter);
    rapport.crees = aCreer.length;
    res.json({ ok: true, rapport });
  } catch (err) { res.status(500).json({ ok: false, message: err.message }); }
});

// ── Bureau : photos de la plaque signalétique ──
router.get("/:id/photos", verifyToken, async (req, res) => {
  try {
    const clientId = await contextePC(req, res); if (!clientId) return;
    const e = await chargerEquipement(req, res, clientId); if (!e) return;
    res.json({ ok: true, photos: e.photosPlaque || [], le: e.photosPlaqueLe || null });
  } catch (err) { res.status(500).json({ ok: false, message: err.message }); }
});

// ── Bureau : modifier ──
router.put("/:id", verifyToken, async (req, res) => {
  try {
    const clientId = await contextePC(req, res); if (!clientId) return;
    const e = await chargerEquipement(req, res, clientId); if (!e) return;
    const champs = assainir(req.body);
    if (vide(champs)) return res.status(400).json({ ok: false, message: "Renseignez au moins le type, la marque, le modèle ou le n° de série" });
    Object.assign(e, champs, { modifieLe: new Date() });
    await e.save();
    const [complet] = await avecInterventions(clientId, [e.toObject()]);
    res.json({ ok: true, equipement: complet });
  } catch (err) { res.status(500).json({ ok: false, message: err.message }); }
});

// ── Bureau : supprimer ──
router.delete("/:id", verifyToken, async (req, res) => {
  try {
    const clientId = await contextePC(req, res); if (!clientId) return;
    const e = await chargerEquipement(req, res, clientId); if (!e) return;
    await e.deleteOne();
    res.json({ ok: true });
  } catch (err) { res.status(500).json({ ok: false, message: err.message }); }
});

// ── Mobile : équipements du client d'un chantier ──
router.post("/mobile/liste", async (req, res) => {
  try {
    const ctx = await resoudreContexteMobile(req);
    if (ctx.err) return res.status(ctx.err[0]).json({ ok: false, message: ctx.err[1] });
    const clientCle = cleClient(req.body.chantier);
    if (!clientCle) return res.json({ ok: true, equipements: [] });
    const liste = await Equipement.find({ clientId: ctx.clientId, clientCle }, "-photosPlaque").sort({ creeLe: 1 }).lean();
    res.json({ ok: true, equipements: await avecInterventions(ctx.clientId, liste) });
  } catch (err) { res.status(500).json({ ok: false, message: err.message }); }
});

// ── Mobile : nouvel équipement découvert sur place ──
router.post("/mobile/creer", async (req, res) => {
  try {
    const ctx = await resoudreContexteMobile(req);
    if (ctx.err) return res.status(ctx.err[0]).json({ ok: false, message: ctx.err[1] });
    const chantier = String(req.body.chantier || "").trim();
    const clientCle = cleClient(chantier);
    if (!clientCle) return res.status(400).json({ ok: false, message: "Chantier manquant" });
    const champs = assainir(req.body);
    if (vide(champs)) return res.status(400).json({ ok: false, message: "Renseignez au moins le type, la marque, le modèle ou le n° de série" });
    const nomSansRef = chantier.replace(/\s+\d{2}-\d{2}-\d+\s*$/, "").trim();
    const photosPlaque = photosPlaqueValides(req.body.photosPlaque);
    const e = await Equipement.create({ clientId: ctx.clientId, clientCle, clientNom: nomSansRef, ...champs,
      ...(photosPlaque ? { photosPlaque, photosPlaqueLe: new Date() } : {}), creePar: ctx.salarieNom || "mobile" });
    const [complet] = await avecInterventions(ctx.clientId, [e.toObject()]);
    res.json({ ok: true, equipement: complet });
  } catch (err) { res.status(500).json({ ok: false, message: err.message }); }
});

// ── Mobile : corriger / compléter un équipement constaté sur place ──
// Type / marque / modèle / n° de série, et — seulement s'ils sont envoyés — toutes
// les autres rubriques de la fiche installation (choix « 📋 Fiche installation » du
// type de bon), sauf le technicien attitré qui reste géré au bureau.
router.post("/mobile/modifier", async (req, res) => {
  try {
    const ctx = await resoudreContexteMobile(req);
    if (ctx.err) return res.status(ctx.err[0]).json({ ok: false, message: ctx.err[1] });
    let e = null;
    try { e = await Equipement.findById(req.body.id); } catch (_) { e = null; }
    if (!e || U(e.clientId) !== ctx.clientId || e.clientCle !== cleClient(req.body.chantier))
      return res.status(404).json({ ok: false, message: "Équipement introuvable pour ce client" });
    const c = assainir(req.body);
    const maj = { type: c.type, marque: c.marque, modele: c.modele, numeroSerie: c.numeroSerie };
    // Champs facultatifs : modifiés seulement s'ils font partie de l'envoi (une ancienne
    // version de l'appli qui ne les envoie pas ne les efface donc jamais)
    // (fiche installation complète depuis le mobile ; seul le technicien attitré reste géré au bureau)
    for (const k of Object.keys(c))
      if (!(k in maj) && !["technicienId", "technicienNom"].includes(k) && Object.prototype.hasOwnProperty.call(req.body, k)) maj[k] = c[k];
    if (vide(maj)) return res.status(400).json({ ok: false, message: "Renseignez au moins le type, la marque, le modèle ou le n° de série" });
    const photosPlaque = photosPlaqueValides(req.body.photosPlaque);   // nouvelles photos : remplacent les précédentes
    if (photosPlaque) { maj.photosPlaque = photosPlaque; maj.photosPlaqueLe = new Date(); }
    Object.assign(e, maj, { modifieLe: new Date() });
    await e.save();
    const [complet] = await avecInterventions(ctx.clientId, [e.toObject()]);
    res.json({ ok: true, equipement: complet });
  } catch (err) { res.status(500).json({ ok: false, message: err.message }); }
});

// ── Mobile : lecture IA de la plaque signalétique (1 ou 2 photos) ──
const PLAFOND_PLAQUES = Math.max(1, parseInt(process.env.EQUIP_PLAQUES_PLAFOND_MOIS, 10) || 500);
router.post("/mobile/lire-plaque", async (req, res) => {
  try {
    const ctx = await resoudreContexteMobile(req);
    if (ctx.err) return res.status(ctx.err[0]).json({ ok: false, message: ctx.err[1] });
    const images = (Array.isArray(req.body.images) ? req.body.images : [req.body.image]).filter(Boolean).slice(0, 2);
    if (!images.length) return res.status(400).json({ ok: false, message: "Photo manquante" });

    // Compteur du mois (consommation réelle + plafond de sécurité)
    const d = new Date();
    const mois = d.getFullYear() + "-" + String(d.getMonth() + 1).padStart(2, "0");
    const c = await ScanCompteur.findOne({ clientId: ctx.clientId, mois }, "equipements").lean();
    if ((c?.equipements || 0) >= PLAFOND_PLAQUES)
      return res.status(429).json({ ok: false, message: "Nombre de lectures du mois atteint. Saisissez l'équipement à la main." });
    await ScanCompteur.updateOne({ clientId: ctx.clientId, mois }, { $inc: { equipements: 1 }, $set: { majLe: new Date() } }, { upsert: true });

    let lu;
    try { lu = await lirePlaqueEquipement(images); }
    catch (e) {
      const codes = { PHOTO_MANQUANTE: 400, FORMAT: 400, TROP_LOURDE: 413, REPONSE: 502, API: 502, RESEAU: 504, CONFIG: 503 };
      const msg = e.code === "CONFIG" ? "Lecture indisponible : service non configuré. Prévenez votre administrateur."
        : ["FORMAT", "TROP_LOURDE", "PHOTO_MANQUANTE"].includes(e.code) ? e.message
        : "La lecture n'a pas abouti. Reprenez la photo (plaque entière, sans reflet) ou saisissez à la main.";
      if (!["FORMAT", "TROP_LOURDE", "PHOTO_MANQUANTE"].includes(e.code)) console.error("[Plaque équipement]", e.code || "", e.message);
      return res.status(codes[e.code] || 500).json({ ok: false, message: msg });
    }
    res.json({ ok: true, lecture: lu });
  } catch (err) { res.status(500).json({ ok: false, message: err.message }); }
});

export default router;
