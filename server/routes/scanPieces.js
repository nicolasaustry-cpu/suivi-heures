import express from "express";
import Licence from "../models/licence.js";
import { PieceRef, ScanCompteur, MotifPerso, cleMotif } from "../models/scanPieces.js";
import Saisie from "../models/saisies.js";
import { resoudreEntrepriseParCode, optionsLicence } from "./saisies.js";
import { lireEtiquette, lirePlaque } from "../services/lectureEtiquette.js";

/* ═══════════════════════════════════════════════════════════════
   SCAN'PIÈCES — routes mobiles (montées sur /api/scan-pieces)
   ═══════════════════════════════════════════════════════════════
   Option payante décidée par l'administrateur (licence.options.scanPieces).
   Sans l'option, TOUTES ces routes répondent 403 : le mobile n'affiche
   pas le bouton, et un appel direct est refusé quand même.
   Auth : code employé + salarieId, comme les autres routes mobiles.
   ═══════════════════════════════════════════════════════════════ */

const router = express.Router();

/* Plafond de sécurité des lectures par IA, par entreprise et par mois. */
const PLAFOND_MOIS = Math.max(1, parseInt(process.env.SCAN_PIECES_PLAFOND_MOIS, 10) || 2000);

/* Petits travaux souvent faits sans OR, avec leur taux de main-d'œuvre par défaut.
   Liste propre à l'entreprise si elle existe (entreprise.motifsDepannage), sinon celle-ci. */
export const MOTIFS_DEFAUT = [
  { groupe: "Pneus et roues",   libelle: "Crevaison / réparation pneu",            tarif: "T1" },
  { groupe: "Pneus et roues",   libelle: "Changement de pneu(s)",                  tarif: "T1" },
  { groupe: "Pneus et roues",   libelle: "Permutation / équilibrage",              tarif: "T1" },
  { groupe: "Électricité",      libelle: "Batterie (test ou remplacement)",        tarif: "T3" },
  { groupe: "Électricité",      libelle: "Ampoule / éclairage",                    tarif: "T1" },
  { groupe: "Électricité",      libelle: "Fusible",                                tarif: "T3" },
  { groupe: "Entretien rapide", libelle: "Mise à niveau (huile, lave-glace, refroidissement)", tarif: "T1" },
  { groupe: "Entretien rapide", libelle: "Balais d'essuie-glace",                  tarif: "T1" },
  { groupe: "Entretien rapide", libelle: "Contrôle avant départ / pression",       tarif: "T1" },
  { groupe: "Dépannage",        libelle: "Démarrage / aide au démarrage",          tarif: "T2" },
  { groupe: "Dépannage",        libelle: "Remorquage / rapatriement",              tarif: "T2" },
  { groupe: "Dépannage",        libelle: "Diagnostic rapide (voyant allumé)",      tarif: "T3" }
];
const _RE_TARIF = /^T[1-4]$/;

function motifsEntreprise(doc) {
  const m = doc && doc.entreprise && doc.entreprise.motifsDepannage;
  if (!Array.isArray(m) || !m.length) return MOTIFS_DEFAUT;
  return m
    .filter(x => x && String(x.libelle || "").trim())
    .slice(0, 40)
    .map(x => ({
      groupe:  String(x.groupe || "").trim().slice(0, 40),
      libelle: String(x.libelle).trim().slice(0, 80),
      tarif:   _RE_TARIF.test(x.tarif) ? x.tarif : "T1"
    }));
}

/* Liste proposée sur le mobile : liste de base, puis les travaux ajoutés par l'atelier
   (« Autre travail »), les plus utilisés en premier (20 au plus). */
const MAX_MOTIFS_PERSO = 20;
async function motifsProposes(doc) {
  const base = motifsEntreprise(doc);
  const connus = new Set(base.map(m => cleMotif(m.libelle)));
  const perso = await MotifPerso.find({ clientId: doc.clientId }, "cle libelle tarif utilisations")
    .sort({ utilisations: -1, majLe: -1 }).limit(200).lean();
  const ajouts = perso.filter(m => m.cle && !connus.has(m.cle)).slice(0, MAX_MOTIFS_PERSO)
    .map(m => ({ groupe: "Ajoutés par l'atelier", libelle: m.libelle, tarif: _RE_TARIF.test(m.tarif) ? m.tarif : "T1", perso: true }));
  return base.concat(ajouts);
}

/* Clé d'une pièce : référence normalisée, sinon code EAN, sinon désignation (petites fournitures). */
function clePiece(p) {
  const ref = String((p && p.reference) || "").toUpperCase().replace(/[^A-Z0-9]/g, "");
  const eanB = String((p && p.ean) || "").replace(/\D/g, "");
  const ean = (eanB.length === 8 || eanB.length === 13) ? eanB : "";
  const des = String((p && p.designation) || "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toUpperCase().replace(/[^A-Z0-9]+/g, " ").trim();
  return ref || (ean ? "EAN:" + ean : "") || (des ? "DES:" + des : "");
}

/* Reprise des pièces déjà saisies sur les chantiers (12 derniers mois) qui ne figurent pas
   encore dans la table des pièces : saisies faites avant l'enregistrement des pièces sans
   référence. Elles sont ajoutées une fois pour toutes (rien n'est modifié sur l'existant). */
async function reprendrePiecesSaisies(clientId, connues) {
  const d = new Date(); d.setFullYear(d.getFullYear() - 1);
  const depuis = d.toISOString().slice(0, 10);
  const saisies = await Saisie.find({ clientId, date: { $gte: depuis }, "chantiers.pieces.0": { $exists: true } }, "chantiers.pieces")
    .sort({ date: -1 }).limit(2000).lean();
  const ajouts = new Map();
  saisies.forEach(sa => (sa.chantiers || []).forEach(c => (c.pieces || []).forEach(p => {
    const designation = String((p && p.designation) || "").replace(/\s+/g, " ").trim().slice(0, 120);
    const cle = clePiece(p);
    if (!designation || !cle || connues.has(cle) || ajouts.has(cle)) return;
    ajouts.set(cle, { reference: String(p.reference || "").trim().slice(0, 60), marque: String(p.marque || "").trim().slice(0, 60), designation, ean: String(p.ean || "") });
  })));
  for (const [cle, p] of ajouts) {
    await PieceRef.updateOne({ clientId, cle },
      { $setOnInsert: { ...p, utilisations: 1, creeLe: new Date(), majLe: new Date() } }, { upsert: true });
  }
  return ajouts.size;
}

/* Auth + contrôle de l'option. Renvoie { doc, sal } ou { err: [code, message] }. */
async function authScan(req) {
  const Donnees = (await import("../models/donnees.js")).default;
  const r = await resoudreEntrepriseParCode(Donnees, req.body.codeEmploye);
  if (r.err) return { err: r.err };
  const sal = (r.doc.salaries || []).find(s => String(s.id) === String(req.body.salarieId));
  if (!sal) return { err: [401, "Salarié inconnu"] };
  const licence = await Licence.findOne({ codeClient: String(r.doc.clientId || "").trim().toUpperCase() });
  if (!optionsLicence(licence).scanPieces)
    return { err: [403, "L'option Scan'Pièces n'est pas active pour votre entreprise."] };
  return { doc: r.doc, sal };
}

const _mois = () => {
  const d = new Date();
  return d.getFullYear() + "-" + String(d.getMonth() + 1).padStart(2, "0");
};

/* Réserve une lecture dans le compteur du mois. false si le plafond est atteint. */
async function reserverLecture(clientId, champ) {
  const mois = _mois();
  const c = await ScanCompteur.findOne({ clientId, mois }).lean();
  const total = c ? (c.etiquettes || 0) + (c.plaques || 0) : 0;
  if (total >= PLAFOND_MOIS) {
    await ScanCompteur.updateOne({ clientId, mois }, { $inc: { refus: 1 }, $set: { majLe: new Date() } }, { upsert: true });
    return false;
  }
  await ScanCompteur.updateOne({ clientId, mois }, { $inc: { [champ]: 1 }, $set: { majLe: new Date() } }, { upsert: true });
  return true;
}

const cleRef = ref => String(ref || "").toUpperCase().replace(/[^A-Z0-9]/g, "");

/* Erreur de lecture → message compréhensible par le mécanicien. */
function repondreErreurLecture(res, e) {
  const codes = { PHOTO_MANQUANTE: 400, FORMAT: 400, TROP_LOURDE: 413, REPONSE: 502, API: 502, RESEAU: 504, CONFIG: 503 };
  const msg = e.code === "CONFIG" ? "Lecture indisponible : service non configuré. Prévenez votre administrateur."
    : e.code === "TROP_LOURDE" || e.code === "FORMAT" || e.code === "PHOTO_MANQUANTE" ? e.message
    : "La lecture n'a pas abouti. Reprenez la photo ou saisissez à la main.";
  if (!["FORMAT", "TROP_LOURDE", "PHOTO_MANQUANTE"].includes(e.code)) console.error("[Scan'Pièces]", e.code || "", e.message);
  return res.status(codes[e.code] || 500).json({ ok: false, message: msg });
}

/* ── État de l'option + motifs + pièces connues (chargé à l'ouverture du panneau) ──
   body : { codeEmploye, salarieId } */
router.post("/etat", async (req, res) => {
  try {
    const a = await authScan(req);
    if (a.err) return res.status(a.err[0]).json({ ok: false, actif: false, message: a.err[1] });
    let refs = await PieceRef.find({ clientId: a.doc.clientId }, "cle reference marque designation ean utilisations")
      .sort({ utilisations: -1, majLe: -1 }).limit(5000).lean();
    try {
      if (await reprendrePiecesSaisies(a.doc.clientId, new Set(refs.map(r => r.cle))))
        refs = await PieceRef.find({ clientId: a.doc.clientId }, "cle reference marque designation ean utilisations")
          .sort({ utilisations: -1, majLe: -1 }).limit(5000).lean();
    } catch (e) { console.error("[Scan'Pièces] reprise des pièces", e.message); }
    res.json({
      ok: true, actif: true,
      motifs: await motifsProposes(a.doc),
      references: refs.map(r => ({ reference: r.reference, marque: r.marque, designation: r.designation, ean: r.ean }))
    });
  } catch (err) {
    res.status(500).json({ ok: false, message: err.message });
  }
});

/* ── Lecture d'une étiquette de pièce ──
   body : { codeEmploye, salarieId, image (data URL JPEG) }
   → { ok, piece: { marque, reference, designation, ean, quantiteParBoite, incertains, lisible }, connue } */
router.post("/etiquette", async (req, res) => {
  try {
    const a = await authScan(req);
    if (a.err) return res.status(a.err[0]).json({ ok: false, message: a.err[1] });
    if (!(await reserverLecture(a.doc.clientId, "etiquettes")))
      return res.status(429).json({ ok: false, message: "Nombre de lectures du mois atteint. Saisissez la pièce à la main." });

    let piece;
    try { piece = await lireEtiquette(req.body.image); }
    catch (e) { return repondreErreurLecture(res, e); }

    // Pièce déjà connue de l'entreprise (même référence ou même EAN) : on reprend sa désignation.
    let connue = null;
    const cle = cleRef(piece.reference);
    if (cle || piece.ean) {
      connue = await PieceRef.findOne({
        clientId: a.doc.clientId,
        $or: [cle ? { cle } : null, piece.ean ? { ean: piece.ean } : null].filter(Boolean)
      }, "reference marque designation ean").lean();
    }
    res.json({ ok: true, piece, connue: connue ? { reference: connue.reference, marque: connue.marque, designation: connue.designation, ean: connue.ean } : null });
  } catch (err) {
    res.status(500).json({ ok: false, message: err.message });
  }
});

/* ── Lecture d'une plaque d'immatriculation (chantier sans OR) ──
   body : { codeEmploye, salarieId, image } → { ok, plaque, format, incertain, lisible } */
router.post("/plaque", async (req, res) => {
  try {
    const a = await authScan(req);
    if (a.err) return res.status(a.err[0]).json({ ok: false, message: a.err[1] });
    if (!(await reserverLecture(a.doc.clientId, "plaques")))
      return res.status(429).json({ ok: false, message: "Nombre de lectures du mois atteint. Saisissez la plaque à la main." });

    let p;
    try { p = await lirePlaque(req.body.image); }
    catch (e) { return repondreErreurLecture(res, e); }
    res.json({ ok: true, ...p });
  } catch (err) {
    res.status(500).json({ ok: false, message: err.message });
  }
});

/* ── Enregistrer une pièce validée dans la table de correspondance ──
   Appelé à chaque validation sur le mobile (photo, scan ou saisie manuelle).
   body : { codeEmploye, salarieId, piece: { reference, marque, designation, ean } } */
router.post("/reference", async (req, res) => {
  try {
    const a = await authScan(req);
    if (a.err) return res.status(a.err[0]).json({ ok: false, message: a.err[1] });
    const p = req.body.piece || {};
    const propre = v => String(v || "").replace(/\s+/g, " ").trim();
    const reference   = propre(p.reference).slice(0, 60);
    const marque      = propre(p.marque).slice(0, 60);
    const designation = propre(p.designation).slice(0, 120);
    const eanBrut     = String(p.ean || "").replace(/\D/g, "");
    const ean         = (eanBrut.length === 8 || eanBrut.length === 13) ? eanBrut : "";
    // Sans référence ni code-barres, la désignation seule identifie la pièce (petites fournitures :
    // « Ampoule H7 », « Liquide de frein »…) : elle sera proposée aux chantiers suivants.
    const cle = clePiece({ reference, ean, designation });
    if (!cle || !designation) return res.json({ ok: true, enregistree: false });   // rien d'identifiable : pas de fiche

    const $set = { reference, designation, majLe: new Date() };
    if (marque) $set.marque = marque;
    if (ean) $set.ean = ean;
    await PieceRef.updateOne(
      { clientId: a.doc.clientId, cle },
      { $set, $inc: { utilisations: 1 }, $setOnInsert: { creeLe: new Date() } },
      { upsert: true }
    );
    res.json({ ok: true, enregistree: true });
  } catch (err) {
    res.status(500).json({ ok: false, message: err.message });
  }
});

export default router;
