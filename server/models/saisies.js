import mongoose from "mongoose";

// Scan'Pièces : une pièce prise en stock (photo d'étiquette, scan de code-barres ou saisie)
const pieceSchema = new mongoose.Schema({
  designation: { type: String, default: "" },
  reference:   { type: String, default: "" },
  marque:      { type: String, default: "" },
  ean:         { type: String, default: "" },
  qte:         { type: Number, default: 1 },
  source:      { type: String, default: "manuel" },   // "photo" | "scan" | "manuel"
  photo:       { type: String, default: "" }          // miniature de l'étiquette (data URL), pour vérification
}, { _id: false });

const saisieChantierSchema = new mongoose.Schema({
  nom:          { type: String, required: true },
  heureArrivee: { type: String, default: "" },  // "HH:MM"
  heureDepart:  { type: String, default: "" },  // "HH:MM"
  dureeMin:     { type: Number, default: 0 },   // durée en minutes (pause déjà déduite)
  deplacement:  { type: Number, default: 0 },   // temps déplacement en minutes
  pause:        { type: Number, default: 0 },   // temps de pause en minutes (déduit de la durée)
  note:         { type: String, default: "" },   // note libre du chantier (saisie/dictée mobile)
  photos:       { type: [String], default: [] }, // photos compressées (data URL JPEG, 3 max)
  noteFaite:    { type: Boolean, default: false }, // note marquée « réalisée »
  repas:        { type: Boolean, default: false }, // « Indemnité repas » cochée sous la pause du chantier (option client repasPause)
  isPrevisionnel: { type: Boolean, default: false },
  // « Heures non vendues » cochée sur le mobile : motif d'exclusion, « * » = le nom du chantier, vide = vendu
  // (règle commune : public/assets/exclusions.js)
  motifExclu:   { type: String, default: "" },
  // ── Scan'Pièces (option payante) ──
  // Pièces prises en stock sur ce chantier (photo d'étiquette, scan de code-barres ou saisie).
  // Les pièces commandées chez le fournisseur restent dans l'OR du logiciel du garage.
  pieces:  { type: [pieceSchema], default: [] },
  motifs:  { type: [String], default: [] },  // petits travaux sans OR (crevaison, batterie…)
  tarifMO: { type: String, default: "" },    // taux de main-d'œuvre retenu : "T1" à "T4"
  // Rang du passage sur ce chantier CE JOUR-LÀ (1 = premier passage, 2 = deuxième…).
  // Permet de distinguer deux visites du même chantier séparées par un autre chantier
  // dans la même journée, qui sans ce champ étaient fusionnées en une seule entrée
  // (la seconde écrasait la première). Par défaut 1 : ne change rien pour l'immense
  // majorité des saisies, où un chantier n'apparaît qu'une fois par jour.
  occurrence:   { type: Number, default: 1 },
  // ── Horodatage de la saisie mobile (contrôle « tout saisi en fin de journée ? ») ──
  // saisiArriveeLe / saisiDepartLe : moment où le salarié a VALIDÉ l'heure d'arrivée /
  // de départ sur son téléphone (horloge du téléphone, conservé même hors réseau).
  // envoiLe / envoiMajLe : réception par le serveur, premier envoi puis dernier envoi.
  saisiArriveeLe: { type: Date, default: null },
  saisiDepartLe:  { type: Date, default: null },
  envoiLe:        { type: Date, default: null },
  envoiMajLe:     { type: Date, default: null }
}, { _id: false });

const saisieJournaliereSchema = new mongoose.Schema({
  clientId:   { type: String, required: true },
  salarieId:  { type: Number, required: true },
  salarieNom: { type: String, default: "" },
  date:       { type: String, required: true }, // "YYYY-MM-DD"
  chantiers:  [saisieChantierSchema],
  totalMin:   { type: Number, default: 0 },
  pauseJournee: { type: Number, default: 0 }, // pause déjeuner hors chantier, en minutes — JAMAIS comptée comme travail
  repasPause:   { type: Boolean, default: false }, // case « Indemnité repas » cochée en déclarant la pause (option client repasPause)
  statut:     { type: String, enum: ["envoyee", "validee"], default: "envoyee" },
  createdAt:  { type: Date, default: Date.now },
  updatedAt:  { type: Date, default: Date.now }
});

// Index unique : un salarié ne peut envoyer qu'une saisie par jour
saisieJournaliereSchema.index({ clientId: 1, salarieId: 1, date: 1 }, { unique: true });

// Lecture rapide sans photos (services/saisiesLegeres.js) : repère les saisies modifiées
// dans l'index seul, sans ouvrir les documents.
saisieJournaliereSchema.index({ clientId: 1, date: 1, updatedAt: 1, _id: 1 });

// Toute modification enregistrée change updatedAt, quelle que soit la route
saisieJournaliereSchema.pre("save", async function () {
  if (this.isModified()) this.updatedAt = new Date();
});

export default mongoose.model("Saisie", saisieJournaliereSchema);
