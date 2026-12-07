import mongoose from "mongoose";

/* ═══════════════════════════════════════════════════════════════
   SCAN'PIÈCES — option payante (licence.options.scanPieces)
   ═══════════════════════════════════════════════════════════════ */

/* Table de correspondance des pièces déjà lues ou saisies, par entreprise.
   Se remplit au fil des validations sur le mobile : la deuxième fois, une simple
   recherche (référence, désignation ou code EAN) suffit, sans nouvelle photo. */
const pieceRefSchema = new mongoose.Schema({
  clientId:     { type: String, required: true },
  cle:          { type: String, required: true },      // référence normalisée (majuscules, sans espace ni tiret) ou « EAN:<code> »
  reference:    { type: String, default: "" },
  marque:       { type: String, default: "" },
  designation:  { type: String, default: "" },
  ean:          { type: String, default: "" },
  utilisations: { type: Number, default: 1 },          // nombre de validations (tri des suggestions)
  creeLe:       { type: Date, default: Date.now },
  majLe:        { type: Date, default: Date.now }
});
pieceRefSchema.index({ clientId: 1, cle: 1 }, { unique: true });
pieceRefSchema.index({ clientId: 1, ean: 1 });

/* Compteur mensuel des lectures par IA, par entreprise : suivi de la consommation
   réelle de l'option et plafond de sécurité (variable SCAN_PIECES_PLAFOND_MOIS). */
const scanCompteurSchema = new mongoose.Schema({
  clientId:   { type: String, required: true },
  mois:       { type: String, required: true },        // "YYYY-MM"
  etiquettes: { type: Number, default: 0 },
  plaques:    { type: Number, default: 0 },
  equipements:{ type: Number, default: 0 },           // plaques signalétiques d'équipements (bons d'intervention)
  refus:      { type: Number, default: 0 },            // lectures refusées par le plafond
  majLe:      { type: Date, default: Date.now }
});
scanCompteurSchema.index({ clientId: 1, mois: 1 }, { unique: true });

/* Petits travaux saisis à la main sur le mobile (« Autre travail ») : mémorisés par
   entreprise et ajoutés à la liste proposée aux chantiers suivants. Tous les motifs
   envoyés sont comptés (utilisations) ; seuls ceux absents de la liste de base sont ajoutés. */
const motifPersoSchema = new mongoose.Schema({
  clientId:     { type: String, required: true },
  cle:          { type: String, required: true },      // libellé normalisé (minuscules, sans accent)
  libelle:      { type: String, required: true },
  tarif:        { type: String, default: "T1" },       // dernier taux appliqué avec ce travail
  utilisations: { type: Number, default: 1 },
  creeLe:       { type: Date, default: Date.now },
  majLe:        { type: Date, default: Date.now }
});
motifPersoSchema.index({ clientId: 1, cle: 1 }, { unique: true });

export const cleMotif = l => String(l || "").normalize("NFD").replace(/[\u0300-\u036f]/g, "")
  .toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();

export const MotifPerso = mongoose.models.MotifPerso || mongoose.model("MotifPerso", motifPersoSchema);

/* Enregistre les travaux d'un chantier (appelé à l'envoi depuis le mobile). Ne bloque jamais l'envoi. */
export async function memoriserMotifs(clientId, libelles, tarif) {
  const t = /^T[1-4]$/.test(tarif) ? tarif : "";
  for (const l of (Array.isArray(libelles) ? libelles : []).slice(0, 10)) {
    const libelle = String(l || "").replace(/\s+/g, " ").trim().slice(0, 80);
    const cle = cleMotif(libelle);
    if (!cle) continue;
    const $set = { libelle, majLe: new Date() };
    if (t) $set.tarif = t;
    await MotifPerso.updateOne({ clientId, cle }, { $set, $inc: { utilisations: 1 }, $setOnInsert: { creeLe: new Date() } }, { upsert: true });
  }
}

export const PieceRef = mongoose.models.PieceRef || mongoose.model("PieceRef", pieceRefSchema);
export const ScanCompteur = mongoose.models.ScanCompteur || mongoose.model("ScanCompteur", scanCompteurSchema);
