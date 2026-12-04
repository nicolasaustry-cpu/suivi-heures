import express from "express";
import jwt from "jsonwebtoken";
import { verifyToken } from "../middleware/authMiddleware.js";
import Licence from "../models/licence.js";
import Donnees from "../models/donnees.js";
import Prescripteur from "../models/prescripteur.js";
import { envoyerMailInvitationPrescripteur } from "../services/mail.js";

const router = express.Router();

// Réserve l'accès au rôle "prescripteur"
function verifyPresc(req, res, next) {
  if (req.user?.role !== "prescripteur")
    return res.status(403).json({ message: "Accès réservé aux prescripteurs" });
  next();
}

// ── Lister UNIQUEMENT les clients rattachés à ce prescripteur ──
router.get("/licences", verifyToken, verifyPresc, async (req, res) => {
  try {
    const presId = (req.user.presId || "").toUpperCase();
    /* Projection : on ne renvoie QUE les champs affichés par la console.
       Sans elle, le document entier partait dans le navigateur du
       prescripteur — dont le champ `notes`, qui contient les remarques
       internes sur le client. Les colonnes masquées de la console le sont
       par une simple règle CSS : elles n'ont jamais protégé la donnée.
       Sont aussi écartés `logoPartenaire` (une image en base64 par ligne,
       inutile ici et lourde) et `marquePartenaire`. */
    const CHAMPS = "codeClient nomClient email origine statut type actif dateExpiration datePaiement";
    const licences = await Licence.find({ prescripteur: presId }, CHAMPS).sort({ dateActivation: -1 });

    /* Nombre de salariés, comme la console admin : c'est la longueur du
       tableau `salaries` des données du client, et non un champ de la licence.
       Sans cet enrichissement la colonne affichait 0 pour tout le monde.
       À la différence de la route admin, on ne charge QUE les clients de ce
       prescripteur. La comparaison est insensible à la casse : les documents
       Donnees n'ont pas tous leur clientId en majuscules. */
    const codes = licences.map(l => l.codeClient).filter(Boolean);
    const motifs = codes.map(c => new RegExp("^" + c.replace(/[.*+?^${}()|[\]\\]/g, "\\$&") + "$", "i"));
    const donnees = motifs.length
      ? await Donnees.find({ clientId: { $in: motifs } }, { clientId: 1, salaries: 1 })
      : [];
    const nbParClient = {};
    donnees.forEach(d => {
      nbParClient[(d.clientId || "").toUpperCase()] = Array.isArray(d.salaries) ? d.salaries.length : 0;
    });
    const out = licences.map(l => {
      const o = l.toObject();
      o.nbSalaries = nbParClient[(l.codeClient || "").toUpperCase()] || 0;
      return o;
    });

    /* Lien d'inscription personnel du prescripteur : calculé à la volée à
       partir de son identifiant (rien n'est stocké), donc disponible pour
       tous les prescripteurs, y compris ceux créés avant cette évolution. */
    const base = (process.env.APP_URL || "https://suivi-heures.volitis.net").replace(/\/+$/, "");
    const lien = presId ? `${base}/essai?p=${encodeURIComponent(presId)}` : "";

    res.json({ ok: true, licences: out, nom: req.user.nom || "", lien });
  } catch (err) {
    res.status(500).json({ ok: false, message: err.message });
  }
});

// ── Démarrer la consultation d'un client (lecture seule) ──
// Vérifie côté serveur que le client appartient bien à ce prescripteur,
// puis délivre un jeton client de consultation.
router.post("/consulter", verifyToken, verifyPresc, async (req, res) => {
  try {
    const presId = (req.user.presId || "").toUpperCase();
    const code   = (req.body.code || "").trim().toUpperCase();
    if (!code) return res.status(400).json({ ok: false, message: "Code manquant" });

    const licence = await Licence.findOne({ codeClient: code });
    if (!licence) return res.status(404).json({ ok: false, message: "Client inconnu" });
    if ((licence.prescripteur || "").toUpperCase() !== presId)
      return res.status(403).json({ ok: false, message: "Ce client ne vous est pas rattaché" });

    const token = jwt.sign(
      { clientId: code, nomClient: licence.nomClient, role: "client", type: licence.type, lectureSeule: true },
      process.env.JWT_SECRET,
      { expiresIn: "8h" }
    );
    res.json({ ok: true, token, clientId: code, nomClient: licence.nomClient, type: licence.type });
  } catch (err) {
    res.status(500).json({ ok: false, message: err.message });
  }
});

// ── Inviter un client : envoie par mail le lien d'inscription du prescripteur ──
// Le prescripteur ne manipule jamais le lien : il saisit l'e-mail du client,
// Suiv'Heures envoie l'invitation (bouton « Démarrer mon essai gratuit »).
const _invitations = new Map();   // anti-abus : presId → horodatages de l'heure écoulée
const MAX_INVITATIONS_HEURE = 30;

router.post("/inviter", verifyToken, verifyPresc, async (req, res) => {
  try {
    const presId  = (req.user.presId || "").toUpperCase();
    const email   = String(req.body.email || "").trim().toLowerCase();
    const nomEnt  = String(req.body.entreprise || "").trim().slice(0, 120);
    const message = String(req.body.message || "").trim().slice(0, 1000);

    if (!presId) return res.status(400).json({ ok: false, message: "Prescripteur inconnu" });
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email))
      return res.status(400).json({ ok: false, message: "Adresse e-mail invalide" });

    const maintenant = Date.now();
    const recentes = (_invitations.get(presId) || []).filter(t => maintenant - t < 3600 * 1000);
    if (recentes.length >= MAX_INVITATIONS_HEURE)
      return res.status(429).json({ ok: false, message: "Trop d'invitations envoyées en une heure, réessayez plus tard." });

    const presc = await Prescripteur.findOne({ identifiant: presId });
    if (!presc || presc.actif === false)
      return res.status(403).json({ ok: false, message: "Compte prescripteur inactif" });

    const base = (process.env.APP_URL || "https://suivi-heures.volitis.net").replace(/\/+$/, "");
    const lien = `${base}/essai?p=${encodeURIComponent(presId)}`;

    await envoyerMailInvitationPrescripteur({
      email,
      nomEntreprise: nomEnt,
      message,
      lien,
      prescripteurNom: presc.nom || presc.identifiant,
      prescripteurEmail: presc.email || ""
    });

    recentes.push(maintenant);
    _invitations.set(presId, recentes);
    res.json({ ok: true, copie: !!presc.email });
  } catch (err) {
    res.status(500).json({ ok: false, message: "Envoi impossible : " + err.message });
  }
});

export default router;
