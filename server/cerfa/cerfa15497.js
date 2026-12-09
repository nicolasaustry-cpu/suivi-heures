// ─────────────────────────────────────────────────────────────
// cerfa/cerfa15497.js — CERFA 15497*04
// Fiche d'intervention fluides frigorigènes (art. R. 543-82 du code de l'environnement)
// ─────────────────────────────────────────────────────────────
// - SECTIONS : champs affichés dans la fenêtre de saisie (PC), chacun relié à
//   un champ du PDF officiel (nom AcroForm exact).
// - preremplir(ctx) : valeurs proposées à partir du bon, de l'équipement, du
//   client, de l'entreprise et des réglages CERFA mémorisés.
// - signatures : où apposer les signatures du bon sur le formulaire.
// ─────────────────────────────────────────────────────────────

import { qualiteSignataireClient, qualiteOperateur } from "./outils.js";

export const CODE = "15497";
export const TITRE = "CERFA 15497*04 — Fiche d'intervention fluides frigorigènes";
export const FICHIER = "cerfa_15497-04.pdf";

const T = (pdf, label, extra = {}) => ({ pdf, label, type: "texte", ...extra });
const Z = (pdf, label, extra = {}) => ({ pdf, label, type: "zone", ...extra });
const C = (pdf, label, extra = {}) => ({ pdf, label, type: "case", ...extra });

export const SECTIONS = [
  { titre: "Fiche", champs: [T("Fiche_no", "Fiche n°", { court: true })] },
  { titre: "[1] Opérateur", champs: [
    Z("Operateur", "Nom, adresse et SIRET de l'entreprise", { memo: "operateur" }),
    T("Attestation_no", "N° d'attestation de capacité", { memo: "attestation" })
  ] },
  { titre: "[2] Détenteur", champs: [Z("Detenteur", "Nom, adresse et SIRET du client")] },
  { titre: "[3] Équipement concerné", champs: [
    Z("Equipement_ID", "Identification"),
    T("Equipement_Fluide", "Dénomination du fluide (sans « R- »)", { court: true }),
    T("Equipement_Charge", "Charge totale (kg)", { court: true }),
    T("Equipement_teqCO2", "Tonnage équivalent CO2 (t.éq.CO2)", { court: true, aide: "Calculé d'après le fluide et la charge quand le fluide est connu." })
  ] },
  { titre: "[4] Nature de l'intervention", champs: [
    C("Case_Assemblage", "Assemblage de l'équipement"),
    C("Case_MiseService", "Mise en service de l'équipement"),
    C("Case_Modif", "Modification de l'équipement"),
    C("Case_Maintenance", "Maintenance de l'équipement"),
    C("Case_CtrlPerio", "Contrôle d'étanchéité périodique"),
    C("Case_CtrlNonPerio", "Contrôle d'étanchéité non périodique"),
    C("Case_Demantel", "Démantèlement"),
    C("Case_Autre", "Autre"),
    T("Autre", "Autre (préciser)")
  ] },
  { titre: "[5] [6] Contrôle d'étanchéité", champs: [
    T("Detecteur_ID", "Détecteur manuel de fuite : identification"),
    T("Controle_Jour", "Détecteur contrôlé le : jour", { court: true, aide: "Date du dernier contrôle (étalonnage) du détecteur, pas la date de l'intervention. Mémorisée avec le détecteur." }),
    T("Controle_Mois", "mois", { court: true }),
    T("Controle_Annee", "année", { court: true }),
    { pdf: "Bouton_Oui", label: "Système permanent de détection de fuites", type: "radio", options: [["1", "Oui"], ["2", "Non"]] }
  ] },
  { titre: "[7] Quantité de fluide dans l'équipement", aide: "Cochée automatiquement d'après le fluide et la charge, à vérifier.", champs: [
    C("Case_HCFC_2", "HCFC : 2 kg ≤ Q < 30 kg"), C("Case_HCFC_30", "HCFC : 30 kg ≤ Q < 300 kg"), C("Case_HCFC_300", "HCFC : Q ≥ 300 kg"),
    C("Case_HFC_5", "HFC/PFC : 5 t ≤ teqCO2 < 50 t"), C("Case_HFC_50", "HFC/PFC : 50 t ≤ teqCO2 < 500 t"), C("Case_HFC_500", "HFC/PFC : teqCO2 ≥ 500 t"),
    C("Case_HFO_1", "HFO : 1 kg ≤ Q < 10 kg"), C("Case_HFO_10", "HFO : 10 kg ≤ Q < 100 kg"), C("Case_HFO_100", "HFO : Q ≥ 100 kg")
  ] },
  { titre: "[8] [9] Fréquence minimale du contrôle périodique", champs: [
    C("Case_Sans_12m", "Sans détection permanente : 12 mois"), C("Case_Sans_6m", "Sans détection permanente : 6 mois"), C("Case_Sans_3m", "Sans détection permanente : 3 mois"),
    C("Case_Avec_24m", "Avec détection permanente : 24 mois"), C("Case_Avec_12m", "Avec détection permanente : 12 mois"), C("Case_Avec_6m", "Avec détection permanente : 6 mois")
  ] },
  { titre: "[10] Fuites constatées lors du contrôle", champs: [
    C("Case_Fuite_Oui", "Fuites constatées : OUI"), C("Case_Fuite_Non", "Fuites constatées : NON"),
    T("Fuite_Loca_1", "Fuite 1 : localisation"), C("Case_Rep_Fuite1_realisee", "Fuite 1 : réparation réalisée"), C("Case_Rep_Fuite1_AFaire", "Fuite 1 : réparation à faire"),
    T("Fuite_Loca_2", "Fuite 2 : localisation"), C("Case_Rep_Fuite2_realisee", "Fuite 2 : réparation réalisée"), C("Case_Rep_Fuite2_AFaire", "Fuite 2 : réparation à faire"),
    T("Fuite_Loca_3", "Fuite 3 : localisation"), C("Case_Rep_Fuite3_realisee", "Fuite 3 : réparation réalisée"), C("Case_Rep_Fuite3_AFaire", "Fuite 3 : réparation à faire")
  ] },
  { titre: "[11] Manipulation du fluide frigorigène (kg)", aide: "Les totaux A+B+C et D+E se calculent seuls.", champs: [
    T("11_QA", "A - Dont fluide vierge", { court: true }),
    T("11_QB", "B - Dont fluide recyclé", { court: true }),
    T("11_QC", "C - Dont fluide régénéré", { court: true }),
    T("11_Quantite", "Quantité chargée totale (A+B+C)", { court: true, calcule: true }),
    T("11_Denom", "Dénomination du fluide chargé si changement", { court: true }),
    T("11_QD", "D - Dont fluide destiné au traitement", { court: true }),
    T("11_QE", "E - Dont fluide conservé pour réutilisation", { court: true }),
    T("11_QDE", "Quantité récupérée totale (D+E)", { court: true, calcule: true }),
    T("11_BSFF", "N° du BSFF (Trackdéchets), si connu"),
    T("11_Contenant_ID", "Identification du ou des contenants")
  ] },
  { titre: "[12] Dénomination ADR/RID (fluide récupéré)", champs: [
    C("Case_12_UN1078", "14 06 01* — UN 1078 — fluides non inflammables"),
    C("Case_12_Autre140601", "Autres fluides non inflammables"), T("Autre-FF-NON-inflammable", "Préciser (non inflammable)"),
    C("Case_12_UN3161", "16 05 04* — UN 3161 — fluides inflammables"),
    C("Case_12_Autre160504", "Autres fluides inflammables"), T("Autre-FF-inflammable", "Préciser (inflammable)")
  ] },
  { titre: "[13] Installation de destination du fluide récupéré", champs: [
    Z("13_Instal", "Nom, SIRET, adresse", { memo: "installation" })
  ] },
  { titre: "[14] Observations", champs: [Z("14_Observations", "Observations")] },
  { titre: "Signatures", aide: "Les signatures du bon (technicien et client) sont apposées automatiquement.", champs: [
    T("Sign_Operateur_Nom", "Opérateur : nom du signataire"),
    T("Sign_Operateur_Qualite", "Opérateur : qualité", { memo: "qualiteOperateur" }),
    T("Sign_Operateur_Date", "Opérateur : date", { court: true }),
    T("Sign_Detenteur_Nom", "Détenteur : nom du signataire"),
    T("Sign_Detenteur_Qualite", "Détenteur : qualité"),
    T("Sign_Detenteur_Date", "Détenteur : date", { court: true })
  ] }
];

/* ── Saisie sur MOBILE ──
   Uniquement ce que le technicien constate sur place ; tout le reste (opérateur,
   détenteur, équipement, seuils, signatures…) est pré-rempli automatiquement.
   Types : case, texte, nombre (kg), radio, choix (cases exclusives : [[champPdf, libellé]…]). */
export const MOBILE = [
  { titre: "Nature de l'intervention", champs: [
    C("Case_Maintenance", "Maintenance"), C("Case_MiseService", "Mise en service"),
    C("Case_CtrlPerio", "Contrôle d'étanchéité périodique"), C("Case_CtrlNonPerio", "Contrôle d'étanchéité non périodique"),
    C("Case_Modif", "Modification de l'équipement"), C("Case_Assemblage", "Assemblage"),
    C("Case_Demantel", "Démantèlement"), C("Case_Autre", "Autre"), T("Autre", "Autre : préciser")
  ] },
  { titre: "Fluide de l'équipement", aide: "Repris de la fiche équipement s'il est connu.", champs: [
    T("Equipement_Fluide", "Fluide (ex : 32, 410A)", { equip: "fluide" }),
    { pdf: "Equipement_Charge", label: "Charge totale (kg)", type: "nombre", equip: "chargeKg" }
  ] },
  { titre: "Contrôle d'étanchéité", champs: [
    T("Detecteur_ID", "Détecteur de fuite utilisé (identification)", { memoMobile: true }),
    { pdf: "Bouton_Oui", label: "Système permanent de détection de fuites", type: "radio", options: [["1", "Oui"], ["2", "Non"]] },
    { label: "Fuites constatées", type: "choix", options: [["Case_Fuite_Oui", "Oui"], ["Case_Fuite_Non", "Non"]] },
    T("Fuite_Loca_1", "Fuite 1 : localisation", { siFuite: true }),
    { label: "Fuite 1 : réparation", type: "choix", siFuite: true, options: [["Case_Rep_Fuite1_realisee", "Réalisée"], ["Case_Rep_Fuite1_AFaire", "À faire"]] },
    T("Fuite_Loca_2", "Fuite 2 : localisation", { siFuite: true }),
    { label: "Fuite 2 : réparation", type: "choix", siFuite: true, options: [["Case_Rep_Fuite2_realisee", "Réalisée"], ["Case_Rep_Fuite2_AFaire", "À faire"]] },
    T("Fuite_Loca_3", "Fuite 3 : localisation", { siFuite: true }),
    { label: "Fuite 3 : réparation", type: "choix", siFuite: true, options: [["Case_Rep_Fuite3_realisee", "Réalisée"], ["Case_Rep_Fuite3_AFaire", "À faire"]] }
  ] },
  { titre: "Fluide chargé (kg)", champs: [
    { pdf: "11_QA", label: "A - Fluide vierge", type: "nombre" },
    { pdf: "11_QB", label: "B - Fluide recyclé", type: "nombre" },
    { pdf: "11_QC", label: "C - Fluide régénéré", type: "nombre" },
    T("11_Denom", "Fluide chargé si changement")
  ] },
  { titre: "Fluide récupéré (kg)", champs: [
    { pdf: "11_QD", label: "D - Destiné au traitement", type: "nombre" },
    { pdf: "11_QE", label: "E - Conservé pour réutilisation", type: "nombre" },
    T("11_Contenant_ID", "Identification du ou des contenants"),
    T("11_BSFF", "N° BSFF (Trackdéchets), si connu")
  ] }
];

/* Zones où apposer les images de signature du bon (coordonnées PDF, page 1). */
export const SIGNATURES = {
  operateur: { x: 232, y: 41, w: 104, h: 24 },
  detenteur: { x: 450, y: 40, w: 104, h: 24 }
};

// ── Fluides : PRG (potentiel de réchauffement global, AR4 — règlement F-Gas)
//    et famille, pour le tonnage équivalent CO2 et les cases [7] [8] [9] [12].
const FLUIDES = {
  "32":    { prg: 675,  famille: "HFC",  inflammable: true },
  "410A":  { prg: 2088, famille: "HFC",  inflammable: false },
  "407C":  { prg: 1774, famille: "HFC",  inflammable: false },
  "404A":  { prg: 3922, famille: "HFC",  inflammable: false },
  "134A":  { prg: 1430, famille: "HFC",  inflammable: false },
  "407A":  { prg: 2107, famille: "HFC",  inflammable: false },
  "407F":  { prg: 1825, famille: "HFC",  inflammable: false },
  "422D":  { prg: 2729, famille: "HFC",  inflammable: false },
  "448A":  { prg: 1387, famille: "HFC",  inflammable: false },
  "449A":  { prg: 1397, famille: "HFC",  inflammable: false },
  "452A":  { prg: 2140, famille: "HFC",  inflammable: false },
  "513A":  { prg: 631,  famille: "HFC",  inflammable: false },
  "454B":  { prg: 466,  famille: "HFC",  inflammable: true },
  "454C":  { prg: 148,  famille: "HFC",  inflammable: true },
  "1234YF":{ prg: 4,    famille: "HFO",  inflammable: true },
  "1234ZE":{ prg: 7,    famille: "HFO",  inflammable: true },
  "22":    { prg: 1810, famille: "HCFC", inflammable: false },
  // Fluides naturels (non fluorés) : hors champ des contrôles d'étanchéité réglementaires
  "290":   { prg: 3,    famille: "naturel", inflammable: true },    // propane
  "600A":  { prg: 3,    famille: "naturel", inflammable: true },    // isobutane
  "1270":  { prg: 2,    famille: "naturel", inflammable: true },    // propylène
  "744":   { prg: 1,    famille: "naturel", inflammable: false },   // CO2
  "717":   { prg: 0,    famille: "naturel", inflammable: false }    // ammoniac
};
export function infoFluide(nom) {
  const k = String(nom || "").toUpperCase().replace(/^R\s*-?\s*/, "").replace(/\s+/g, "");
  return FLUIDES[k] ? { code: k, ...FLUIDES[k] } : null;
}

/* Seuil réglementaire [7] et fréquence minimale du contrôle d'étanchéité [8] [9].
   null = sous le premier seuil (pas de contrôle périodique obligatoire). */
const SEUILS = {
  HFC:  { val: (c, t) => t, unite: "t éq. CO2", paliers: [[500, "Case_HFC_500", 3], [50, "Case_HFC_50", 6], [5, "Case_HFC_5", 12]] },
  HFO:  { val: c => c, unite: "kg", paliers: [[100, "Case_HFO_100", 3], [10, "Case_HFO_10", 6], [1, "Case_HFO_1", 12]] },
  HCFC: { val: c => c, unite: "kg", paliers: [[300, "Case_HCFC_300", 3], [30, "Case_HCFC_30", 6], [2, "Case_HCFC_2", 12]] }
};
const AVEC = { 12: "Case_Avec_24m", 6: "Case_Avec_12m", 3: "Case_Avec_6m" };

/* Règles envoyées à la fenêtre CERFA du PC pour recalculer en direct les § 3, 7, 8 et 9
   quand le fluide, la charge ou la détection permanente sont modifiés. */
export function regles() {
  return {
    fluides: FLUIDES,
    seuils: Object.fromEntries(Object.entries(SEUILS).map(([f, d]) => [f, { base: f === "HFC" ? "teq" : "kg", unite: d.unite, paliers: d.paliers }])),
    avec: AVEC
  };
}
function seuil(fl, charge, teq) {
  const d = SEUILS[fl?.famille]; if (!d || charge == null) return null;
  const x = d.val(charge, teq); if (x == null) return null;
  const p = d.paliers.find(([min]) => x >= min); if (!p) return null;
  return { case: p[1], mini: p[0], unite: d.unite, moisSans: p[2], moisAvec: p[2] * 2, caseSans: "Case_Sans_" + p[2] + "m", caseAvec: AVEC[p[2]] };
}

const ajouterMois = (iso, n) => {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(iso || ""); if (!m) return "";
  const d = new Date(Date.UTC(+m[1], +m[2] - 1 + n, 1));
  const fin = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0)).getUTCDate();
  d.setUTCDate(Math.min(+m[3], fin));
  return d.toISOString().slice(0, 10);
};

/* Situation réglementaire d'une installation (fiche installation) :
   famille du fluide, tonnage éq. CO2, seuil, fréquence de contrôle et échéance
   du prochain contrôle d'étanchéité à partir du dernier contrôle enregistré. */
export function situation(eq = {}, dernierControle = "", aujourdhui = new Date().toISOString().slice(0, 10)) {
  const out = { fluide: String(eq.fluide || "").trim(), famille: "", teqCO2: null, seuil: "", frequenceMois: null,
    dernierControle: dernierControle || "", prochainControle: "", etat: "", message: "", aCompleter: [] };
  const charge = num(eq.chargeKg);
  if (!out.fluide) out.aCompleter.push("fluide");
  if (charge == null) out.aCompleter.push("charge");
  if (!eq.detectionPermanente) out.aCompleter.push("détection permanente");
  if (!eq.detenteurNom) out.aCompleter.push("détenteur");
  if (!out.fluide) { out.etat = "inconnu"; out.message = "Fluide non renseigné"; return out; }
  const fl = infoFluide(out.fluide);
  if (!fl) { out.etat = "inconnu"; out.message = "Fluide non répertorié : seuil et fréquence à vérifier"; return out; }
  out.famille = fl.famille;
  if (fl.famille === "naturel") {
    out.etat = "hors-champ"; out.message = "Fluide naturel (non fluoré) : pas de contrôle d'étanchéité périodique réglementaire";
    out.aCompleter = out.aCompleter.filter(x => x !== "détection permanente");
    return out;
  }
  if (charge == null) { out.etat = "inconnu"; out.message = "Charge non renseignée : seuil impossible à déterminer"; return out; }
  out.teqCO2 = Math.round(charge * fl.prg) / 1000;
  const s = seuil(fl, charge, out.teqCO2);
  if (!s) { out.etat = "sous-seuil"; out.message = "Sous le seuil réglementaire : pas de contrôle d'étanchéité périodique obligatoire"; return out; }
  const avec = eq.detectionPermanente === "oui";
  out.seuil = `${fl.famille} ≥ ${s.mini} ${s.unite}`;
  out.frequenceMois = avec ? s.moisAvec : s.moisSans;
  if (!dernierControle) { out.etat = "a-faire"; out.message = `Contrôle d'étanchéité tous les ${out.frequenceMois} mois — aucun contrôle enregistré`; return out; }
  out.prochainControle = ajouterMois(dernierControle, out.frequenceMois);
  const dans30 = ajouterMois(aujourdhui, 1);
  out.etat = out.prochainControle < aujourdhui ? "en-retard" : out.prochainControle <= dans30 ? "bientot" : "a-jour";
  out.message = `Contrôle d'étanchéité tous les ${out.frequenceMois} mois`;
  return out;
}

const fr = n => String(Math.round(n * 1000) / 1000).replace(".", ",");
const fr2 = n => String(Math.round(n * 100) / 100).replace(".", ",");   // tonnage éq. CO2 : 2 décimales
const num = v => { const t = String(v ?? "").trim(); if (!t) return null; const n = Number(t.replace(",", ".")); return Number.isFinite(n) ? n : null; };
const jjmmaaaa = iso => { const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(iso || ""); return m ? `${m[3]}/${m[2]}/${m[1]}` : ""; };

/* ── Détecteurs de fuite de l'entreprise ──
   reglages.detecteurs = [{ nom, controle: "jj/mm/aaaa", dernierUsage }], le plus
   récemment utilisé en premier. Anciennes fiches (un seul détecteur mémorisé dans
   detecteur / detecteurJour / detecteurMois / detecteurAnnee) reprises telles quelles. */
const cleDet = s => String(s || "").trim().replace(/\s+/g, " ").toUpperCase();
export function dateDetecteur(t) {          // « 30/10/2026 », « 2026-10-30 » → « 30/10/2026 » ; sinon ""
  const s = String(t || "").trim();
  let m = /^(\d{1,2})[\/.\-](\d{1,2})[\/.\-](\d{4})$/.exec(s);
  if (m) return `${m[1].padStart(2, "0")}/${m[2].padStart(2, "0")}/${m[3]}`;
  m = /^(\d{4})-(\d{2})-(\d{2})/.exec(s);
  return m ? `${m[3]}/${m[2]}/${m[1]}` : "";
}
export function detecteursDe(reglages = {}) {
  let liste = Array.isArray(reglages.detecteurs) ? reglages.detecteurs.filter(d => d && String(d.nom || "").trim()) : [];
  if (!liste.length && String(reglages.detecteur || "").trim()) {
    const j = reglages.detecteurJour, mo = reglages.detecteurMois, a = reglages.detecteurAnnee;
    liste = [{ nom: String(reglages.detecteur).trim(), controle: j && mo && a ? dateDetecteur(`${j}/${mo}/${a}`) : "" }];
  }
  return [...liste].sort((x, y) => String(y.dernierUsage || "").localeCompare(String(x.dernierUsage || "")))
    .map(d => ({ nom: String(d.nom).trim(), controle: dateDetecteur(d.controle), dernierUsage: d.dernierUsage || "" }));
}
export function trouverDetecteur(reglages, nom) {
  const k = cleDet(nom);
  return k ? detecteursDe(reglages).find(d => cleDet(d.nom) === k) || null : null;
}
/* Liste mise à jour après usage d'un détecteur (ajout, ou nouvelle date de contrôle). */
export function majDetecteurs(reglages, nom, controle) {
  const liste = detecteursDe(reglages);
  const k = cleDet(nom); if (!k) return liste;
  const date = dateDetecteur(controle);
  const i = liste.findIndex(d => cleDet(d.nom) === k);
  const d = i >= 0 ? liste.splice(i, 1)[0] : { nom: String(nom).trim().slice(0, 200), controle: "" };
  if (date) d.controle = date;
  d.dernierUsage = new Date().toISOString();
  return [d, ...liste].slice(0, 30);
}
/* « Contrôlé le » [5] d'après une date jj/mm/aaaa. */
export function controleVersChamps(v, date) {
  const m = /^(\d{2})\/(\d{2})\/(\d{4})$/.exec(dateDetecteur(date));
  v.Controle_Jour = m ? m[1] : ""; v.Controle_Mois = m ? m[2] : ""; v.Controle_Annee = m ? m[3] : "";
}

/* Valeurs proposées. ctx = { bon, champs, equipement, coord, entreprise, reglages } */
export function preremplir(ctx) {
  const { bon, champs = [], coord = {}, entreprise = {}, reglages = {} } = ctx;
  const eq = ctx.equipement || bon.equipement || {};
  const rep = bon.reponses || {};
  const v = {};

  v.Fiche_no = bon.numero || "";
  // [1] Opérateur : nom, SIRET et adresse de l'entreprise (page Entreprise) si rien n'est mémorisé
  v.Operateur = reglages.operateur || [
    [entreprise.nom, entreprise.siret ? "SIRET : " + entreprise.siret : ""].filter(Boolean).join(" - "),
    entreprise.adresse,
    [entreprise.codePostal, entreprise.ville].filter(Boolean).join(" ")
  ].filter(x => String(x || "").trim()).join("\n");
  v.Attestation_no = reglages.attestation || "";
  // [2] Détenteur : celui de la fiche installation s'il est renseigné, sinon le client du chantier
  const detNom = eq.detenteurNom || String(bon.chantier || "").replace(/\s+\d{2}-\d{2}-\d+\s*$/, "").trim();
  v.Detenteur = [detNom, coord.adresse, coord.ville, eq.detenteurSiret ? "SIRET " + eq.detenteurSiret : ""].filter(Boolean).join("\n");

  v.Equipement_ID = [
    [eq.type, eq.marque].filter(Boolean).join(" "),
    eq.modele, eq.numeroSerie ? "N° série " + eq.numeroSerie : "", eq.emplacement
  ].filter(Boolean).join(" — ");
  const fl = infoFluide(eq.fluide);
  v.Equipement_Fluide = String(eq.fluide || "").replace(/^R\s*-?\s*/i, "");
  const charge = num(eq.chargeKg);
  if (charge != null) v.Equipement_Charge = fr(charge);
  const teq = fl && charge != null ? charge * fl.prg / 1000 : null;
  if (teq != null) v.Equipement_teqCO2 = fr2(teq);

  // [4] Nature : d'après le texte du bon (type d'activité, rapport…)
  const texte = Object.values(rep).filter(x => typeof x === "string" && !x.startsWith("data:")).join(" ").toLowerCase();
  if (/mise en service/.test(texte)) v.Case_MiseService = true;
  if (/contr[ôo]le d.?[ée]tanch/.test(texte)) v.Case_CtrlPerio = true;
  if (/d[ée]pannage|entretien|maintenance|r[ée]paration/.test(texte)) v.Case_Maintenance = true;
  if (/d[ée]mant[eè]lement|d[ée]pose/.test(texte)) v.Case_Demantel = true;
  // [5] Détecteur : identification et date de SON dernier contrôle (mémorisées), indépendantes de l'intervention
  const det = detecteursDe(reglages)[0];            // le dernier utilisé
  v.Detecteur_ID = det ? det.nom : "";
  controleVersChamps(v, det ? det.controle : "");

  // [7] [8] [9] Seuils d'après le fluide et la charge ; détection permanente
  // d'après la fiche installation (« Non » par défaut quand elle n'est pas renseignée)
  if (fl && charge != null) {
    const avec = eq.detectionPermanente === "oui";
    v.Bouton_Oui = avec ? "1" : "2";
    const s = seuil(fl, charge, teq);
    if (s) { v[s.case] = true; v[avec ? s.caseAvec : s.caseSans] = true; }
  }

  v["13_Instal"] = reglages.installation || "";

  // [14] Observations : le premier champ texte « rapport / observations » du bon
  const champObs = champs.find(c => c.type === "texte" && /rapport|observ|compte.?rendu/i.test(c.libelle || ""));
  if (champObs && rep[champObs.id]) v["14_Observations"] = String(rep[champObs.id]).replace(/\s*\n+\s*/g, " ").slice(0, 900);

  // Signatures
  const signClient = champs.find(c => c.type === "signature" && c.signataire === "client");
  const dateFr = jjmmaaaa(bon.dateIntervention);
  v.Sign_Operateur_Nom = bon.salarieNom || "";
  v.Sign_Operateur_Qualite = qualiteOperateur(reglages);
  v.Sign_Operateur_Date = dateFr;
  v.Sign_Detenteur_Nom = signClient ? (rep[signClient.id + "__nom"] || "") : "";
  // Qualité saisie sous la signature du bon ; à défaut, celle de la fiche installation
  v.Sign_Detenteur_Qualite = qualiteSignataireClient(bon, champs) || eq.detenteurQualite || "";
  v.Sign_Detenteur_Date = dateFr;
  return v;
}

/* Calculs avant impression : totaux A+B+C et D+E. */
export function completer(v) {
  const out = { ...v };
  for (const k of ["11_QA", "11_QB", "11_QC", "11_QD", "11_QE"]) if (!String(out[k] ?? "").trim()) out[k] = "0";
  const s = (...k) => k.map(x => num(out[x])).filter(n => n != null);
  const abc = s("11_QA", "11_QB", "11_QC"), de = s("11_QD", "11_QE");
  if (abc.length && !String(out["11_Quantite"] || "").trim()) out["11_Quantite"] = fr(abc.reduce((a, b) => a + b, 0));
  if (de.length && !String(out["11_QDE"] || "").trim()) out["11_QDE"] = fr(de.reduce((a, b) => a + b, 0));
  // [12] Fluide récupéré : rubrique ADR cochée d'après l'inflammabilité du fluide, si rien n'est coché
  const recupere = de.reduce((a, b) => a + b, 0) > 0;
  const adr = ["Case_12_UN1078", "Case_12_Autre140601", "Case_12_UN3161", "Case_12_Autre160504"].some(k => out[k]);
  const fl = infoFluide(out["11_Denom"] || out.Equipement_Fluide);
  if (recupere && !adr && fl) out[fl.inflammable ? "Case_12_UN3161" : "Case_12_UN1078"] = true;
  return out;
}
