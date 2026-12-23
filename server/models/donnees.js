import mongoose from "mongoose";

// Stocke toutes les données d'un client (salariés, heures, planning, prévisionnel)
const donneesSchema = new mongoose.Schema({
  clientId:     { type: String, required: true, unique: true }, // = codeClient
  entreprise:   { type: Object, default: {} },
  salaries:     { type: Array,  default: [] },
  heures:       { type: Object, default: {} },
  chantiers:    { type: Array,  default: [] },
  previsionnel: { type: Object, default: {} },
  notesChantiers: { type: Object, default: {} }, // note générale par chantier : { "NOM CHANTIER": "texte cumulé" }
  coordonneesChantiers: { type: Object, default: {} }, // { "NOM CHANTIER": { adresse, ville, mobile, fixe } }
  updatedAt:    { type: Date,   default: Date.now }
});

// Contrôle « code accès mobile déjà utilisé » et connexions mobiles : sans relire toutes les entreprises
donneesSchema.index({ "entreprise.codeEmploye": 1 });

export default mongoose.model("Donnees", donneesSchema);
