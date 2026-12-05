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
  refus:      { type: Number, default: 0 },            // lectures refusées par le plafond
  majLe:      { type: Date, default: Date.now }
});
scanCompteurSchema.index({ clientId: 1, mois: 1 }, { unique: true });

export const PieceRef = mongoose.models.PieceRef || mongoose.model("PieceRef", pieceRefSchema);
export const ScanCompteur = mongoose.models.ScanCompteur || mongoose.model("ScanCompteur", scanCompteurSchema);
