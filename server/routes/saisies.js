import express from "express";
import { verifyToken } from "../middleware/authMiddleware.js";
import Saisie from "../models/saisies.js";
import OrdreMobile from "../models/ordremobile.js";
import Licence from "../models/licence.js";
import AgendaRdv from "../models/agenda.js";
import Henrri from "../models/henrri.js";
import { entreprisesParCode, entreprisesParClient } from "../services/entreprises.js";
import { lireMoisSansPhotos, lireHeures } from "../services/saisiesLegeres.js";
import "../../public/assets/exclusions.js";   // règle des temps exclus, partagée avec les pages (globalThis.Exclusions)

const router = express.Router();

/* ═══════════════════════════════════════════════════════════════
   RÉSOLUTION STRICTE DE L'ENTREPRISE PAR CODE EMPLOYÉ
   ═══════════════════════════════════════════════════════════════
   FAILLE CORRIGÉE : les routes mobiles identifiaient l'entreprise en prenant
   « la PREMIÈRE trouvée » ayant ce code employé (docs.find). Or aucune contrainte
   n'impose l'unicité du code employé entre entreprises. Si deux clients partagent
   le même code, TOUS les salariés du second écrivaient dans le compte du premier
   → mélange de comptes silencieux.

   Désormais : si le code correspond à PLUSIEURS entreprises, on REFUSE (409)
   au lieu de deviner. Aucune écriture ne peut plus partir dans le mauvais compte.
   Renvoie { doc } ou { err: [code, message] }.
   ═══════════════════════════════════════════════════════════════ */
const _U = s => String(s == null ? "" : s).trim().toUpperCase();

/* Options décidées par l'administrateur pour ce client (licence.options, admin.html).
   Lecture tolérante : le champ peut ne pas être déclaré dans le modèle Licence. */
export function optionsLicence(licence) {
  const o = licence ? (licence.get ? licence.get("options") : licence.options) : null;
  const brut = o && typeof o === "object" ? (o.toObject ? o.toObject() : o) : {};
  return {
    repasPause: !!brut.repasPause,
    garage:     !!brut.garage,       // garage : vue mobile simplifiée (début / fin)
    scanPieces: !!brut.scanPieces    // Scan'Pièces (option payante) : pièces par photo / scan, chantier par plaque
  };
}
const NB_SLOTS = 60;                                 // créneaux chantier par salarié et par jour — miroir de NB_SLOTS (planning.html)

export async function resoudreEntrepriseParCode(Donnees, codeEmploye) {
  const code = _U(codeEmploye);
  if (!code) return { err: [400, "Code employé manquant"] };

  // PERFORMANCE : on ne charge plus TOUTES les entreprises (avec tout leur planning) à
  // chaque appel mobile. Requête ciblée sur le code (insensible à la casse et aux espaces,
  // comme _U), puis contrôle strict identique à avant. Repli sur la recherche numérique si
  // rien n'est trouvé (code stocké sous une autre forme) : le résultat reste le même.
  const motif = "^\\s*" + code.replace(/[.*+?^${}()|[\]\\]/g, "\\$&") + "\\s*$";
  let docs = await Donnees.find({ "entreprise.codeEmploye": { $regex: motif, $options: "i" } });
  let correspondants = docs.filter(d => _U(d.entreprise?.codeEmploye) === code);
  if (!correspondants.length) {
    docs = await entreprisesParCode(code);
    correspondants = docs.filter(d => _U(d.entreprise?.codeEmploye) === code);
  }

  if (correspondants.length === 0) return { err: [403, "Code employé invalide"] };
  if (correspondants.length > 1) {
    // Ambiguïté : NE JAMAIS deviner. On bloque et on trace pour correction.
    const liste = correspondants.map(d => _U(d.clientId)).join(", ");
    console.error(`[ANTI-MÉLANGE] Code employé « ${code} » partagé par plusieurs entreprises : ${liste}. Accès refusé.`);
    return { err: [409, "Ce code employé est utilisé par plusieurs entreprises. Contactez votre administrateur (code à modifier)."] };
  }
  return { doc: correspondants[0] };
}

/* Ordre d'affichage mobile des chantiers (fixé par le gérant). { "<salId>_<date>": [noms] } */
async function getOrdresMobile(clientId) {
  try {
    const o = await OrdreMobile.findOne({ clientId });
    return (o && o.ordres) || {};
  } catch (_) { return {}; }
}

/* ── Connexion par code employé (sans token licence) ── */
router.post("/connect", async (req, res) => {
  try {
    const codeEmploye = (req.body.codeEmploye || "").trim().toUpperCase();
    if (!codeEmploye) return res.status(400).json({ ok: false, message: "Code employé manquant" });

    const Donnees = (await import("../models/donnees.js")).default;
    const _r = await resoudreEntrepriseParCode(Donnees, codeEmploye);
    if (_r.err) return res.status(_r.err[0]).json({ ok: false, message: _r.err[1] });
    const doc = _r.doc;

    // ⚠️ Ne JAMAIS renvoyer les PIN au client. On les strippe avant envoi.
    const salariesSansPin = (doc.salaries || []).map(s => {
      const { pin, ...reste } = s.toObject ? s.toObject() : s;
      return reste;
    });

    const licence = await Licence.findOne({ codeClient: (doc.clientId || "").toUpperCase() });
    res.json({
      ok: true,
      clientId:     doc.clientId,
      salaries:     salariesSansPin,
      previsionnel: doc.previsionnel || {},
      heures:       doc.heures       || {},
      notesChantiers: doc.notesChantiers || {},
      coordonneesChantiers: doc.coordonneesChantiers || {},
      ordreMobile:  await getOrdresMobile(doc.clientId),
      agendaDirigeant: !!(doc.entreprise && doc.entreprise.agendaDirigeant),   // option page Entreprise
      // Bons d'intervention : option activée sur la page Entreprise ET licence Plus
      // (le téléphone d'un salarié n'a pas les données Entreprise du PC)
      bonsIntervention: !!(doc.entreprise && doc.entreprise.bonsInterventionActifs) && licence?.type === "plus",
      marquePartenaire: licence ? !!licence.marquePartenaire : false,
      logoPartenaire:   licence ? (licence.logoPartenaire || "") : "",
      options:          optionsLicence(licence)
    });
  } catch (err) {
    res.status(500).json({ ok: false, message: err.message });
  }
});

/* ── Options du client (décidées par l'administrateur) — lecture légère pour le mobile ──
   Interrogée à l'ouverture de la fenêtre de pause : l'option s'applique sans attendre
   une reconnexion, quel que soit le mode de connexion du téléphone.
   body : { codeEmploye } */
router.post("/options", async (req, res) => {
  try {
    const Donnees = (await import("../models/donnees.js")).default;
    const _r = await resoudreEntrepriseParCode(Donnees, req.body.codeEmploye);
    if (_r.err) return res.status(_r.err[0]).json({ ok: false, message: _r.err[1] });
    const licence = await Licence.findOne({ codeClient: _U(_r.doc.clientId) });
    res.json({ ok: true, options: optionsLicence(licence) });
  } catch (err) {
    res.status(500).json({ ok: false, message: err.message });
  }
});

/* ── Authentification PIN salarié (par code employé, sans token licence) ──
   Vérification serveur en clair. Les PIN restent en clair côté MongoDB
   mais ne sont jamais envoyés au navigateur (cf. route /connect). */
router.post("/auth-pin", async (req, res) => {
  try {
    const codeEmp   = (req.body.codeEmploye || "").trim().toUpperCase();
    const salarieId = req.body.salarieId;
    const pin       = (req.body.pin || "").toString().trim();

    if (!codeEmp || !salarieId || !pin)
      return res.status(400).json({ ok: false, message: "Paramètres manquants" });
    if (!/^\d{4}$/.test(pin))
      return res.status(400).json({ ok: false, message: "PIN invalide" });

    const Donnees = (await import("../models/donnees.js")).default;
    const _r = await resoudreEntrepriseParCode(Donnees, codeEmp);
    if (_r.err) return res.status(_r.err[0]).json({ message: _r.err[1] });
    const doc = _r.doc;
    if (!doc) return res.status(403).json({ ok: false, message: "Code employé invalide" });

    const sal = (doc.salaries || []).find(s => String(s.id) === String(salarieId));
    if (!sal || !sal.pin) return res.status(401).json({ ok: false, message: "PIN incorrect" });
    if (String(sal.pin) !== pin) return res.status(401).json({ ok: false, message: "PIN incorrect" });

    res.json({ ok: true, salarieId: sal.id, nom: `${sal.prenom} ${sal.nom}`, administratif: !!sal.administratif, gerant: !!sal.gerant });
  } catch (err) {
    res.status(500).json({ ok: false, message: err.message });
  }
});

/* ── Note de chantier (mobile) : ajoute une ligne datée/signée au journal ──
   Réservé aux salariés administratifs et gérants. Écriture CIBLÉE ($set sur le
   seul champ notesChantiers) : n'affecte jamais salaries/heures (anti-écrasement). */
function _ligneNote(auteur, texte) {
  const d = new Date();
  const p = n => String(n).padStart(2, "0");
  const sig = auteur ? ` – ${auteur}` : "";
  return `[${p(d.getDate())}/${p(d.getMonth() + 1)}/${d.getFullYear()} ${p(d.getHours())}:${p(d.getMinutes())}${sig}] ${texte}`;
}

router.post("/note-chantier", async (req, res) => {
  try {
    const codeEmp   = (req.body.codeEmploye || "").trim().toUpperCase();
    const salarieId = req.body.salarieId;
    const chantier  = (req.body.chantier || "").trim().toUpperCase();
    const texte     = (req.body.texte || "").toString().trim();

    if (!codeEmp || !salarieId || !chantier || !texte)
      return res.status(400).json({ ok: false, message: "Paramètres manquants" });
    if (texte.length > 2000)
      return res.status(400).json({ ok: false, message: "Note trop longue" });

    const Donnees = (await import("../models/donnees.js")).default;
    const _r = await resoudreEntrepriseParCode(Donnees, codeEmp);
    if (_r.err) return res.status(_r.err[0]).json({ message: _r.err[1] });
    const doc = _r.doc;
    if (!doc) return res.status(403).json({ ok: false, message: "Code employé invalide" });

    const sal = (doc.salaries || []).find(s => String(s.id) === String(salarieId));
    if (!sal) return res.status(401).json({ ok: false, message: "Salarié inconnu" });
    if (!sal.administratif && !sal.gerant)
      return res.status(403).json({ ok: false, message: "Action réservée aux administratifs et gérants" });

    const auteur = `${sal.prenom || ""} ${sal.nom || ""}`.trim();
    const ligne  = _ligneNote(auteur, texte);
    const notes  = doc.notesChantiers || {};
    notes[chantier] = notes[chantier] ? (notes[chantier] + "\n" + ligne) : ligne;

    await Donnees.updateOne(
      { _id: doc._id },
      { $set: { notesChantiers: notes, updatedAt: new Date() } }
    );
    res.json({ ok: true, chantier, note: notes[chantier] });
  } catch (err) {
    res.status(500).json({ ok: false, message: err.message });
  }
});

/* ── Coordonnées d'un chantier (mobile) ──
   Gérant / administratif : création, modification, effacement.
   Salarié simple : CRÉATION uniquement, sur un chantier qui n'a encore aucune
   coordonnée (cas du chantier ajouté sur place, adresse proposée par le GPS du
   téléphone). Il ne peut ni modifier ni effacer une fiche existante. La fiche
   créée garde la trace de son origine (origine « mobile », auteur, date). */
router.post("/coordonnees-chantier", async (req, res) => {
  try {
    const codeEmp   = (req.body.codeEmploye || "").trim().toUpperCase();
    const salarieId = req.body.salarieId;
    const chantier  = (req.body.chantier || "").trim().toUpperCase();
    const c = req.body.coordonnees || {};
    if (!codeEmp || !salarieId || !chantier)
      return res.status(400).json({ ok: false, message: "Paramètres manquants" });

    const Donnees = (await import("../models/donnees.js")).default;
    const _r = await resoudreEntrepriseParCode(Donnees, codeEmp);
    if (_r.err) return res.status(_r.err[0]).json({ message: _r.err[1] });
    const doc = _r.doc;
    if (!doc) return res.status(403).json({ ok: false, message: "Code employé invalide" });
    const sal = (doc.salaries || []).find(s => String(s.id) === String(salarieId));
    if (!sal) return res.status(401).json({ ok: false, message: "Salarié inconnu" });
    const habilite = !!(sal.administratif || sal.gerant);

    const coords = doc.coordonneesChantiers || {};
    const clean = {
      adresse: String(c.adresse || "").slice(0, 500),
      ville:   String(c.ville   || "").slice(0, 200),
      mobile:  String(c.mobile  || "").slice(0, 40),
      fixe:    String(c.fixe    || "").slice(0, 40),
      email:   String(c.email   || "").trim().slice(0, 120)
    };
    const vide = !clean.adresse && !clean.ville && !clean.mobile && !clean.fixe && !clean.email;
    if (!habilite) {
      const ex = coords[chantier];
      const exVide = !ex || (!ex.adresse && !ex.ville && !ex.mobile && !ex.fixe && !ex.email);
      if (vide)
        return res.status(403).json({ ok: false, message: "Effacement des coordonnées réservé aux administratifs et gérants." });
      if (!exVide)
        return res.status(403).json({ ok: false, message: "Ce chantier a déjà des coordonnées : seul un administratif ou un gérant peut les modifier." });
      clean.origine = "mobile";
      clean.auteur  = `${sal.prenom || ""} ${sal.nom || ""}`.trim().slice(0, 80);
      clean.le      = new Date().toISOString();
    }
    if (vide) delete coords[chantier]; else coords[chantier] = clean;

    await Donnees.updateOne({ _id: doc._id }, { $set: { coordonneesChantiers: coords, updatedAt: new Date() } });
    res.json({ ok: true, chantier, coordonnees: coords[chantier] || null });
  } catch (err) {
    res.status(500).json({ ok: false, message: err.message });
  }
});

/* ── Heure de RDV d'un chantier planifié (mobile : gérant ou administratif) ──
   Priorité gérant : un RDV posé par le gérant (ou ancien, sans auteur) ne peut
   pas être modifié par un administratif. */
router.post("/rdv", async (req, res) => {
  try {
    const codeEmp     = (req.body.codeEmploye || "").trim().toUpperCase();
    const salarieId   = req.body.salarieId;                     // salarié CIBLÉ
    const gerantId    = req.body.gerantId;                      // demandeur (Vue équipe) — optionnel
    const date        = (req.body.date || "").trim();           // YYYY-MM-DD
    const chantier    = (req.body.chantier || "").trim();
    const rdv         = (req.body.rdv || "").trim();            // "HH:MM" ou "" pour effacer
    const rdvDelaiRaw = req.body.rdvDelai;                      // minutes (optionnel) ; "" ou absent = suit le défaut entreprise
    const creerChantier = req.body.creerChantier === true || req.body.creerChantier === "1";

    if (!salarieId || !date || !chantier)
      return res.status(400).json({ ok: false, message: "Paramètres manquants" });
    if (rdv && !/^\d{1,2}:\d{2}$/.test(rdv))
      return res.status(400).json({ ok: false, message: "Heure invalide" });

    const Donnees = (await import("../models/donnees.js")).default;

    // ── Résolution de l'entreprise + autorisation du DEMANDEUR ──
    // Mobile : code employé (+ gerantId si on agit pour un autre salarié, ex. Vue équipe).
    // Desktop : token de licence (le patron agit en autorité gérant).
    let doc = null;
    let auteur = null;   // "gerant" | "admin"
    if (codeEmp) {
      const _r = await resoudreEntrepriseParCode(Donnees, codeEmp);
      if (_r.err) return res.status(_r.err[0]).json({ ok: false, message: _r.err[1] });
      doc = _r.doc;
      // Demandeur = gerantId si fourni (Vue équipe), sinon le salarié lui-même (compat mobile)
      const demandeurId = (gerantId != null && gerantId !== "") ? gerantId : salarieId;
      const dem = (doc.salaries || []).find(s => String(s.id) === String(demandeurId));
      if (!dem) return res.status(401).json({ ok: false, message: "Demandeur inconnu" });
      if (!dem.administratif && !dem.gerant)
        return res.status(403).json({ ok: false, message: "Action réservée aux administratifs et gérants" });
      auteur = dem.gerant ? "gerant" : "admin";
    } else {
      const jwt = (await import("jsonwebtoken")).default;
      let token = req.headers.authorization?.split(" ")[1];
      if (!token && req.body._token) token = req.body._token;
      if (!token) return res.status(401).json({ ok: false, message: "Accès refusé : aucun token" });
      let clientId;
      try { clientId = jwt.verify(token, process.env.JWT_SECRET).clientId; }
      catch { return res.status(400).json({ ok: false, message: "Token invalide ou expiré" }); }
      doc = (await entreprisesParClient(clientId)).find(d => d.clientId === clientId);
      if (!doc) return res.status(403).json({ ok: false, message: "Entreprise introuvable" });
      auteur = "gerant"; // le patron pose en autorité gérant
    }

    const heures   = doc.heures || {};
    const safeDate = date.replace(/-/g, "_");
    const prefixe  = String(salarieId) + safeDate + "ch";
    let cle = null;
    for (let i = 1; i <= NB_SLOTS; i++) {
      const k = prefixe + i;
      const e = heures[k];
      if (e && (e.chantier || "").trim().toUpperCase() === chantier.toUpperCase()) { cle = k; break; }
    }
    // Créneau inexistant : on le crée si on POSE un RDV, ou si on demande explicitement
    // la création d'un chantier (creerChantier, ex. depuis la Vue équipe).
    if (!cle) {
      if (!rdv && !creerChantier)
        return res.json({ ok: true, chantier, rdv: "", rdvAuteur: "", rdvDelai: "" });
      for (let i = 1; i <= NB_SLOTS; i++) {
        const k = prefixe + i;
        const e = heures[k];
        if (!e || !((e.chantier || "").trim())) {
          heures[k] = e || { chantier: "", heures: 0 };
          heures[k].chantier = chantier;
          cle = k;
          break;
        }
      }
      if (!cle) return res.status(409).json({ ok: false, message: "Aucun créneau disponible (" + NB_SLOTS + " chantiers max ce jour)" });
    }

    const entry = heures[cle];
    // Priorité gérant : un RDV existant "gérant" (ou ancien sans auteur) est verrouillé pour l'admin
    const auteurExistant = entry.rdv ? (entry.rdvAuteur || "gerant") : "";
    if (auteur === "admin" && auteurExistant === "gerant")
      return res.status(403).json({ ok: false, verrou: true, message: "RDV posé par le gérant — non modifiable" });

    if (rdv) {
      entry.rdv = rdv;
      entry.rdvAuteur = auteur;
      // Délai spécifique à ce RDV (optionnel) : vide/absent = suit le défaut entreprise
      if (rdvDelaiRaw === undefined || rdvDelaiRaw === null || String(rdvDelaiRaw).trim() === "") {
        delete entry.rdvDelai;
      } else {
        const dv = parseInt(rdvDelaiRaw, 10);
        if (isNaN(dv)) delete entry.rdvDelai;
        else entry.rdvDelai = Math.max(0, Math.min(1440, dv));
      }
      delete entry.rdvNotifie;            // RDV modifié → rappel re-déclenchable
    } else if (!creerChantier) {
      // Effacement EXPLICITE du RDV (et non un simple ajout de chantier)
      delete entry.rdv;
      delete entry.rdvAuteur;
      delete entry.rdvDelai;
      delete entry.rdvNotifie;
    }
    // (creerChantier sans rdv : on n'altère pas un éventuel RDV existant)
    heures[cle] = entry;

    await Donnees.updateOne(
      { _id: doc._id },
      { $set: { heures: heures, updatedAt: new Date() } }
    );
    res.json({ ok: true, chantier, rdv: entry.rdv || "", rdvAuteur: entry.rdvAuteur || "", rdvDelai: (entry.rdvDelai != null ? entry.rdvDelai : "") });
  } catch (err) {
    res.status(500).json({ ok: false, message: err.message });
  }
});

/* ── Déplacer / supprimer un chantier du PLANNING (Vue équipe : mobile ou PC) ──
   CORRECTIF « changement de date non pérenne » : la Vue équipe ne modifiait que
   le planning LOCAL du navigateur puis comptait sur sync.js pour l'envoyer. Or
   sur téléphone (gérant connecté par code employé, sans jeton licence) sync.js
   n'envoie rien : le déplacement n'atteignait jamais le serveur et disparaissait
   au rafraîchissement suivant.
   Cette route fait l'opération CÔTÉ SERVEUR, de façon CIBLÉE : seules les deux
   cases concernées sont écrites ($set / $unset sur heures.<clé>), le reste du
   planning n'est jamais réécrit (aucun écrasement des modifications faites
   ailleurs entre-temps).
   Auth : code employé + gerantId (gérant ou administratif) OU jeton licence (PC).
   body : { action:'deplacer'|'supprimer', salIdS, dateS (YYYY-MM-DD), nom,
            salIdT, dateT (pour deplacer) } */
const _RE_DATE = /^\d{4}-\d{2}-\d{2}$/;
const _RE_SALID = /^[A-Za-z0-9-]+$/;

router.post("/planning-modifier", async (req, res) => {
  try {
    const action = String(req.body.action || "");
    const salIdS = String(req.body.salIdS ?? "").trim();
    const dateS  = String(req.body.dateS  || "").trim();
    const nom    = String(req.body.nom    || "").trim();
    const salIdT = String(req.body.salIdT ?? "").trim();
    const dateT  = String(req.body.dateT  || "").trim();
    // Heure de RDV (optionnelle) : absente = inchangée ; "" = effacée ; "HH:MM" = définie
    const rdvFourni = Object.prototype.hasOwnProperty.call(req.body, "rdv") && req.body.rdv !== null;
    let rdvNv = rdvFourni ? String(req.body.rdv || "").trim() : "";
    if (rdvFourni && rdvNv) {
      const m = rdvNv.match(/^(\d{1,2}):(\d{2})$/);
      if (!m || +m[1] > 23 || +m[2] > 59) return res.status(400).json({ ok: false, message: "Heure de RDV invalide" });
      rdvNv = m[1].padStart(2, "0") + ":" + m[2];
    }

    if (!["deplacer", "supprimer"].includes(action))
      return res.status(400).json({ ok: false, message: "Action invalide" });
    if (!_RE_SALID.test(salIdS) || !_RE_DATE.test(dateS) || !nom)
      return res.status(400).json({ ok: false, message: "Paramètres manquants" });
    if (action === "deplacer" && (!_RE_SALID.test(salIdT) || !_RE_DATE.test(dateT)))
      return res.status(400).json({ ok: false, message: "Destination invalide" });

    const Donnees = (await import("../models/donnees.js")).default;
    const codeEmp = (req.body.codeEmploye || "").trim().toUpperCase();
    let doc = null;
    let auteur = "gerant";   // auteur d'un RDV posé ici (le patron en desktop, sinon le demandeur)

    if (codeEmp) {
      const _r = await resoudreEntrepriseParCode(Donnees, codeEmp);
      if (_r.err) return res.status(_r.err[0]).json({ ok: false, message: _r.err[1] });
      doc = _r.doc;
      const dem = (doc.salaries || []).find(s => String(s.id) === String(req.body.gerantId));
      if (!dem) return res.status(401).json({ ok: false, message: "Demandeur inconnu" });
      if (!dem.administratif && !dem.gerant)
        return res.status(403).json({ ok: false, message: "Action réservée aux administratifs et gérants" });
      auteur = dem.gerant ? "gerant" : "admin";
    } else {
      const jwt = (await import("jsonwebtoken")).default;
      let token = req.headers.authorization?.split(" ")[1];
      if (!token && req.body._token) token = req.body._token;
      if (!token) return res.status(401).json({ ok: false, message: "Accès refusé : aucun token" });
      let clientId;
      try { clientId = String(jwt.verify(token, process.env.JWT_SECRET).clientId || "").toUpperCase(); }
      catch { return res.status(400).json({ ok: false, message: "Token invalide ou expiré" }); }
      doc = (await entreprisesParClient(clientId)).find(d => _U(d.clientId) === clientId) || null;
      if (!doc) return res.status(403).json({ ok: false, message: "Entreprise introuvable" });
    }

    // On relit le planning À JOUR du serveur (pas celui du navigateur).
    const heures = doc.heures || {};
    const safeS = dateS.replace(/-/g, "_");
    let cleS = null;
    for (let i = 1; i <= NB_SLOTS; i++) {
      const k = salIdS + safeS + "ch" + i, e = heures[k];
      if (e && String(e.chantier || "").trim() === nom) { cleS = k; break; }
    }
    if (!cleS) for (let i = 1; i <= NB_SLOTS; i++) {      // repli insensible à la casse
      const k = salIdS + safeS + "ch" + i, e = heures[k];
      if (e && _U(e.chantier) === _U(nom)) { cleS = k; break; }
    }
    if (!cleS)
      return res.status(409).json({ ok: false, perime: true,
        message: "Ce chantier a été modifié ou déplacé entre-temps. Rafraîchissez la vue." });

    if (action === "supprimer") {
      await Donnees.updateOne({ _id: doc._id },
        { $unset: { ["heures." + cleS]: "" }, $set: { updatedAt: new Date() } });
      return res.json({ ok: true, cleSource: cleS });
    }

    // Changement d'heure de RDV : même règle que /rdv — un administratif ne touche pas
    // à un RDV posé par le gérant (ou ancien, sans auteur).
    const ancienRdv = String((heures[cleS] && heures[cleS].rdv) || "").trim();
    const rdvChange = rdvFourni && rdvNv !== ancienRdv;
    if (rdvChange && auteur === "admin" && ancienRdv && (heures[cleS].rdvAuteur || "gerant") === "gerant")
      return res.status(403).json({ ok: false, message: "Ce RDV a été posé par le gérant : il n'est pas modifiable." });
    const appliquerRdv = e => {
      if (!rdvChange) return e;
      if (rdvNv) { e.rdv = rdvNv; e.rdvAuteur = auteur; }
      else { delete e.rdv; delete e.rdvAuteur; delete e.rdvDelai; }
      delete e.rdvNotifie;                             // nouvelle heure → rappel re-déclenchable
      return e;
    };

    if (salIdS === salIdT && dateS === dateT) {
      if (!rdvChange) return res.json({ ok: true, cleSource: cleS, cleCible: cleS, entree: heures[cleS] });
      const entreeMeme = appliquerRdv({ ...(heures[cleS] || {}) });
      await Donnees.updateOne({ _id: doc._id }, { $set: { ["heures." + cleS]: entreeMeme, updatedAt: new Date() } });
      return res.json({ ok: true, cleSource: cleS, cleCible: cleS, entree: entreeMeme });
    }

    // Case libre (ou « TEMPS NON AFFECTE ») chez le salarié cible, ce jour-là
    const safeT = dateT.replace(/-/g, "_");
    let cleT = null;
    for (let i = 1; i <= NB_SLOTS; i++) {
      const k = salIdT + safeT + "ch" + i, e = heures[k];
      const n = String((e && e.chantier) || "").trim();
      if (!n || n.toUpperCase() === "TEMPS NON AFFECTE") { cleT = k; break; }
    }
    if (!cleT)
      return res.status(409).json({ ok: false, message: "La journée de ce salarié est pleine (5 chantiers)." });

    const entree = appliquerRdv({ ...(heures[cleS] || {}) });
    if (dateS !== dateT) delete entree.rdvNotifie;   // nouvelle date → rappel RDV re-déclenchable

    await Donnees.updateOne({ _id: doc._id }, {
      $set:   { ["heures." + cleT]: entree, updatedAt: new Date() },
      $unset: { ["heures." + cleS]: "" }
    });
    res.json({ ok: true, cleSource: cleS, cleCible: cleT, entree });
  } catch (err) {
    res.status(500).json({ ok: false, message: err.message });
  }
});

/* ── Envoyer un chantier (avec code employé) ──
   Upsert par nom : si le chantier existe déjà pour ce jour/salarié, on le met à jour
   (permet la saisie progressive : arrivée seule, puis départ, etc.) */
/* Assainit les photos d'un chantier : images data-URL uniquement, ≤ ~675 Ko chacune.
   Plafond variable (8 pour le gérant, 3 pour les autres) — voir appel dans /envoyer.
   Renvoie null si rien n'a été envoyé (pour ne pas écraser l'existant à la fusion). */
function assainirPhotos(p, max = 3) {
  if (p == null) return null;
  if (!Array.isArray(p)) return [];
  return p
    .filter(x => typeof x === "string" && x.startsWith("data:image/") && x.length <= 900000)
    .slice(0, max);
}

/* Scan'Pièces : pièces prises en stock, motifs de petits travaux et taux de main-d'œuvre.
   Même règle que les photos : null = rien envoyé (l'existant est conservé à la fusion). */
const _SOURCES_PIECE = ["photo", "scan", "manuel"];
function assainirPieces(p) {
  if (p == null) return null;
  if (!Array.isArray(p)) return [];
  const t = (v, n) => String(v == null ? "" : v).replace(/\s+/g, " ").trim().slice(0, n);
  return p.slice(0, 50).map(x => {
    x = x || {};
    const ean = String(x.ean || "").replace(/\D/g, "");
    const qte = parseInt(x.qte, 10);
    const photo = typeof x.photo === "string" && x.photo.startsWith("data:image/") && x.photo.length <= 250000 ? x.photo : "";
    return {
      designation: t(x.designation, 120),
      reference:   t(x.reference, 60),
      marque:      t(x.marque, 60),
      ean:         (ean.length === 8 || ean.length === 13) ? ean : "",
      qte:         qte > 0 && qte < 1000 ? qte : 1,
      source:      _SOURCES_PIECE.includes(x.source) ? x.source : "manuel",
      photo
    };
  }).filter(x => x.designation || x.reference);
}
function assainirMotifs(m) {
  if (m == null) return null;
  if (!Array.isArray(m)) return [];
  return m.map(x => String(x || "").replace(/\s+/g, " ").trim().slice(0, 80)).filter(Boolean).slice(0, 10);
}
function assainirTarif(t) {
  if (t == null) return null;
  return /^T[1-4]$/.test(t) ? t : "";
}

/* ── Client garagiste : véhicule ajouté sur le mobile → case au PLANNING PRÉVU ──
   Un véhicule pris sans rendez-vous (dépannage, crevaison…) est ajouté par le salarié
   sur son téléphone. Pour qu'il devienne un OR comme les autres (liste des OR, n° à
   l'impression), on lui crée une case dans le planning du salarié ce jour-là.
   - case marquée ajoutMobile : prévu = temps réalisé (arrondi au quart d'heure),
     type d'opération = motifs choisis (crevaison, batterie…) ; mis à jour à chaque envoi ;
   - une case posée au bureau (sans ajoutMobile) n'est JAMAIS modifiée ;
   - écriture CIBLÉE ($set heures.<clé>) : le reste du planning n'est jamais réécrit. */
const _TNA = "TEMPS NON AFFECTE";
const _immat = x => String(x || "").toUpperCase().replace(/[^A-Z0-9]/g, "");
function _clesJour(salarieId, date) {
  const pre = String(salarieId) + String(date).replace(/-/g, "_") + "ch";
  return Array.from({ length: NB_SLOTS }, (_, i) => pre + (i + 1));
}
async function planifierAjoutGarage(Donnees, doc, salarieId, date, c, repriseDe) {
  const nom = String((c && c.nom) || "").trim();
  if (!nom || !/^\d{4}-\d{2}-\d{2}$/.test(String(date))) return null;
  if (nom.toUpperCase() === _TNA || nom.toLowerCase() === "absence") return null;
  const heures = doc.heures || {};
  const cles = _clesJour(salarieId, date);
  const prevu = (c.dureeMin || 0) > 0 ? Math.max(0.25, Math.round((c.dureeMin || 0) / 15) / 4) : 0;
  const operation = Array.isArray(c.motifs) && c.motifs.length ? c.motifs.join(" + ").slice(0, 120) : "";

  const existante = cles.find(k => heures[k] && String(heures[k].chantier || "").trim().toUpperCase() === nom.toUpperCase());
  if (existante) {
    const e = heures[existante];
    if (!e.ajoutMobile) return null;                       // case posée au bureau : on n'y touche pas
    const $set = { updatedAt: new Date() };
    if (prevu > 0 && prevu !== e.heures) $set["heures." + existante + ".heures"] = prevu;
    if (operation && operation !== e.operation) $set["heures." + existante + ".operation"] = operation;
    if (Object.keys($set).length > 1) await Donnees.updateOne({ _id: doc._id }, { $set });
    return existante;
  }
  if ((parseInt(c.occurrence, 10) || 1) !== 1) return null; // 2e période du jour : jamais de nouvelle case
  const libre = cles.find(k => {
    const n = String((heures[k] && heures[k].chantier) || "").trim();
    return !n || n.toUpperCase() === _TNA;
  });
  if (!libre) return null;                                 // journée pleine : la saisie reste valable
  const entree = { chantier: nom.toUpperCase(), heures: prevu, ajoutMobile: true };
  // Véhicule repris un autre jour (ou par un autre technicien) : la case du jour continue
  // l'OR d'origine (n° d'OR, client, véhicule, opération). La clé reçue est contrôlée.
  const origine = /^\d+_\d{2}_\d{2}ch\d+$/.test(String(repriseDe || "")) ? heures[repriseDe] : null;
  if (origine && _immat(origine.chantier) === _immat(nom)) {
    ["orNum", "clientNom", "vehMarque", "vehKm", "vehVin", "operation"].forEach(x => { if (origine[x]) entree[x] = origine[x]; });
    entree.reprise = true;                                 // n° d'OR hérité : la case reste supprimable
  }
  if (operation && !entree.operation) entree.operation = operation;
  await Donnees.updateOne({ _id: doc._id }, { $set: { ["heures." + libre]: entree, updatedAt: new Date() } });
  return libre;
}

/* Client garagiste → OR : l'OR est imprimé à partir de la case du planning prévu.
   On y recopie ce que le salarié a saisi sur le mobile pour ce véhicule ce jour-là :
   - realise : ses passages [{debut, fin, min}] → verso « Heures des techniciens » ;
   - pieces  : pièces prises en stock (sans les photos) → « Fournitures utilisées ».
   Case posée au bureau ou ajoutée depuis le mobile. Seuls ces champs sont écrits :
   heures prévues, opération, n° d'OR… restent intacts. */
function _passagesVehicule(saisie, nom) {
  nom = String(nom || "").trim().toUpperCase();
  return ((saisie && saisie.chantiers) || []).filter(x => String(x.nom || "").trim().toUpperCase() === nom);
}
function _realisePassages(passages) {
  return passages.filter(x => x.heureArrivee)
    .sort((a, b) => String(a.heureArrivee).localeCompare(String(b.heureArrivee)))
    .map(x => ({ debut: x.heureArrivee || "", fin: x.heureDepart || "", min: x.dureeMin || 0 }));
}
async function recopierSurPlanning(Donnees, doc, salarieId, date, nom, champs, cle) {
  nom = String(nom || "").trim().toUpperCase();
  if (!nom || !/^\d{4}-\d{2}-\d{2}$/.test(String(date))) return null;
  const heures = doc.heures || {};
  const k = cle || _clesJour(salarieId, date).find(x => heures[x] && String(heures[x].chantier || "").trim().toUpperCase() === nom);
  if (!k) return null;
  const $set = { updatedAt: new Date() };
  if (Array.isArray(champs.realise)) $set["heures." + k + ".realise"] = champs.realise;
  if (Array.isArray(champs.pieces)) $set["heures." + k + ".pieces"] = champs.pieces.map(p => ({
    designation: p.designation || "", reference: p.reference || "", marque: p.marque || "",
    ean: p.ean || "", qte: p.qte || 1, source: p.source || "manuel"
  }));
  await Donnees.updateOne({ _id: doc._id }, { $set });
  return k;
}

/* Recalcule la durée (minutes, pause déduite) à partir des heures d'arrivée et de
   départ. Source de vérité : les horaires. Évite qu'une durée envoyée par le mobile
   (parfois 0 après une saisie progressive) reste figée alors que les heures sont bonnes. */
function recalcDuree(c) {
  if (!c) return;
  const a = String(c.heureArrivee || "").trim();
  const d = String(c.heureDepart || "").trim();
  if (a && d) {
    const [h1, m1] = a.split(":").map(Number);
    const [h2, m2] = d.split(":").map(Number);
    if (![h1, m1, h2, m2].some(Number.isNaN)) {
      c.dureeMin = Math.max(0, (h2 * 60 + m2) - (h1 * 60 + m1) - (parseInt(c.pause) || 0));
      return;
    }
  }
  c.dureeMin = 0;
}

/* Horodatage d'une heure saisie sur le mobile (saisiArriveeLe / saisiDepartLe).
   - valeur envoyée par le téléphone : retenue si c'est une date plausible (pas plus de
     10 min dans le futur — décalage d'horloge toléré —, pas avant la veille du jour saisi) ;
   - sinon (ancienne version de l'appli encore en cache) : heure de réception serveur,
     mais seulement si l'heure saisie est nouvelle ou a changé ;
   - sinon : on garde l'horodatage déjà enregistré. */
function _dateEnvoyee(v, dateJour) {
  if (!v) return null;
  const d = new Date(v);
  if (isNaN(d)) return null;
  const maintenant = Date.now();
  if (d.getTime() > maintenant + 10 * 60000) return null;
  const veille = new Date(String(dateJour) + "T00:00:00");
  if (!isNaN(veille) && d.getTime() < veille.getTime() - 86400000) return null;
  return d;
}
function _horodater(envoye, heureNouvelle, heureAncienne, stampAncien, dateJour) {
  if (!String(heureNouvelle || "").trim()) return stampAncien || null;      // pas d'heure : rien à horodater
  const d = _dateEnvoyee(envoye, dateJour);
  if (d) return d;
  if (stampAncien && String(heureNouvelle).trim() === String(heureAncienne || "").trim()) return stampAncien;
  return new Date();
}

router.post("/envoyer", async (req, res) => {
  try {
    const { codeEmploye, salarieId, salarieNom, date, chantier } = req.body;
    const codeEmp = (codeEmploye || "").trim().toUpperCase();

    const Donnees = (await import("../models/donnees.js")).default;
    const _r = await resoudreEntrepriseParCode(Donnees, codeEmp);
    if (_r.err) return res.status(_r.err[0]).json({ ok: false, message: _r.err[1] });
    const doc = _r.doc;

    let optsEnvoi = {};
    const repriseDe = chantier ? chantier.repriseDe : null;   // case d'origine d'un véhicule repris (non stockée)
    if (chantier) {
      delete chantier.repriseDe;
      const sal = (doc.salaries || []).find(s => String(s.id) === String(salarieId));
      const maxPhotos = (sal && sal.gerant) ? 8 : 3;
      chantier.photos = assainirPhotos(chantier.photos, maxPhotos);
      // Rang du passage (1 = premier passage sur ce chantier ce jour-là, 2 = deuxième…).
      // Distingue deux visites du même chantier séparées par un autre chantier dans la
      // même journée : sans ce champ, elles fusionnaient en une seule entrée et la
      // seconde écrasait les heures de la première.
      chantier.occurrence = parseInt(chantier.occurrence, 10) || 1;
      // « Heures non vendues » (mobile) : absent = on garde l'existant
      chantier.motifExclu = chantier.motifExclu == null ? null : String(chantier.motifExclu).trim().replace(/\s+/g, " ").slice(0, 60);
      // Scan'Pièces : acceptés seulement si l'option est active (sinon ignorés, l'existant reste)
      const scanEnvoye = chantier.pieces != null || chantier.motifs != null || chantier.tarifMO != null;
      optsEnvoi = optionsLicence(await Licence.findOne({ codeClient: _U(doc.clientId) }));
      const scanActif = scanEnvoye && optsEnvoi.scanPieces;
      chantier.pieces  = scanActif ? assainirPieces(chantier.pieces)  : null;
      chantier.motifs  = scanActif ? assainirMotifs(chantier.motifs)  : null;
      chantier.tarifMO = scanActif ? assainirTarif(chantier.tarifMO)  : null;
    }

    // Chercher la saisie du jour ou la créer
    let saisie = await Saisie.findOne({ clientId: doc.clientId, salarieId, date });

    // Champs Scan'Pièces non envoyés : on ne les écrit pas (valeurs par défaut du modèle)
    const sansNull = c => { ["pieces", "motifs", "tarifMO", "motifExclu"].forEach(k => { if (c && c[k] == null) delete c[k]; }); return c; };

    let motifsAvant = [];   // travaux déjà enregistrés pour ce passage (seuls les nouveaux sont comptés)
    const recuLe = new Date();
    if (chantier) {
      chantier.saisiArriveeLe = _dateEnvoyee(chantier.saisiArriveeLe, date);
      chantier.saisiDepartLe  = _dateEnvoyee(chantier.saisiDepartLe, date);
    }
    if (!saisie) {
      recalcDuree(sansNull(chantier));
      chantier.saisiArriveeLe = _horodater(chantier.saisiArriveeLe, chantier.heureArrivee, "", null, date);
      chantier.saisiDepartLe  = _horodater(chantier.saisiDepartLe,  chantier.heureDepart,  "", null, date);
      chantier.envoiLe = recuLe; chantier.envoiMajLe = recuLe;
      saisie = new Saisie({
        clientId: doc.clientId, salarieId, salarieNom, date,
        chantiers: [chantier],
        totalMin: (chantier.dureeMin || 0) + (chantier.deplacement || 0),
        statut: "envoyee"
      });
    } else {
      // Chercher si CE passage précis (même nom, même rang) existe déjà ce jour-là.
      // Deux passages du même chantier (rangs 1 et 2) sont deux entrées distinctes.
      const idx = saisie.chantiers.findIndex(c =>
        (c.nom || "").trim() === (chantier.nom || "").trim() &&
        (parseInt(c.occurrence, 10) || 1) === chantier.occurrence
      );
      if (idx >= 0) {
        // Fusionner : on ne remplace que les champs fournis (non vides)
        const existant = saisie.chantiers[idx];
        motifsAvant = Array.isArray(existant.motifs) ? existant.motifs.slice() : [];
        saisie.chantiers[idx] = {
          nom:            chantier.nom            || existant.nom,
          heureArrivee:   chantier.heureArrivee   || existant.heureArrivee || "",
          heureDepart:    chantier.heureDepart    || existant.heureDepart  || "",
          dureeMin:       chantier.dureeMin       != null ? chantier.dureeMin       : (existant.dureeMin       || 0),
          deplacement:    chantier.deplacement    != null ? chantier.deplacement    : (existant.deplacement    || 0),
          pause:          chantier.pause          != null ? chantier.pause          : (existant.pause          || 0),
          note:           chantier.note           != null ? chantier.note           : (existant.note           || ""),
          photos:         chantier.photos         != null ? chantier.photos         : (existant.photos         || []),
          isPrevisionnel: chantier.isPrevisionnel != null ? chantier.isPrevisionnel : (existant.isPrevisionnel || false),
          repas:          chantier.repas          != null ? !!chantier.repas        : !!existant.repas,
          pieces:         chantier.pieces         != null ? chantier.pieces         : (existant.pieces         || []),
          motifs:         chantier.motifs         != null ? chantier.motifs         : (existant.motifs         || []),
          tarifMO:        chantier.tarifMO        != null ? chantier.tarifMO        : (existant.tarifMO        || ""),
          motifExclu:     chantier.motifExclu     != null ? chantier.motifExclu     : (existant.motifExclu     || ""),
          occurrence:     chantier.occurrence,
          saisiArriveeLe: _horodater(chantier.saisiArriveeLe, chantier.heureArrivee || existant.heureArrivee,
                                     existant.heureArrivee, existant.saisiArriveeLe, date),
          saisiDepartLe:  _horodater(chantier.saisiDepartLe,  chantier.heureDepart  || existant.heureDepart,
                                     existant.heureDepart,  existant.saisiDepartLe,  date),
          envoiLe:        existant.envoiLe || recuLe,
          envoiMajLe:     recuLe
        };
        recalcDuree(saisie.chantiers[idx]);
      } else {
        recalcDuree(sansNull(chantier));
        chantier.saisiArriveeLe = _horodater(chantier.saisiArriveeLe, chantier.heureArrivee, "", null, date);
        chantier.saisiDepartLe  = _horodater(chantier.saisiDepartLe,  chantier.heureDepart,  "", null, date);
        chantier.envoiLe = recuLe; chantier.envoiMajLe = recuLe;
        saisie.chantiers.push(chantier);
      }
      saisie.totalMin = saisie.chantiers.reduce((s, c) => s + (c.dureeMin || 0) + (c.deplacement || 0), 0);
      saisie.updatedAt = new Date();
    }

    await saisie.save();

    // Scan'Pièces : travaux saisis mémorisés → les nouveaux enrichissent la liste des prochains chantiers
    if (chantier && Array.isArray(chantier.motifs) && chantier.motifs.length) {
      try {
        const { memoriserMotifs } = await import("../models/scanPieces.js");
        const nouveaux = chantier.motifs.filter(m => !motifsAvant.includes(m));
        if (nouveaux.length) await memoriserMotifs(doc.clientId, nouveaux, chantier.tarifMO);
      } catch (e) { console.error("[motifs]", e.message); }
    }

    // Client garagiste : un véhicule ajouté sur le mobile rejoint le planning prévu (→ OR)
    let casePlanning = null;
    if (chantier && !chantier.isPrevisionnel && optsEnvoi.garage) {
      const c = saisie.chantiers.find(x => (x.nom || "").trim() === (chantier.nom || "").trim()
                                         && (parseInt(x.occurrence, 10) || 1) === chantier.occurrence);
      // Prévu de la case = temps de TOUTES les périodes du véhicule ce jour-là (arrêt puis reprise)
      const src = c || chantier;
      const dureeMin = _passagesVehicule(saisie, src.nom).reduce((t, x) => t + (x.dureeMin || 0), 0);
      const infos = { nom: src.nom, occurrence: src.occurrence, motifs: src.motifs, dureeMin };
      try { casePlanning = await planifierAjoutGarage(Donnees, doc, salarieId, date, infos, repriseDe); }
      catch (e) { console.error("[planning garage]", e.message); }   // la saisie est enregistrée quoi qu'il arrive
    }
    // Temps passés et pièces prises en stock → recopiés sur la case du planning, pour l'OR
    if (chantier && optsEnvoi.garage) {
      const passages = _passagesVehicule(saisie, chantier.nom);
      const champs = { realise: _realisePassages(passages) };
      if (chantier.pieces != null) champs.pieces = passages.reduce((l, x) => l.concat(Array.isArray(x.pieces) ? x.pieces : []), []);
      try { await recopierSurPlanning(Donnees, doc, salarieId, date, chantier.nom, champs, casePlanning); }
      catch (e) { console.error("[saisie → OR]", e.message); }
    }
    res.json({ ok: true, saisie, casePlanning });
  } catch (err) {
    res.status(500).json({ ok: false, message: err.message });
  }
});

/* ── Pause déjeuner hors chantier (une par jour) ──
   Envoi dédié depuis le mobile. Ne touche QUE le champ pauseJournee de la
   saisie du jour ; ne modifie jamais les chantiers ni totalMin (la pause
   déjeuner n'est PAS du temps de travail). Crée la saisie du jour si le
   salarié pose sa pause avant d'avoir envoyé le moindre chantier. ── */
router.post("/pause", async (req, res) => {
  try {
    const { codeEmploye, salarieId, salarieNom, date } = req.body;
    const pauseJournee = Math.max(0, parseInt(req.body.pauseJournee) || 0);
    // Indemnité repas : n'existe qu'avec une pause. Champ absent (ancienne version
    // de l'appli mobile) = valeur déjà enregistrée conservée.
    const repasFourni = Object.prototype.hasOwnProperty.call(req.body, "repasPause");
    const repasPause  = pauseJournee > 0 && req.body.repasPause === true;
    const codeEmp = (codeEmploye || "").trim().toUpperCase();
    if (!salarieId || !date) return res.status(400).json({ ok: false, message: "salarieId ou date manquant" });

    const Donnees = (await import("../models/donnees.js")).default;
    const _r = await resoudreEntrepriseParCode(Donnees, codeEmp);
    if (_r.err) return res.status(_r.err[0]).json({ ok: false, message: _r.err[1] });
    const doc = _r.doc;

    let saisie = await Saisie.findOne({ clientId: doc.clientId, salarieId, date });
    if (!saisie) {
      // Pause posée avant tout chantier : on crée une saisie du jour « vide » côté chantiers.
      saisie = new Saisie({
        clientId: doc.clientId, salarieId, salarieNom, date,
        chantiers: [], totalMin: 0, pauseJournee, repasPause, statut: "envoyee"
      });
    } else {
      saisie.pauseJournee = pauseJournee; // 0 = pause supprimée
      if (repasFourni || pauseJournee === 0) saisie.repasPause = repasPause;   // pas de pause = pas de repas
      saisie.updatedAt = new Date();
    }
    await saisie.save();
    res.json({ ok: true, pauseJournee: saisie.pauseJournee, repasPause: !!saisie.repasPause });
  } catch (err) {
    res.status(500).json({ ok: false, message: err.message });
  }
});

/* ── Supprimer un chantier AJOUTÉ d'une journée (route mobile : code employé,
   pas de token licence). Retire le chantier non prévisionnel correspondant ;
   si la journée n'a plus aucun chantier, supprime la saisie entière. ── */
router.post("/supprimer-chantier", async (req, res) => {
  try {
    const { codeEmploye, salarieId, date, nom } = req.body;
    const codeEmp = (codeEmploye || "").trim().toUpperCase();
    if (!nom || !date) return res.status(400).json({ ok: false, message: "Paramètres manquants" });

    const Donnees = (await import("../models/donnees.js")).default;
    const _r = await resoudreEntrepriseParCode(Donnees, codeEmp);
    if (_r.err) return res.status(_r.err[0]).json({ message: _r.err[1] });
    const doc = _r.doc;
    if (!doc) return res.status(403).json({ ok: false, message: "Code employé invalide" });

    const saisie = await Saisie.findOne({ clientId: doc.clientId, salarieId, date });
    if (!saisie) return res.json({ ok: true, supprimee: false });

    const cible = (nom || "").trim();
    // Rang envoyé : seul CE passage est retiré (les autres périodes du véhicule restent).
    // Absent (ancienne version de l'appli) : comportement d'origine.
    const rang = parseInt(req.body.occurrence, 10) || 0;
    const avant = saisie.chantiers.length;
    // On ne retire que le chantier AJOUTÉ (non prévisionnel) portant ce nom
    saisie.chantiers = saisie.chantiers.filter(
      c => !((c.nom || "").trim() === cible && !c.isPrevisionnel && (!rang || (parseInt(c.occurrence, 10) || 1) === rang))
    );
    if (saisie.chantiers.length === avant) return res.json({ ok: true, supprimee: false });

    // Case créée au planning par ce même ajout mobile (client garagiste) : retirée aussi,
    // sauf si un n° d'OR lui a déjà été attribué (OR imprimé : on ne fait rien disparaître),
    // ou s'il reste une autre période de travail sur ce véhicule ce jour-là.
    {
      const heures = doc.heures || {};
      const k = !_passagesVehicule(saisie, cible).length && _clesJour(salarieId, date).find(x => heures[x] && heures[x].ajoutMobile && (!heures[x].orNum || heures[x].reprise)
        && String(heures[x].chantier || "").trim().toUpperCase() === cible.toUpperCase());
      if (k) await Donnees.updateOne({ _id: doc._id }, { $unset: { ["heures." + k]: "" }, $set: { updatedAt: new Date() } });
      var _caseRetiree = !!k;
    }
    // Case conservée (posée au bureau, ou OR déjà imprimé) : temps et pièces mis à jour sans ce passage
    try {
      const garage = !_caseRetiree && optionsLicence(await Licence.findOne({ codeClient: _U(doc.clientId) })).garage;
      const passages = _passagesVehicule(saisie, cible);
      if (garage) await recopierSurPlanning(Donnees, doc, salarieId, date, cible, {
        realise: _realisePassages(passages),
        pieces: passages.reduce((l, x) => l.concat(Array.isArray(x.pieces) ? x.pieces : []), [])
      });
    } catch (e) { console.error("[saisie → OR]", e.message); }

    if (saisie.chantiers.length === 0) {
      // Plus aucun chantier : on ne supprime la saisie que s'il n'y a pas non plus
      // de pause déjeuner. Sinon on la conserve (vidée) pour ne pas perdre la pause.
      if (!saisie.pauseJournee) {
        await saisie.deleteOne();
        return res.json({ ok: true, supprimee: true, saisieSupprimee: true });
      }
      saisie.totalMin = 0;
      saisie.updatedAt = new Date();
      await saisie.save();
      return res.json({ ok: true, supprimee: true });
    }
    saisie.totalMin = saisie.chantiers.reduce((s, c) => s + (c.dureeMin || 0) + (c.deplacement || 0), 0);
    saisie.updatedAt = new Date();
    await saisie.save();
    res.json({ ok: true, supprimee: true });
  } catch (err) {
    res.status(500).json({ ok: false, message: err.message });
  }
});

/* ── Récupérer les saisies déjà envoyées d'un salarié pour une date donnée
   (route mobile : utilise le code employé, pas de token licence) ── */
router.post("/mobile-day", async (req, res) => {
  try {
    const codeEmp   = (req.body.codeEmploye || "").trim().toUpperCase();
    const salarieId = req.body.salarieId;
    const date      = req.body.date; // "YYYY-MM-DD"

    if (!codeEmp || !salarieId || !date)
      return res.status(400).json({ ok: false, message: "Paramètres manquants" });

    const Donnees = (await import("../models/donnees.js")).default;
    const _r = await resoudreEntrepriseParCode(Donnees, codeEmp);
    if (_r.err) return res.status(_r.err[0]).json({ message: _r.err[1] });
    const doc = _r.doc;
    if (!doc) return res.status(403).json({ ok: false, message: "Code employé invalide" });

    const saisie = await Saisie.findOne({ clientId: doc.clientId, salarieId, date });
    res.json({ ok: true, saisie: saisie || null, ordreMobile: await getOrdresMobile(doc.clientId) });
  } catch (err) {
    res.status(500).json({ ok: false, message: err.message });
  }
});

/* ── Vue équipe (mobile) : un salarié GÉRANT récupère les saisies du mois de
   toute l'entreprise + le planning à jour. Auth par code employé (sans token
   licence) ; l'accès est refusé si le salarié n'est pas marqué « gérant ». ── */
router.post("/equipe-mois", async (req, res) => {
  try {
    const codeEmp   = (req.body.codeEmploye || "").trim().toUpperCase();
    const salarieId = req.body.salarieId;
    const mois      = (req.body.mois || "").trim(); // "YYYY-MM"

    if (!codeEmp || !salarieId || !/^\d{4}-\d{2}$/.test(mois))
      return res.status(400).json({ ok: false, message: "Paramètres manquants ou invalides" });

    const Donnees = (await import("../models/donnees.js")).default;
    const _r = await resoudreEntrepriseParCode(Donnees, codeEmp);
    if (_r.err) return res.status(_r.err[0]).json({ message: _r.err[1] });
    const doc = _r.doc;
    if (!doc) return res.status(403).json({ ok: false, message: "Code employé invalide" });

    // Le salarié doit exister ET être gérant ou administratif
    const sal = (doc.salaries || []).find(s => String(s.id) === String(salarieId));
    if (!sal || (!sal.gerant && !sal.administratif))
      return res.status(403).json({ ok: false, message: "Accès réservé aux gérants et administratifs" });

    const saisies = await Saisie.find({
      clientId: doc.clientId,
      date: { $regex: `^${mois}` }
    }).sort({ date: 1, salarieNom: 1 });

    // Salariés sans PIN (sécurité) + planning à jour pour alimenter la grille
    const salariesSansPin = (doc.salaries || []).map(s => {
      const { pin, ...reste } = s.toObject ? s.toObject() : s;
      return reste;
    });

    res.json({ ok: true, saisies, salaries: salariesSansPin, heures: doc.heures || {}, notesChantiers: doc.notesChantiers || {}, coordonneesChantiers: doc.coordonneesChantiers || {}, ordreMobile: await getOrdresMobile(doc.clientId) });
  } catch (err) {
    res.status(500).json({ ok: false, message: err.message });
  }
});

/* ── Saisies (réalisé) d'UN salarié pour un mois — route mobile « self » (code employé).
   Permet au salarié de consulter son propre planning enrichi du réalisé. ── */
router.post("/mobile-mois", async (req, res) => {
  try {
    const codeEmp   = (req.body.codeEmploye || "").trim().toUpperCase();
    const salarieId = req.body.salarieId;
    const mois      = (req.body.mois || "").trim(); // "YYYY-MM"
    if (!codeEmp || !salarieId || !/^\d{4}-\d{2}$/.test(mois))
      return res.status(400).json({ ok: false, message: "Paramètres manquants ou invalides" });

    const Donnees = (await import("../models/donnees.js")).default;
    const _r = await resoudreEntrepriseParCode(Donnees, codeEmp);
    if (_r.err) return res.status(_r.err[0]).json({ message: _r.err[1] });
    const doc = _r.doc;
    if (!doc) return res.status(403).json({ ok: false, message: "Code employé invalide" });
    const sal = (doc.salaries || []).find(s => String(s.id) === String(salarieId));
    if (!sal) return res.status(403).json({ ok: false, message: "Salarié inconnu" });

    const saisies = await Saisie.find({
      clientId: doc.clientId, salarieId, date: { $regex: `^${mois}` }
    }).sort({ date: 1 });
    res.json({ ok: true, saisies, ordreMobile: await getOrdresMobile(doc.clientId) });
  } catch (err) {
    res.status(500).json({ ok: false, message: err.message });
  }
});

/* ── Enregistrer l'ordre mobile des chantiers d'une journée. N'affecte PAS le
   planning PC. Auth : code employé gérant (mobile) OU token licence (patron PC). ── */
/* ── Base clients pour la saisie mobile (suggestions « Ajouter un chantier ») ──
   Noms (+ ville) des clients connus : fiches clients / chantiers de Suiv'Heures
   (coordonneesChantiers, prioritaires) et base clients Henrri (cache serveur, si Henrri
   est actif). Les homonymes Henrri à des villes différentes restent distincts (id).
   Aucune autre donnée (ni adresse, ni téléphone) n'est envoyée ici : les coordonnées
   d'un client Henrri choisi sont reprises par /client-fiche, au moment de l'ajout.
   body : { codeEmploye, salarieId } */
async function _henrriCache(clientId) {
  try {
    const h = await Henrri.findOne({ clientId }, "clientsCache pilotage actif mode").lean();
    const pilotage = h && (typeof h.pilotage === "boolean" ? h.pilotage : !!h.actif);
    return (h && pilotage && (h.mode === "import" || h.actif) && Array.isArray(h.clientsCache)) ? h.clientsCache : [];
  } catch (_) { return []; }
}
const _nomCli = v => String(v || "").replace(/\s+/g, " ").trim().toUpperCase();
async function _authMobile(req) {
  const Donnees = (await import("../models/donnees.js")).default;
  const _r = await resoudreEntrepriseParCode(Donnees, req.body.codeEmploye);
  if (_r.err) return { err: _r.err };
  const sal = (_r.doc.salaries || []).find(s => String(s.id) === String(req.body.salarieId));
  if (!sal) return { err: [401, "Salarié inconnu"] };
  return { Donnees, doc: _r.doc, sal };
}
router.post("/clients-noms", async (req, res) => {
  try {
    const a = await _authMobile(req);
    if (a.err) return res.status(a.err[0]).json({ ok: false, message: a.err[1] });
    const out = [], fiches = new Set(), vus = new Set();
    const coords = a.doc.coordonneesChantiers || {};
    for (const nom of Object.keys(coords)) {
      const k = _nomCli(nom);
      if (!k || k === "TEMPS NON AFFECTE" || k === "ABSENCE" || fiches.has(k)) continue;
      fiches.add(k);
      out.push({ nom: k, ville: String((coords[nom] && coords[nom].ville) || "").replace(/\s*\n\s*/g, " ").trim().slice(0, 80), src: "fiche" });
    }
    for (const c of await _henrriCache(a.doc.clientId)) {
      const k = _nomCli(c && c.nom);
      if (!k || fiches.has(k)) continue;                    // fiche Suiv'Heures prioritaire
      const ville = String(c.ville || "").trim().slice(0, 80);
      const cle = k + "|" + ville.toUpperCase();
      if (vus.has(cle)) continue;
      vus.add(cle);
      out.push({ nom: k, ville, src: "henrri", id: String(c.id || "") });
    }
    out.sort((x, y) => x.nom.localeCompare(y.nom, "fr"));
    // Motifs hors calcul (page Entreprise) : boutons « non vendu » de la fenêtre d'ajout
    let motifs = [];
    try {
      motifs = globalThis.Exclusions.creer({
        heures: a.doc.heures, previsionnel: a.doc.previsionnel, coordonnees: a.doc.coordonneesChantiers,
        motifs: a.doc.entreprise && a.doc.entreprise.motifsExclus }).motifs();
    } catch (e) { console.error("[motifs hors calcul]", e.message); }
    res.json({ ok: true, clients: out.slice(0, 20000), motifs });
  } catch (err) {
    res.status(500).json({ ok: false, message: err.message });
  }
});

/* ── Client Henrri choisi pour un nouveau chantier (mobile) : ses coordonnées
   (adresse, ville, mobile, fixe, e-mail) deviennent la fiche du chantier, SANS jamais
   écraser une fiche existante. Même règle que /coordonnees-chantier : créer une fiche
   vide est permis à tout salarié ; la trace d'origine est conservée.
   apercu: true → coordonnées renvoyées SANS rien enregistrer (agenda : préremplit le
   lieu et le téléphone, la fiche est créée à l'enregistrement du RDV).
   body : { codeEmploye, salarieId, nom, id, apercu } */
router.post("/client-fiche", async (req, res) => {
  try {
    const a = await _authMobile(req);
    if (a.err) return res.status(a.err[0]).json({ ok: false, message: a.err[1] });
    const nom = _nomCli(req.body.nom);
    if (!nom) return res.status(400).json({ ok: false, message: "Nom manquant" });
    const coords = a.doc.coordonneesChantiers || {};
    const ex = coords[nom];
    const exVide = !ex || (!ex.adresse && !ex.ville && !ex.mobile && !ex.fixe && !ex.email);
    if (!exVide) return res.json({ ok: true, chantier: nom, coordonnees: ex, cree: false });

    const cache = await _henrriCache(a.doc.clientId);
    const id = String(req.body.id || "");
    const c = (id && cache.find(x => x && String(x.id || "") === id)) || cache.find(x => x && _nomCli(x.nom) === nom);
    if (!c) return res.json({ ok: true, chantier: nom, coordonnees: null, cree: false });
    const fiche = {
      adresse: String(c.adresse || "").slice(0, 500),
      ville:   String(c.ville || "").slice(0, 200),
      mobile:  String(c.mobile || (!c.fixe ? c.telephone : "") || "").slice(0, 40),
      fixe:    String(c.fixe || "").slice(0, 40),
      email:   String(c.email || "").trim().slice(0, 120),
      origine: "henrri",
      auteur:  `${a.sal.prenom || ""} ${a.sal.nom || ""}`.trim().slice(0, 80),
      le:      new Date().toISOString()
    };
    if (!fiche.adresse && !fiche.ville && !fiche.mobile && !fiche.fixe && !fiche.email)
      return res.json({ ok: true, chantier: nom, coordonnees: null, cree: false });
    if (req.body.apercu === true) {
      const { origine, auteur, le, ...coordonnees } = fiche;
      return res.json({ ok: true, chantier: nom, coordonnees, cree: false });
    }
    // Même écriture que /coordonnees-chantier (un nom peut contenir un point : pas de chemin « a.b »)
    coords[nom] = fiche;
    await a.Donnees.updateOne({ _id: a.doc._id }, { $set: { coordonneesChantiers: coords, updatedAt: new Date() } });
    res.json({ ok: true, chantier: nom, coordonnees: fiche, cree: true });
  } catch (err) {
    res.status(500).json({ ok: false, message: err.message });
  }
});

router.post("/ordre-mobile", async (req, res) => {
  try {
    const salarieId = req.body.salarieId;    // salarié cible
    const date      = (req.body.date || "").trim();
    const ordre     = Array.isArray(req.body.ordre) ? req.body.ordre.map(x => String(x)) : null;
    if (!salarieId || !/^\d{4}-\d{2}-\d{2}$/.test(date) || !ordre)
      return res.status(400).json({ ok: false, message: "Paramètres manquants ou invalides" });

    let clientId = null;
    const codeEmp = (req.body.codeEmploye || "").trim().toUpperCase();

    if (codeEmp) {
      // Contexte mobile : gérant authentifié par code employé
      const gerantId = req.body.gerantId;
      const Donnees = (await import("../models/donnees.js")).default;
      const _r = await resoudreEntrepriseParCode(Donnees, codeEmp);
      if (_r.err) return res.status(_r.err[0]).json({ message: _r.err[1] });
      const doc = _r.doc;
      if (!doc) return res.status(403).json({ ok: false, message: "Code employé invalide" });
      const gerant = (doc.salaries || []).find(s => String(s.id) === String(gerantId));
      if (!gerant || (!gerant.gerant && !gerant.administratif))
        return res.status(403).json({ ok: false, message: "Action réservée aux gérants et administratifs" });
      clientId = doc.clientId;
    } else {
      // Contexte licence (patron PC) : token Bearer
      const jwt = (await import("jsonwebtoken")).default;
      let token = req.headers.authorization?.split(" ")[1];
      if (!token && req.body._token) token = req.body._token;
      if (!token) return res.status(401).json({ ok: false, message: "Accès refusé : aucun token" });
      try {
        clientId = jwt.verify(token, process.env.JWT_SECRET).clientId;
      } catch {
        return res.status(400).json({ ok: false, message: "Token invalide ou expiré" });
      }
    }
    if (!clientId) return res.status(403).json({ ok: false, message: "Client introuvable" });

    let o = await OrdreMobile.findOne({ clientId });
    if (!o) o = new OrdreMobile({ clientId, ordres: {} });
    const ordres = o.ordres || {};
    ordres[String(salarieId) + "_" + date] = ordre;
    o.ordres = ordres;
    o.markModified("ordres");
    o.updatedAt = new Date();
    await o.save();

    res.json({ ok: true, ordres });
  } catch (err) {
    res.status(500).json({ ok: false, message: err.message });
  }
});

/* ═══════════════════════════════════════════════════════════════
   AGENDA DU DIRIGEANT (mobile, page agenda.html)
   ═══════════════════════════════════════════════════════════════
   Option activée sur la page Entreprise (entreprise.agendaDirigeant).
   Réservé au salarié marqué « gérant » ; auth par code employé + gerantId,
   comme les autres routes mobiles du gérant.

   Chaque rendez-vous est TOUJOURS envoyé au planning : une case par
   participant (Donnees.heures), écrite de façon CIBLÉE ($set / $unset sur
   heures.<clé>) pour ne jamais réécrire le reste du planning. La case porte
   agendaId : on la retrouve ainsi même après un déplacement dans le planning.

   RDV client : la case reçoit exclu + motifExclu « RDV client », le marquage
   déjà utilisé par le planning. Le temps reste payé (total du jour, paie)
   mais sort des heures productives, du prévisionnel et de la jauge, et les
   rapports le classent sous « RDV client », rattaché au chantier.
   ═══════════════════════════════════════════════════════════════ */
const NB_SLOTS_AGENDA = 60;                          // miroir de NB_SLOTS (planning.html)
const _RE_HEURE = /^([01]\d|2[0-3]):[0-5]\d$/;
/* Types d'un rendez-vous = motifs d'exclusion du planning (MOTIFS_EXCLU de planning.html) + « Autre ».
   client / sav / fournisseur : temps payé mais classé à part (exclu des heures productives,
   du prévisionnel et de la jauge), sous le motif correspondant dans les rapports.
   autre : compté normalement. « visite » et « chantier » (première version) valent « autre ». */
const TYPES_RDV = ["client", "sav", "fournisseur", "autre"];
const MOTIF_TYPE = { client: "RDV client", sav: "SAV", fournisseur: "Fournisseur" };
function _typeNormal(t) { return TYPES_RDV.includes(t) ? t : ((t === "visite" || t === "chantier") ? "autre" : "client"); }
/* Type d'agenda correspondant au motif d'exclusion d'une case du planning. */
function _typeDuMotif(e) {
  if (!e || !e.exclu) return "autre";
  const x = String(e.motifExclu || "SAV").trim().toLowerCase();
  if (x === "rdv client" || x === "visite client") return "client";   // « Visite client » = ancien libellé
  if (x === "fournisseur") return "fournisseur";
  if (x === "sav") return "sav";
  return "autre";
}

function _minutes(hhmm) { const [h, m] = String(hhmm).split(":").map(Number); return h * 60 + m; }

/* Durée prévue du planning : au quart d'heure le plus proche, entre 0,25 et 10 h
   (mêmes valeurs que la liste « temps prévu » de planning.html). */
function _dureePlanning(debut, fin) {
  const h = (_minutes(fin) - _minutes(debut)) / 60;
  return Math.min(10, Math.max(0.25, Math.round(h * 4) / 4));
}

/* Auth commune : entreprise par code employé, demandeur gérant, option active. */
async function _authAgenda(req) {
  const Donnees = (await import("../models/donnees.js")).default;
  const _r = await resoudreEntrepriseParCode(Donnees, req.body.codeEmploye);
  if (_r.err) return { err: _r.err };
  const doc = _r.doc;
  const ger = (doc.salaries || []).find(s => String(s.id) === String(req.body.gerantId));
  if (!ger) return { err: [401, "Demandeur inconnu"] };
  if (!ger.gerant) return { err: [403, "Agenda réservé au dirigeant"] };
  if (!(doc.entreprise && doc.entreprise.agendaDirigeant))
    return { err: [403, "L'agenda du dirigeant n'est pas activé (page Entreprise)"] };
  return { Donnees, doc, ger };
}

/* Clés du planning portant ce rendez-vous (toutes dates / tous salariés). */
function _clesDuRdv(heures, rdvId) {
  return Object.keys(heures || {}).filter(k => heures[k] && heures[k].agendaId === rdvId);
}

/* Case libre (ou « TEMPS NON AFFECTE », recalculé ensuite par le planning)
   d'un salarié à une date, en ignorant les clés déjà réservées. */
function _caseLibre(heures, salId, date, reservees) {
  const pre = String(salId) + date.replace(/-/g, "_") + "ch";
  for (let i = 1; i <= NB_SLOTS_AGENDA; i++) {
    const k = pre + i;
    if (reservees.has(k)) continue;
    const n = String((heures[k] && heures[k].chantier) || "").trim();
    if (!n || n.toUpperCase() === "TEMPS NON AFFECTE") return k;
  }
  return null;
}

/* Contenu de la case planning d'un rendez-vous. */
function _entreePlanning(rdv, ancienne) {
  const e = {
    chantier:  rdv.titre,
    heures:    _dureePlanning(rdv.debut, rdv.fin),
    rdv:       rdv.debut,
    rdvAuteur: "gerant",
    agendaId:  rdv.rdvId,
    agendaType: rdv.type
  };
  if (rdv.note) e.note = rdv.note;                         // note du jour → visible sur le mobile du salarié
  if (MOTIF_TYPE[rdv.type]) { e.exclu = true; e.motifExclu = MOTIF_TYPE[rdv.type]; }
  // Le délai de rappel propre au RDV posé depuis le planning est conservé ;
  // le rappel est re-déclenchable si l'heure ou la date a changé.
  if (ancienne) {
    if (ancienne.rdvDelai != null) e.rdvDelai = ancienne.rdvDelai;
    if (ancienne.rdvNotifie != null && ancienne.rdv === rdv.debut) e.rdvNotifie = ancienne.rdvNotifie;
  }
  return e;
}

/* Sépare « 18 avenue Bollée\n72000 Le Mans » en adresse / ville. */
function _decouperLieu(lieu) {
  const lignes = String(lieu || "").split(/\r?\n/).map(s => s.trim()).filter(Boolean);
  if (!lignes.length) return null;
  return { adresse: lignes[0].slice(0, 500), ville: lignes.slice(1).join(", ").slice(0, 200) };
}

function _rdvPublic(r) {
  return {
    id: r.rdvId, date: r.date, debut: r.debut, fin: r.fin, titre: r.titre, type: _typeNormal(r.type),
    lieu: r.lieu || "", tel: r.tel || "", salaries: r.salaries || [], note: r.note || ""
  };
}

/* ── Liste : rendez-vous + planning du gérant sur une période ──
   body : { codeEmploye, gerantId, du, au } (YYYY-MM-DD, 62 jours max) */
router.post("/agenda/liste", async (req, res) => {
  try {
    const a = await _authAgenda(req);
    if (a.err) return res.status(a.err[0]).json({ ok: false, message: a.err[1] });
    const du = String(req.body.du || ""), au = String(req.body.au || "");
    if (!_RE_DATE.test(du) || !_RE_DATE.test(au) || au < du)
      return res.status(400).json({ ok: false, message: "Période invalide" });
    if ((new Date(au) - new Date(du)) / 86400000 > 62)
      return res.status(400).json({ ok: false, message: "Période trop longue" });

    const gidL = String(a.ger.id);
    // Agenda du gérant : uniquement les RDV où il est participant (« Moi » coché).
    // Un RDV qu'il a programmé pour d'autres salariés seulement part à leur planning
    // et n'encombre pas son agenda (demande du 16/11 ; avant : tout RDV créé par lui).
    const rdvs = (await AgendaRdv.find({ clientId: a.doc.clientId, date: { $gte: du, $lte: au } })
      .sort({ date: 1, debut: 1 }).lean())
      .filter(r => (r.salaries || []).map(String).includes(gidL));

    // Planning du gérant (hors cases issues de l'agenda, déjà représentées par leur RDV)
    const heures = a.doc.heures || {};
    const gid = String(a.ger.id);
    const planning = [];
    for (const k of Object.keys(heures)) {
      const m = k.match(/^(.+?)(\d{4})_(\d{2})_(\d{2})ch(\d+)$/);
      if (!m || m[1] !== gid) continue;
      const date = `${m[2]}-${m[3]}-${m[4]}`;
      if (date < du || date > au) continue;
      const e = heures[k];
      const nom = String((e && e.chantier) || "").trim();
      if (!nom || e.agendaId || nom.toUpperCase() === "TEMPS NON AFFECTE" || nom.toLowerCase() === "absence") continue;
      planning.push({ cle: k, date, chantier: nom, heures: parseFloat(e.heures) || 0, rdv: e.rdv || "", rang: parseInt(m[5], 10),
                      motif: e.exclu ? String(e.motifExclu || "SAV") : "", note: String(e.note || ""), reservio: !!e.reservioUid });
    }
    planning.sort((x, y) => (x.date + String(x.rang).padStart(3, "0")).localeCompare(y.date + String(y.rang).padStart(3, "0")));

    // Chantiers AJOUTÉS par le gérant sur sa saisie mobile (hors planning) : réalisé,
    // affiché dans l'agenda à ses heures d'arrivée et de départ. Photos jamais remontées.
    const ajouts = [];
    try {
      const sid = String(a.ger.id), sidN = Number(sid);
      const ids = isNaN(sidN) ? [sid] : [sid, sidN];
      const sais = await Saisie.find(
        { clientId: a.doc.clientId, salarieId: { $in: ids }, date: { $gte: du, $lte: au } },
        { date: 1, "chantiers.nom": 1, "chantiers.heureArrivee": 1, "chantiers.heureDepart": 1, "chantiers.dureeMin": 1,
          "chantiers.isPrevisionnel": 1, "chantiers.occurrence": 1, "chantiers.note": 1 }
      ).lean();
      for (const sa of sais) for (const c of (sa.chantiers || [])) {
        if (c.isPrevisionnel || !String(c.nom || "").trim()) continue;
        ajouts.push({ date: sa.date, nom: String(c.nom).trim(), occ: parseInt(c.occurrence, 10) || 1,
                      arrivee: c.heureArrivee || "", depart: c.heureDepart || "", dureeMin: c.dureeMin || 0, note: c.note || "" });
      }
    } catch (_) { /* l'agenda reste utilisable même si la lecture des saisies échoue */ }

    res.json({ ok: true, rdvs: rdvs.map(_rdvPublic), planning, ajouts, coordonneesChantiers: a.doc.coordonneesChantiers || {} });
  } catch (err) {
    res.status(500).json({ ok: false, message: err.message });
  }
});

/* ── Créer ou modifier un rendez-vous (et sa présence au planning) ──
   body : { codeEmploye, gerantId, rdv: { id?, date, debut, fin, titre, type, lieu, salaries[], note } } */
router.post("/agenda/enregistrer", async (req, res) => {
  try {
    const a = await _authAgenda(req);
    if (a.err) return res.status(a.err[0]).json({ ok: false, message: a.err[1] });
    const { Donnees, doc } = a;
    const b = req.body.rdv || {};

    const rdv = {
      rdvId: String(b.id || "").trim(),
      date:  String(b.date || "").trim(),
      debut: String(b.debut || "").trim(),
      fin:   String(b.fin || "").trim(),
      titre: String(b.titre || "").replace(/\s+/g, " ").trim().toUpperCase().slice(0, 120),
      type:  _typeNormal(b.type),
      lieu:  String(b.lieu || "").trim().slice(0, 600),
      tel:   String(b.tel || "").replace(/[^\d+ .()-]/g, "").trim().slice(0, 40),
      note:  String(b.note || "").trim().slice(0, 2000),
      salaries: []
    };
    if (!rdv.titre) return res.status(400).json({ ok: false, message: "Le titre (nom du chantier) est obligatoire" });
    if (rdv.titre === "TEMPS NON AFFECTE" || rdv.titre === "ABSENCE")
      return res.status(400).json({ ok: false, message: "Ce nom est réservé par le planning" });
    if (!_RE_DATE.test(rdv.date)) return res.status(400).json({ ok: false, message: "Date invalide" });
    if (!_RE_HEURE.test(rdv.debut) || !_RE_HEURE.test(rdv.fin))
      return res.status(400).json({ ok: false, message: "Heure invalide" });
    if (_minutes(rdv.fin) <= _minutes(rdv.debut))
      return res.status(400).json({ ok: false, message: "L'heure de fin doit suivre l'heure de début" });

    // Participants : salariés existants uniquement, sans doublon
    const ids = new Set((doc.salaries || []).map(s => String(s.id)));
    const vus = new Set();
    for (const x of (Array.isArray(b.salaries) ? b.salaries : [])) {
      const id = String(x);
      if (ids.has(id) && !vus.has(id)) { vus.add(id); rdv.salaries.push(id); }
    }
    if (!rdv.salaries.length) return res.status(400).json({ ok: false, message: "Choisissez au moins une personne" });

    let existant = null;
    if (rdv.rdvId) {
      existant = await AgendaRdv.findOne({ clientId: doc.clientId, rdvId: rdv.rdvId });
      if (!existant) return res.status(404).json({ ok: false, message: "Rendez-vous introuvable (supprimé entre-temps ?)" });
    } else {
      rdv.rdvId = "ag" + Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
    }

    // ── Planning : on retire les anciennes cases du RDV puis on pose les nouvelles ──
    const heures = doc.heures || {};
    const anciennes = _clesDuRdv(heures, rdv.rdvId);
    const parSal = {};                                   // salId -> ancienne case (réutilisée si même date)
    for (const k of anciennes) {
      const m = k.match(/^(.+?)(\d{4})_(\d{2})_(\d{2})ch\d+$/);
      if (m && `${m[2]}-${m[3]}-${m[4]}` === rdv.date && !parSal[m[1]]) parSal[m[1]] = k;
    }
    const aEcrire = {}, reservees = new Set();
    const pleins = [];
    for (const sid of rdv.salaries) {
      let k = parSal[sid] || null;
      if (!k) k = _caseLibre(heures, sid, rdv.date, reservees);
      if (!k) { pleins.push(sid); continue; }
      reservees.add(k);
      aEcrire[k] = _entreePlanning(rdv, heures[k] && heures[k].agendaId === rdv.rdvId ? heures[k] : null);
    }
    if (pleins.length) {
      const noms = pleins.map(id => { const s = doc.salaries.find(x => String(x.id) === id); return s ? s.prenom : id; });
      return res.status(409).json({ ok: false, message: `Journée pleine au planning pour : ${noms.join(", ")}` });
    }
    const $set = { updatedAt: new Date() }, $unset = {};
    for (const k of Object.keys(aEcrire)) $set["heures." + k] = aEcrire[k];
    for (const k of anciennes) if (!aEcrire[k]) $unset["heures." + k] = "";

    // ── Coordonnées du chantier : créées depuis le lieu et le téléphone saisis,
    //    mises à jour s'ils ont changé (fixe et e-mail conservés). Le gérant y est
    //    habilité. Le salarié les retrouve sur la carte du chantier de sa saisie.
    const lieu = _decouperLieu(rdv.lieu);
    if (lieu || rdv.tel) {
      const coords = doc.coordonneesChantiers || {};
      const ex = coords[rdv.titre] || {};
      const nv = { ...ex };
      if (lieu) { nv.adresse = lieu.adresse; nv.ville = lieu.ville; }
      if (rdv.tel) nv.mobile = rdv.tel;
      if (nv.adresse !== ex.adresse || (nv.ville || "") !== (ex.ville || "") || (nv.mobile || "") !== (ex.mobile || "")) {
        coords[rdv.titre] = nv;
        $set.coordonneesChantiers = coords;
      }
    }

    const maj = { $set };
    if (Object.keys($unset).length) maj.$unset = $unset;
    await Donnees.updateOne({ _id: doc._id }, maj);

    const champs = {
      date: rdv.date, debut: rdv.debut, fin: rdv.fin, titre: rdv.titre, type: rdv.type,
      lieu: rdv.lieu, tel: rdv.tel, salaries: rdv.salaries, note: rdv.note, majLe: new Date()
    };
    let enr;
    if (existant) { Object.assign(existant, champs); enr = await existant.save(); }
    else enr = await AgendaRdv.create({ clientId: doc.clientId, rdvId: rdv.rdvId, gerantId: String(a.ger.id), ...champs });

    res.json({ ok: true, rdv: _rdvPublic(enr), cases: Object.keys(aEcrire) });
  } catch (err) {
    res.status(500).json({ ok: false, message: err.message });
  }
});

/* ── Déplacer une case du planning du gérant (glisser-déposer dans l'agenda) ──
   Change le jour et/ou l'heure de RDV d'un chantier posé sur la ligne du gérant.
   Autre jour : la case (heures, note, motif… tout l'objet) part dans une case libre
   de la ligne du gérant à la nouvelle date ; même jour : seule l'heure change.
   rdv vide = chantier sans heure. Écriture CIBLÉE heures.<clé>.
   Refusé : RDV de l'agenda (déplacé via /agenda/enregistrer), RDV Reservio.
   body : { codeEmploye, gerantId, cle, date (YYYY-MM-DD), rdv ("HH:MM" | "") } */
router.post("/agenda/case-deplacer", async (req, res) => {
  try {
    const a = await _authAgenda(req);
    if (a.err) return res.status(a.err[0]).json({ ok: false, message: a.err[1] });
    const cle = String(req.body.cle || "");
    const date = String(req.body.date || "");
    const rdv = String(req.body.rdv || "").trim();
    const m = cle.match(/^(.+?)(\d{4})_(\d{2})_(\d{2})ch(\d+)$/);
    if (!m || m[1] !== String(a.ger.id))
      return res.status(403).json({ ok: false, message: "Seules les cases de votre planning sont déplaçables ici" });
    if (!_RE_DATE.test(date)) return res.status(400).json({ ok: false, message: "Date invalide" });
    if (rdv && !_RE_HEURE.test(rdv)) return res.status(400).json({ ok: false, message: "Heure invalide" });
    const heures = a.doc.heures || {};
    const e = heures[cle];
    const nom = String((e && e.chantier) || "").trim();
    if (!nom || nom.toUpperCase() === "TEMPS NON AFFECTE")
      return res.status(409).json({ ok: false, perime: true, message: "Cette case a changé dans le planning entre-temps. Rafraîchissez l'agenda." });
    if (e.agendaId) return res.status(409).json({ ok: false, message: "Rendez-vous de l'agenda : déplacez le rendez-vous." });
    if (e.reservioUid) return res.status(403).json({ ok: false, message: "RDV Reservio : à déplacer dans Reservio." });

    const entree = { ...e };
    if (rdv) { entree.rdv = rdv; entree.rdvAuteur = "gerant"; }
    else { delete entree.rdv; delete entree.rdvAuteur; delete entree.rdvDelai; }
    const dateAv = `${m[2]}-${m[3]}-${m[4]}`;
    if (dateAv !== date || (e.rdv || "") !== rdv) delete entree.rdvNotifie;   // rappel re-déclenchable

    let cible = cle;
    const maj = { $set: { updatedAt: new Date() } };
    if (dateAv !== date) {
      cible = _caseLibre(heures, a.ger.id, date, new Set());
      if (!cible) return res.status(409).json({ ok: false, message: "Votre journée est pleine au planning ce jour-là." });
      maj.$unset = { ["heures." + cle]: "" };
    }
    maj.$set["heures." + cible] = entree;
    await a.Donnees.updateOne({ _id: a.doc._id }, maj);
    res.json({ ok: true, cle: cible, date, rdv });
  } catch (err) {
    res.status(500).json({ ok: false, message: err.message });
  }
});

/* ── Modifier une case du planning du gérant depuis l'agenda ──
   (chantier posé au planning, hors rendez-vous de l'agenda)
   Modifiables : heure de RDV, temps prévu, note du jour, lieu et téléphone
   (fiche chantier). Le nom du chantier se change dans le planning.
   Écriture CIBLÉE sur heures.<clé>.<champ> : le reste de la case et du planning
   n'est jamais réécrit. Refusé pour un RDV Reservio (il se verrouillerait).
   body : { codeEmploye, gerantId, cle, rdv ("HH:MM" | ""), heures, note, lieu, tel } */
router.post("/agenda/case", async (req, res) => {
  try {
    const a = await _authAgenda(req);
    if (a.err) return res.status(a.err[0]).json({ ok: false, message: a.err[1] });
    const cle = String(req.body.cle || "");
    const m = cle.match(/^(.+?)(\d{4})_(\d{2})_(\d{2})ch(\d+)$/);
    if (!m || m[1] !== String(a.ger.id))
      return res.status(403).json({ ok: false, message: "Seules les cases de votre planning sont modifiables ici" });
    const e = (a.doc.heures || {})[cle];
    const nom = String((e && e.chantier) || "").trim();
    if (!nom || nom.toUpperCase() === "TEMPS NON AFFECTE")
      return res.status(409).json({ ok: false, perime: true, message: "Cette case a changé dans le planning entre-temps. Rafraîchissez l'agenda." });
    if (e.agendaId) return res.status(409).json({ ok: false, message: "Ce chantier est un rendez-vous de l'agenda : modifiez le rendez-vous." });
    if (e.reservioUid) return res.status(403).json({ ok: false, message: "RDV Reservio : à modifier dans Reservio." });

    const rdv = String(req.body.rdv || "").trim();
    if (rdv && !_RE_HEURE.test(rdv)) return res.status(400).json({ ok: false, message: "Heure invalide" });
    const h = Math.round((parseFloat(String(req.body.heures).replace(",", ".")) || 0) * 4) / 4;
    if (h < 0 || h > 10) return res.status(400).json({ ok: false, message: "Temps prévu entre 0 et 10 h" });
    const note = String(req.body.note || "").trim().slice(0, 2000);

    const p = "heures." + cle + ".";
    const $set = { [p + "heures"]: h, updatedAt: new Date() }, $unset = {};
    if (rdv) {
      $set[p + "rdv"] = rdv; $set[p + "rdvAuteur"] = "gerant";
      if (rdv !== e.rdv) $unset[p + "rdvNotifie"] = "";          // nouvelle heure → rappel re-déclenchable
    } else if (e.rdv) {
      $unset[p + "rdv"] = ""; $unset[p + "rdvAuteur"] = ""; $unset[p + "rdvDelai"] = ""; $unset[p + "rdvNotifie"] = "";
    }
    if (note) $set[p + "note"] = note; else if (e.note) $unset[p + "note"] = "";

    // Fiche chantier : adresse / téléphone saisis (fixe et e-mail conservés)
    const lieu = _decouperLieu(req.body.lieu);
    const tel = String(req.body.tel || "").replace(/[^\d+ .()-]/g, "").trim().slice(0, 40);
    if (lieu || tel) {
      const titre = nom.toUpperCase();
      const coords = a.doc.coordonneesChantiers || {};
      const ex = coords[titre] || {};
      const nv = { ...ex };
      if (lieu) { nv.adresse = lieu.adresse; nv.ville = lieu.ville; }
      if (tel) nv.mobile = tel;
      if (nv.adresse !== ex.adresse || (nv.ville || "") !== (ex.ville || "") || (nv.mobile || "") !== (ex.mobile || "")) {
        coords[titre] = nv; $set.coordonneesChantiers = coords;
      }
    }
    const maj = { $set };
    if (Object.keys($unset).length) maj.$unset = $unset;
    await a.Donnees.updateOne({ _id: a.doc._id }, maj);
    res.json({ ok: true, cle, rdv, heures: h, note });
  } catch (err) {
    res.status(500).json({ ok: false, message: err.message });
  }
});

/* ── Reprise des RDV déjà posés dans le planning ──
   Crée dans l'agenda un rendez-vous pour chaque heure de RDV saisie au planning
   AVANT la mise en place de l'agenda, depuis 4 mois en arrière (RDV à venir
   compris). Les cases d'un même chantier, même jour, même heure chez plusieurs
   salariés deviennent UN rendez-vous avec plusieurs participants.
   SEULS les RDV affectés au gérant sont repris : un groupe n'est retenu que
   s'il contient une case sur la ligne d'un salarié « gérant » (les autres
   salariés du même RDV deviennent participants). Les RDV posés uniquement
   pour des techniciens restent dans le planning, hors agenda.
   Le planning n'est PAS modifié, sauf l'ajout du lien agendaId / agendaType
   sur les cases reprises (écriture ciblée heures.<clé>.agendaId).
   - type « RDV client » si la case porte le motif RDV client, sinon « Chantier »
   - fin = heure de RDV + temps prévu de la case (1 h si aucun)
   - cases déjà liées à l'agenda : ignorées (la reprise peut être relancée sans doublon)
   - RDV Reservio : ignorés (ils restent gérés par la synchronisation Reservio)
   Auth : code employé + gerantId (mobile) OU jeton licence (page Entreprise, PC).
   body : { mois? (1 à 12, défaut 4) } */
router.post("/agenda/reprendre", async (req, res) => {
  try {
    let Donnees, doc;
    if (req.body.codeEmploye) {
      const a = await _authAgenda(req);
      if (a.err) return res.status(a.err[0]).json({ ok: false, message: a.err[1] });
      ({ Donnees, doc } = a);
    } else {
      const jwt = (await import("jsonwebtoken")).default;
      let token = req.headers.authorization?.split(" ")[1];
      if (!token && req.body._token) token = req.body._token;
      if (!token) return res.status(401).json({ ok: false, message: "Accès refusé : aucun token" });
      let clientId;
      try { clientId = _U(jwt.verify(token, process.env.JWT_SECRET).clientId); }
      catch { return res.status(400).json({ ok: false, message: "Token invalide ou expiré" }); }
      Donnees = (await import("../models/donnees.js")).default;
      doc = (await entreprisesParClient(clientId)).find(d => _U(d.clientId) === clientId) || null;
      if (!doc) return res.status(403).json({ ok: false, message: "Entreprise introuvable" });
      if (!(doc.entreprise && doc.entreprise.agendaDirigeant))
        return res.status(403).json({ ok: false, message: "L'agenda du dirigeant n'est pas activé" });
    }
    const gerants = new Set((doc.salaries || []).filter(s => s.gerant).map(s => String(s.id)));

    const mois = Math.min(12, Math.max(1, parseInt(req.body.mois, 10) || 4));
    const dep = new Date(); dep.setMonth(dep.getMonth() - mois);
    const depuis = dep.getFullYear() + "-" + String(dep.getMonth() + 1).padStart(2, "0") + "-" + String(dep.getDate()).padStart(2, "0");

    const heures = doc.heures || {};
    const ids = new Set((doc.salaries || []).map(s => String(s.id)));
    const groupes = new Map();          // "date|TITRE|HH:MM" -> { date, titre, debut, cles[], sal[], hMax, client, note }
    let reservio = 0, dejaLies = 0;
    for (const k of Object.keys(heures)) {
      const m = k.match(/^(.+?)(\d{4})_(\d{2})_(\d{2})ch\d+$/);
      if (!m) continue;
      const e = heures[k];
      if (!e || !e.rdv) continue;
      const date = `${m[2]}-${m[3]}-${m[4]}`;
      if (date < depuis || !ids.has(m[1])) continue;
      const titre = String(e.chantier || "").replace(/\s+/g, " ").trim().toUpperCase().slice(0, 120);
      if (!titre || titre === "TEMPS NON AFFECTE" || titre === "ABSENCE") continue;
      if (e.agendaId) { dejaLies++; continue; }
      if (e.reservioUid) { reservio++; continue; }
      const hm = String(e.rdv).trim().match(/^(\d{1,2})[:hH](\d{2})/);
      if (!hm || +hm[1] > 23 || +hm[2] > 59) continue;
      const debut = String(+hm[1]).padStart(2, "0") + ":" + hm[2];
      if (_minutes(debut) > 23 * 60 + 50) continue;
      const cle = `${date}|${titre}|${debut}`;
      let g = groupes.get(cle);
      if (!g) { g = { date, titre, debut, cles: [], sal: [], hMax: 0, type: "autre", note: "" }; groupes.set(cle, g); }
      g.cles.push(k);
      if (!g.sal.includes(m[1])) g.sal.push(m[1]);
      g.hMax = Math.max(g.hMax, parseFloat(e.heures) || 0);
      if (g.type === "autre") g.type = _typeDuMotif(e);
      if (!g.note && e.note) g.note = String(e.note).trim().slice(0, 2000);
    }

    const coords = doc.coordonneesChantiers || {};
    const aCreer = [], $set = {};
    let n = 0, nbCases = 0;
    let horsGerant = 0;
    for (const g of groupes.values()) {
      const gerantId = g.sal.find(id => gerants.has(id));
      if (!gerantId) { horsGerant += g.cles.length; continue; }   // RDV de techniciens seuls : non repris
      const rdvId = "ag" + Date.now().toString(36) + (n++).toString(36) + Math.random().toString(36).slice(2, 6);
      const deb = _minutes(g.debut);
      const fin = Math.min(23 * 60 + 55, deb + (g.hMax > 0 ? Math.round(g.hMax * 60 / 5) * 5 : 60));
      const c = coords[g.titre];
      const lieu = c ? [c.adresse, c.ville].map(x => String(x || "").trim()).filter(Boolean).join("\n") : "";
      const type = g.type;
      aCreer.push({
        clientId: doc.clientId, rdvId, gerantId, date: g.date, debut: g.debut,
        fin: String(Math.floor(fin / 60)).padStart(2, "0") + ":" + String(fin % 60).padStart(2, "0"),
        titre: g.titre, type, lieu, tel: c ? String(c.mobile || c.fixe || "").slice(0, 40) : "", salaries: g.sal, note: g.note, creeLe: new Date(), majLe: new Date()
      });
      for (const k of g.cles) { $set[`heures.${k}.agendaId`] = rdvId; $set[`heures.${k}.agendaType`] = type; nbCases++; }
    }

    if (aCreer.length) {
      await AgendaRdv.insertMany(aCreer);
      try {
        $set.updatedAt = new Date();
        await Donnees.updateOne({ _id: doc._id }, { $set });
      } catch (e) {
        // Le planning n'a pas pu être lié : on retire les rendez-vous créés (pas de doublon à la relance)
        await AgendaRdv.deleteMany({ clientId: doc.clientId, rdvId: { $in: aCreer.map(r => r.rdvId) } });
        throw e;
      }
    }
    res.json({ ok: true, depuis, crees: aCreer.length, cases: nbCases, horsGerant, dejaLies, reservio });
  } catch (err) {
    res.status(500).json({ ok: false, message: err.message });
  }
});

/* ── Supprimer un rendez-vous (et ses cases au planning) ──
   body : { codeEmploye, gerantId, id } */
router.post("/agenda/supprimer", async (req, res) => {
  try {
    const a = await _authAgenda(req);
    if (a.err) return res.status(a.err[0]).json({ ok: false, message: a.err[1] });
    const id = String(req.body.id || "").trim();
    if (!id) return res.status(400).json({ ok: false, message: "Paramètres manquants" });

    const cles = _clesDuRdv(a.doc.heures || {}, id);
    if (cles.length) {
      const $unset = {};
      cles.forEach(k => { $unset["heures." + k] = ""; });
      await a.Donnees.updateOne({ _id: a.doc._id }, { $unset, $set: { updatedAt: new Date() } });
    }
    await AgendaRdv.deleteOne({ clientId: a.doc.clientId, rdvId: id });
    res.json({ ok: true, casesRetirees: cles.length });
  } catch (err) {
    res.status(500).json({ ok: false, message: err.message });
  }
});

/* ── Authentification salarié par PIN ── */
router.post("/auth", verifyToken, async (req, res) => {
  try {
    const { salarieId, pin } = req.body;
    const Donnees = (await import("../models/donnees.js")).default;
    const doc = await Donnees.findOne({ clientId: req.user.clientId });
    if (!doc) return res.status(404).json({ ok: false, message: "Données introuvables" });

    const sal = (doc.salaries || []).find(s => s.id == salarieId);
    if (!sal) return res.status(404).json({ ok: false, message: "Salarié introuvable" });
    if (!sal.pin || sal.pin !== pin)
      return res.status(401).json({ ok: false, message: "Code PIN incorrect" });

    res.json({ ok: true, salarieId: sal.id, nom: `${sal.prenom} ${sal.nom}` });
  } catch (err) {
    res.status(500).json({ ok: false, message: err.message });
  }
});

/* ── Envoyer une saisie journalière ── */
router.post("/", verifyToken, async (req, res) => {
  try {
    const clientId  = req.user.clientId;
    const { salarieId, salarieNom, date, chantiers, totalMin } = req.body;

    const saisie = await Saisie.findOneAndUpdate(
      { clientId, salarieId, date },
      { clientId, salarieId, salarieNom, date, chantiers, totalMin, updatedAt: new Date() },
      { upsert: true, new: true }
    );
    res.json({ ok: true, saisie });
  } catch (err) {
    res.status(500).json({ ok: false, message: err.message });
  }
});

/* ── Liste des mois (YYYY-MM) ayant au moins une saisie pour ce client.
   ⚠ DOIT être déclarée AVANT /:mois (sinon Express matchera /:mois avec mois="mois-list") */
router.get("/mois-list", verifyToken, async (req, res) => {
  try {
    const saisies = await Saisie.find({ clientId: req.user.clientId }, "date").lean();
    const mois = new Set();
    saisies.forEach(s => {
      if (typeof s.date === 'string' && s.date.length >= 7) {
        mois.add(s.date.substring(0, 7));  // 'YYYY-MM'
      }
    });
    res.json({ ok: true, mois: [...mois].sort() });
  } catch (err) {
    res.status(500).json({ ok: false, message: err.message });
  }
});

/* ── Carnet de chantier (gérant), lecture côté PC (token licence) ──
   notesChantiers n'était jusqu'ici renvoyé que par les routes mobiles
   (code employé) : /connect et /equipe-mois. Cette route l'expose aussi
   au token licence, pour un usage PC (fiche chantier imprimable).
   ⚠ Déclarée avant /:mois pour la même raison que /mois-list ci-dessus. */
router.get("/notes-chantiers", verifyToken, async (req, res) => {
  try {
    const clientId = req.user.clientId;
    const Donnees = (await import("../models/donnees.js")).default;
    const doc = await Donnees.findOne({ clientId });
    if (!doc) return res.status(404).json({ ok: false, message: "Entreprise introuvable" });
    res.json({ ok: true, notesChantiers: doc.notesChantiers || {} });
  } catch (err) {
    res.status(500).json({ ok: false, message: err.message });
  }
});

/* ── Agrégats d'une année, pour le tableau de bord ──
   GET /api/saisies/agrege/:annee
   → { ok, annee, mois: { "2026-07": { heures, interventions, trajets,
                                       deplacementMin, parChantier,
                                       realParChantier } } }
   parChantier     : temps sur chantier seul (historique) ;
   realParChantier : même lecture que la page Rapports, à comparer au devis :
                     temps sur chantier + déplacement, hors créneaux « exclu du calcul »
                     du planning (SAV, fournisseur, RDV client…) ;
   exclusParMotif  : { motif: heures } réalisées exclues, déplacement compris.

   Raison d'être : le tableau de bord a besoin des DURÉES de douze mois, pas
   du contenu des saisies. Or « GET /:mois » renvoie les documents complets,
   PHOTOS COMPRISES (plusieurs centaines de kilo-octets chacune) : douze
   appels représentaient des dizaines de mégaoctets pour n'utiliser que des
   sommes. La projection ci-dessous ne remonte que quatre champs, les photos
   et les notes ne quittent donc jamais la base.

   ⚠ CETTE ROUTE DOIT RESTER DÉCLARÉE AVANT « /:mois » : Express teste les
   routes dans l'ordre, et « /agrege/2026 » correspondrait sinon à « /:mois »
   avec mois="agrege". */
router.get("/agrege/:annee", verifyToken, async (req, res) => {
  try {
    const clientId = req.user.clientId;
    const annee = String(req.params.annee || "").trim();
    if (!/^\d{4}$/.test(annee))
      return res.status(400).json({ ok: false, message: "année invalide" });

    const saisies = await lireHeures(clientId, annee + "-01", annee + "-12");

    // Temps exclus : même règle que les pages (assets/exclusions.js)
    const Donnees = (await import("../models/donnees.js")).default;
    const doc = await Donnees.findOne({ clientId }, { heures: 1, previsionnel: 1, coordonneesChantiers: 1, "entreprise.motifsExclus": 1 }).lean();
    const regle = globalThis.Exclusions.creer({
      heures: doc && doc.heures, previsionnel: doc && doc.previsionnel, coordonnees: doc && doc.coordonneesChantiers,
      motifs: doc && doc.entreprise && doc.entreprise.motifsExclus });

    const mois = {};
    for (const s of saisies) {
      if (typeof s.date !== "string" || s.date.length < 7) continue;
      const ym = s.date.substring(0, 7);
      if (!mois[ym]) mois[ym] = { heures: 0, interventions: 0, trajets: 0, deplacementMin: 0, parChantier: {}, realParChantier: {}, exclusParMotif: {} };
      const m = mois[ym];
      for (const c of (s.chantiers || [])) {
        const nom = String(c.nom || "").trim().toUpperCase();
        if (!nom) continue;
        const h = (Number(c.dureeMin) || 0) / 60;
        const d = Number(c.deplacement) || 0;
        m.interventions += 1;
        m.heures += h;
        m.deplacementMin += d;
        if (d > 0) m.trajets += 1;
        m.parChantier[nom] = (m.parChantier[nom] || 0) + h;
        const motif = regle.realise(s.salarieId, s.date, nom, c);
        if (motif) m.exclusParMotif[motif] = (m.exclusParMotif[motif] || 0) + h + d / 60;
        else m.realParChantier[nom] = (m.realParChantier[nom] || 0) + h + d / 60;
      }
    }
    /* Arrondi au centième : évite de transporter des flottants à quinze décimales. */
    const r2 = (v) => Math.round(v * 100) / 100;
    for (const ym of Object.keys(mois)) {
      mois[ym].heures = r2(mois[ym].heures);
      for (const n of Object.keys(mois[ym].parChantier)) mois[ym].parChantier[n] = r2(mois[ym].parChantier[n]);
      for (const n of Object.keys(mois[ym].exclusParMotif)) mois[ym].exclusParMotif[n] = r2(mois[ym].exclusParMotif[n]);
      for (const n of Object.keys(mois[ym].realParChantier)) mois[ym].realParChantier[n] = r2(mois[ym].realParChantier[n]);
    }
    res.json({ ok: true, annee, mois });
  } catch (err) {
    res.status(500).json({ ok: false, message: err.message });
  }
});

/* ── Heures réalisées de plusieurs mois, en un seul appel (Prévisionnel) ──
   GET /api/saisies/heures?de=2025-11&a=2027-02
   Seulement ce qui sert aux calculs : salarié, date, chantier, durées, exclusion. Ni photos, ni notes.
   ⚠ Déclarée avant « /:mois », comme les routes ci-dessus. */
router.get("/heures", verifyToken, async (req, res) => {
  try {
    const de = String(req.query.de || ""), a = String(req.query.a || "");
    if (!/^\d{4}-\d{2}$/.test(de) || !/^\d{4}-\d{2}$/.test(a)) return res.status(400).json({ ok: false, message: "période invalide" });
    const mesures = {};
    const saisies = (await lireHeures(req.user.clientId, de, a, mesures)).map(({ maj, ...s }) => s);
    // Mesures en en-tête, hors du contenu : un contenu inchangé donne la même empreinte (ETag), et le
    // navigateur reprend sa copie au lieu de tout retélécharger (réponse 304).
    res.set("X-Mesures", JSON.stringify(mesures));
    res.set("Cache-Control", "private, no-cache");      // copie gardée, mais toujours vérifiée auprès du serveur
    res.json({ ok: true, saisies });
  } catch (err) {
    res.status(500).json({ ok: false, message: err.message });
  }
});

/* ── Minutes réalisées par mois et par chantier, tous mois confondus (infobulle du Prévisionnel) ──
   → { ok, mois: { "2026-07": { "NOM CHANTIER": minutes } } } */
router.get("/heures-par-chantier", verifyToken, async (req, res) => {
  try {
    const mois = {};
    (await lireHeures(req.user.clientId, "0000-00", "9999-99")).forEach(s => (s.chantiers || []).forEach(c => {
      const nom = String(c.nom || "").trim().toUpperCase(), ym = String(s.date || "").slice(0, 7);
      if (!nom || ym.length < 7) return;
      const m = mois[ym] || (mois[ym] = {});
      m[nom] = (m[nom] || 0) + (Number(c.dureeMin) || 0);
    }));
    res.json({ ok: true, mois });
  } catch (err) {
    res.status(500).json({ ok: false, message: err.message });
  }
});

/* ── Récupérer les saisies d'un mois ──
   Option « ?sansPhotos=1 » : les photos des notes ne quittent pas la base (projection).
   Utilisée par le Bordereau (bev.html), qui n'en a pas besoin : 12 Mo → quelques dizaines
   de Ko pour un mois chargé. Sans l'option, réponse inchangée pour les autres pages. */
router.get("/:mois", verifyToken, async (req, res) => {
  try {
    const clientId = req.user.clientId;
    const mois     = req.params.mois; // "YYYY-MM"
    const sansPhotos = req.query.sansPhotos === "1";
    const [saisies, ordreMobile] = await Promise.all([
      sansPhotos ? lireMoisSansPhotos(clientId, mois)
        : Saisie.find({ clientId, date: { $regex: `^${mois}` } }).sort({ date: 1, salarieNom: 1 }),
      getOrdresMobile(clientId)
    ]);
    if (sansPhotos) res.set("Cache-Control", "private, no-cache");   // copie gardée par le navigateur, toujours vérifiée (304 si inchangée)
    res.json({ ok: true, saisies, ordreMobile });
  } catch (err) {
    res.status(500).json({ ok: false, message: err.message });
  }
});

/* ── Récupérer les saisies d'un salarié pour un mois ── */
router.get("/:mois/:salarieId", verifyToken, async (req, res) => {
  try {
    const clientId  = req.user.clientId;
    const { mois, salarieId } = req.params;
    const saisies = await Saisie.find({
      clientId, salarieId: parseInt(salarieId),
      date: { $regex: `^${mois}` }
    }).sort({ date: 1 });
    res.json({ ok: true, saisies });
  } catch (err) {
    res.status(500).json({ ok: false, message: err.message });
  }
});

/* ── Valider une saisie (responsable) ── */
router.patch("/:id/valider", verifyToken, async (req, res) => {
  try {
    const saisie = await Saisie.findByIdAndUpdate(
      req.params.id,
      { statut: "validee" },
      { new: true }
    );
    if (!saisie) return res.status(404).json({ ok: false });
    res.json({ ok: true, saisie });
  } catch (err) {
    res.status(500).json({ ok: false, message: err.message });
  }
});

/* ── Modifier un chantier d'une saisie (patron uniquement) ── */
router.patch("/:id/chantier/:idx", verifyToken, async (req, res) => {
  try {
    const saisie = await Saisie.findById(req.params.id);
    if (!saisie) return res.status(404).json({ ok: false, message: "Saisie introuvable" });
    if (saisie.clientId !== req.user.clientId)
      return res.status(403).json({ ok: false, message: "Accès refusé" });

    const idx = parseInt(req.params.idx);
    if (isNaN(idx) || idx < 0 || idx >= saisie.chantiers.length)
      return res.status(400).json({ ok: false, message: "Index chantier invalide" });

    const c = saisie.chantiers[idx];
    const body = req.body || {};
    if (body.nom != null)          c.nom          = String(body.nom).trim();
    if (body.heureArrivee != null) c.heureArrivee = String(body.heureArrivee);
    if (body.heureDepart != null)  c.heureDepart  = String(body.heureDepart);
    if (body.deplacement != null)  c.deplacement  = parseInt(body.deplacement) || 0;
    if (body.pause != null)        c.pause        = parseInt(body.pause) || 0;

    // Recalculer dureeMin (pause déduite) si les heures changent
    if (c.heureArrivee && c.heureDepart) {
      const [h1, m1] = c.heureArrivee.split(':').map(Number);
      const [h2, m2] = c.heureDepart.split(':').map(Number);
      c.dureeMin = Math.max(0, (h2 * 60 + m2) - (h1 * 60 + m1) - (c.pause || 0));
    } else {
      c.dureeMin = 0;
    }

    // Recalculer totalMin de la saisie
    saisie.totalMin = saisie.chantiers.reduce((sum, x) => sum + (x.dureeMin || 0) + (x.deplacement || 0), 0);
    saisie.updatedAt = new Date();
    await saisie.save();
    res.json({ ok: true, saisie });
  } catch (err) {
    res.status(500).json({ ok: false, message: err.message });
  }
});

/* ── Supprimer un chantier d'une saisie (patron uniquement).
   Si c'est le dernier chantier, supprime toute la saisie. ── */
router.delete("/:id/chantier/:idx", verifyToken, async (req, res) => {
  try {
    const saisie = await Saisie.findById(req.params.id);
    if (!saisie) return res.status(404).json({ ok: false, message: "Saisie introuvable" });
    if (saisie.clientId !== req.user.clientId)
      return res.status(403).json({ ok: false, message: "Accès refusé" });

    const idx = parseInt(req.params.idx);
    if (isNaN(idx) || idx < 0 || idx >= saisie.chantiers.length)
      return res.status(400).json({ ok: false, message: "Index chantier invalide" });

    saisie.chantiers.splice(idx, 1);

    if (saisie.chantiers.length === 0) {
      // Plus aucun chantier : on supprime la saisie complète
      await saisie.deleteOne();
      return res.json({ ok: true, supprimee: true });
    }

    // Recalculer totalMin
    saisie.totalMin = saisie.chantiers.reduce((sum, x) => sum + (x.dureeMin || 0) + (x.deplacement || 0), 0);
    saisie.updatedAt = new Date();
    await saisie.save();
    res.json({ ok: true, saisie });
  } catch (err) {
    res.status(500).json({ ok: false, message: err.message });
  }
});

// Marquer / démarquer une note comme « réalisée »
router.post("/note-statut", verifyToken, async (req, res) => {
  try {
    const clientId  = req.user.clientId;
    const { date, chantier } = req.body;
    const salarieId = Number(req.body.salarieId);
    const faite = !!req.body.faite;
    if (!date || !chantier || !salarieId)
      return res.status(400).json({ ok: false, message: "Paramètres manquants" });
    const saisie = await Saisie.findOne({ clientId, salarieId, date });
    if (!saisie) return res.status(404).json({ ok: false, message: "Saisie introuvable" });
    const c = (saisie.chantiers || []).find(x => x.nom === chantier);
    if (!c) return res.status(404).json({ ok: false, message: "Chantier introuvable" });
    c.noteFaite = faite;
    saisie.markModified("chantiers");
    await saisie.save();
    res.json({ ok: true });
  } catch (err) {
    res.status(500).json({ ok: false, message: err.message });
  }
});

// Supprimer une note : vide le texte + photos, conserve les heures du chantier
router.post("/note-supprimer", verifyToken, async (req, res) => {
  try {
    const clientId  = req.user.clientId;
    const { date, chantier } = req.body;
    const salarieId = Number(req.body.salarieId);
    if (!date || !chantier || !salarieId)
      return res.status(400).json({ ok: false, message: "Paramètres manquants" });
    const saisie = await Saisie.findOne({ clientId, salarieId, date });
    if (!saisie) return res.status(404).json({ ok: false, message: "Saisie introuvable" });
    const c = (saisie.chantiers || []).find(x => x.nom === chantier);
    if (!c) return res.status(404).json({ ok: false, message: "Chantier introuvable" });
    c.note = "";
    c.photos = [];
    c.noteFaite = false;
    saisie.markModified("chantiers");
    await saisie.save();
    res.json({ ok: true });
  } catch (err) {
    res.status(500).json({ ok: false, message: err.message });
  }
});

// Éditer le texte et/ou les photos d'une note (existante ou à créer sur une
// intervention qui n'en avait pas encore) : remplace intégralement note+photos.
router.post("/note-modifier", verifyToken, async (req, res) => {
  try {
    const clientId  = req.user.clientId;
    const { date, chantier } = req.body;
    const salarieId = Number(req.body.salarieId);
    const note = typeof req.body.note === 'string' ? req.body.note : '';
    const photos = Array.isArray(req.body.photos)
      ? req.body.photos.filter(p => typeof p === 'string' && p.startsWith('data:image/'))
      : [];
    if (!date || !chantier || !salarieId)
      return res.status(400).json({ ok: false, message: "Paramètres manquants" });
    const saisie = await Saisie.findOne({ clientId, salarieId, date });
    if (!saisie) return res.status(404).json({ ok: false, message: "Saisie introuvable" });
    const c = (saisie.chantiers || []).find(x => x.nom === chantier);
    if (!c) return res.status(404).json({ ok: false, message: "Chantier introuvable" });
    c.note = note;
    c.photos = photos;
    saisie.markModified("chantiers");
    await saisie.save();
    res.json({ ok: true });
  } catch (err) {
    res.status(500).json({ ok: false, message: err.message });
  }
});

/* ── Ajouter un chantier à une saisie EXISTANTE (patron, depuis le PC) ── */
router.post("/:id/chantier", verifyToken, async (req, res) => {
  try {
    const saisie = await Saisie.findById(req.params.id);
    if (!saisie) return res.status(404).json({ ok: false, message: "Saisie introuvable" });
    if (saisie.clientId !== req.user.clientId)
      return res.status(403).json({ ok: false, message: "Accès refusé" });

    const body = req.body || {};
    const nom = String(body.nom || '').trim();
    if (!nom) return res.status(400).json({ ok: false, message: "Le nom du chantier est obligatoire" });

    const c = {
      nom,
      heureArrivee: body.heureArrivee ? String(body.heureArrivee) : '',
      heureDepart:  body.heureDepart  ? String(body.heureDepart)  : '',
      deplacement:  parseInt(body.deplacement) || 0,
      pause:        parseInt(body.pause) || 0,
      dureeMin: 0
    };
    if (c.heureArrivee && c.heureDepart) {
      const [h1, m1] = c.heureArrivee.split(':').map(Number);
      const [h2, m2] = c.heureDepart.split(':').map(Number);
      c.dureeMin = Math.max(0, (h2 * 60 + m2) - (h1 * 60 + m1) - (c.pause || 0));
    }

    saisie.chantiers.push(c);
    saisie.totalMin = saisie.chantiers.reduce((sum, x) => sum + (x.dureeMin || 0) + (x.deplacement || 0), 0);
    saisie.updatedAt = new Date();
    await saisie.save();
    res.json({ ok: true, saisie });
  } catch (err) {
    res.status(500).json({ ok: false, message: err.message });
  }
});

/* ── Créer une intervention depuis le PC pour un salarié/jour qui n'a AUCUNE saisie ce jour-là ──
   (patron uniquement). Si une saisie existe déjà pour ce salarié+date, le chantier y est simplement
   ajouté au lieu d'en créer une seconde. */
router.post("/nouvelle-pc", verifyToken, async (req, res) => {
  try {
    const clientId = req.user.clientId;
    const body = req.body || {};
    const { date, salarieNom } = body;
    const salarieId = Number(body.salarieId);
    const nom = String(body.nom || '').trim();
    if (!date || !salarieId) return res.status(400).json({ ok: false, message: "Date et salarié obligatoires" });
    if (!nom) return res.status(400).json({ ok: false, message: "Le nom du chantier est obligatoire" });

    const c = {
      nom,
      heureArrivee: body.heureArrivee ? String(body.heureArrivee) : '',
      heureDepart:  body.heureDepart  ? String(body.heureDepart)  : '',
      deplacement:  parseInt(body.deplacement) || 0,
      pause:        parseInt(body.pause) || 0,
      dureeMin: 0
    };
    if (c.heureArrivee && c.heureDepart) {
      const [h1, m1] = c.heureArrivee.split(':').map(Number);
      const [h2, m2] = c.heureDepart.split(':').map(Number);
      c.dureeMin = Math.max(0, (h2 * 60 + m2) - (h1 * 60 + m1) - (c.pause || 0));
    } else if (body.dureeMin != null && body.dureeMin !== '') {
      // Saisie du réalisé au PC (page saisie-realise.html, garagiste) : total direct, sans heures d'arrivée/départ
      c.dureeMin = Math.max(0, Math.min(24 * 60, Math.round(Number(body.dureeMin) || 0)));
    }

    let saisie = await Saisie.findOne({ clientId, salarieId, date });
    if (saisie) {
      saisie.chantiers.push(c);
    } else {
      saisie = new Saisie({ clientId, salarieId, salarieNom: salarieNom || '', date, chantiers: [c] });
    }
    saisie.totalMin = saisie.chantiers.reduce((sum, x) => sum + (x.dureeMin || 0) + (x.deplacement || 0), 0);
    saisie.updatedAt = new Date();
    await saisie.save();
    res.json({ ok: true, saisie });
  } catch (err) {
    res.status(500).json({ ok: false, message: err.message });
  }
});

export default router;
