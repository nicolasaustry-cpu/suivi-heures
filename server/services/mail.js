// Service d'envoi d'e-mails via l'API HTTPS de Resend.
// Railway bloque le SMTP sortant : on envoie donc par l'API REST de Resend (port 443),
// avec un simple fetch (intégré à Node 18+, aucune librairie à installer).
//   RESEND_API_KEY = clé API Resend (commence par "re_")
//   MAIL_FROM      = adresse d'expédition, sur un domaine vérifié dans Resend
//                    (ex. "contact@volitis.net")
//   APP_URL        = URL de l'application (ex. "https://suivi-heures.volitis.net")

import { readFile } from "fs/promises";
import { fileURLToPath } from "url";
import path from "path";

// Mode opératoire « Bien démarrer » : joint au mail d'accès et servi publiquement.
// Fichier : public/docs/bien-demarrer-suivheures.pdf (ce fichier est dans server/services/).
const GUIDE_NOM  = "bien-demarrer-suivheures.pdf";
const GUIDE_PATH = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../public/docs", GUIDE_NOM);

// Pièce jointe Resend du guide, ou null si le fichier est absent :
// un guide manquant ne doit jamais empêcher l'envoi du code d'accès.
async function _pieceJointeGuide() {
  try {
    const buf = await readFile(GUIDE_PATH);
    return { filename: "Suiv'Heures - Bien demarrer.pdf", content: buf.toString("base64") };
  } catch (err) {
    console.warn("Mode opératoire PDF introuvable (" + GUIDE_PATH + ") : mail envoyé sans pièce jointe.");
    return null;
  }
}

function _fmtDate(d) {
  try {
    return new Date(d).toLocaleDateString("fr-FR", { day: "2-digit", month: "long", year: "numeric" });
  } catch { return ""; }
}

// ── E-mail de confirmation d'auto-inscription à l'essai ──
export async function envoyerMailEssai({ email, nomClient, code, dateExpiration, garage = false }) {
  const apiKey = process.env.RESEND_API_KEY;
  if (!apiKey) {
    console.warn("RESEND_API_KEY non configurée : e-mail de confirmation non envoyé.");
    return false;
  }

  const from   = process.env.MAIL_FROM || process.env.SMTP_FROM || "contact@volitis.net";
  const appUrl = process.env.APP_URL || "https://suivi-heures.volitis.net";
  const fin    = _fmtDate(dateExpiration);
  const nom    = (nomClient || "").trim();
  // Client garagiste : pas de mode opératoire « Bien démarrer » (guide BTP), ni en bas du mail ni en pièce jointe
  const guide  = garage ? null : await _pieceJointeGuide();
  const lienGuide = `${appUrl.replace(/\/+$/, "")}/docs/${GUIDE_NOM}`;

  const text =
    `Bienvenue sur Suiv'Heures !\n\n` +
    `Votre espace d'essai est créé.\n` +
    `Votre code d'accès : ${code}\n` +
    (fin ? `Essai gratuit valable jusqu'au ${fin}.\n` : "") +
    `\nSur ORDINATEUR, rendez-vous sur ${appUrl} et connectez-vous avec ce code pour configurer votre espace : salaries, chantiers, planning.\n` +
    `Le code mobile de vos salaries (pour pointer depuis leur telephone) se cree ensuite, directement dans l'outil, une fois votre espace configure.\n` +
    `\nConnectez-vous sur ordinateur ici : ${appUrl}\n` +
    `Conservez bien ce code : il vous permettra de vous reconnecter.\n` +
    (garage ? `\n` : `\nMode opératoire pour bien démarrer (PDF${guide ? ", également joint à ce mail" : ""}) : ${lienGuide}\n\n`) +
    `L'équipe Volitis`;

  const html = `<!DOCTYPE html><html lang="fr"><body style="margin:0;padding:0;background:#e9edf3;">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="background:#e9edf3;padding:24px 12px;">
<tr><td align="center">
  <table role="presentation" width="600" cellpadding="0" cellspacing="0" border="0" style="width:600px;max-width:600px;background:#ffffff;border-radius:14px;overflow:hidden;font-family:Arial,Helvetica,sans-serif;box-shadow:0 6px 24px rgba(15,23,42,.12);">
    <tr><td style="background:#0f3a8a;padding:20px 28px;color:#ffffff;font-size:20px;font-weight:bold;">Suiv'Heures</td></tr>
    <tr><td style="padding:28px 28px 30px;">
      <div style="font-size:22px;font-weight:bold;color:#0f3a8a;">Votre espace d'essai est créé&nbsp;!</div>
      <div style="font-size:16px;color:#475569;line-height:1.55;margin-top:10px;">
        Bonjour${nom ? " " + nom : ""}, vous disposez de <strong>30 jours d'essai gratuit</strong>, avec toutes les fonctionnalités.
      </div>
      <table role="presentation" cellpadding="0" cellspacing="0" border="0" style="margin:22px 0 6px;">
        <tr><td style="background:#f1f5f9;border:1px dashed #94a3b8;border-radius:10px;padding:14px 26px;text-align:center;">
          <div style="font-size:13px;color:#64748b;text-transform:uppercase;letter-spacing:.05em;">Votre code d'accès</div>
          <div style="font-size:26px;font-weight:bold;color:#0f3a8a;letter-spacing:1px;">${code}</div>
        </td></tr>
      </table>
      ${fin ? `<div style="font-size:14px;color:#64748b;margin-bottom:22px;">Essai gratuit valable jusqu'au <strong>${fin}</strong>.</div>` : `<div style="margin-bottom:22px;"></div>`}
      <div style="font-size:14px;color:#475569;line-height:1.55;background:#eff6ff;border:1px solid #bfdbfe;border-radius:10px;padding:12px 14px;margin:0 0 20px;">
        &#128187; <strong>Sur ordinateur</strong>, rendez-vous sur suivi-heures.volitis.net et connectez-vous avec ce code pour configurer votre espace&nbsp;: salari&eacute;s, chantiers, planning.<br><br>
        &#128241; Le <strong>code mobile de vos salari&eacute;s</strong> (pour pointer depuis leur t&eacute;l&eacute;phone) se cr&eacute;e ensuite, directement dans l'outil, une fois votre espace configur&eacute;.
      </div>
      <table role="presentation" cellpadding="0" cellspacing="0" border="0" style="margin:0 0 16px;">
        <tr><td align="center" bgcolor="#f59e0b" style="border-radius:8px;">
          <a href="${appUrl}/?pc=1" target="_blank" style="display:inline-block;padding:14px 32px;font-family:Arial,Helvetica,sans-serif;font-size:16px;font-weight:bold;color:#412402;text-decoration:none;border-radius:8px;">Acc&eacute;der sur ordinateur&nbsp;&rarr;</a>
        </td></tr>
      </table>
      <div style="font-size:13px;color:#94a3b8;">Conservez bien ce code : il vous permettra de vous reconnecter.</div>
      ${garage ? "" : `<div style="font-size:14px;color:#475569;line-height:1.55;background:#fffbeb;border:1px solid #fcd34d;border-radius:10px;padding:12px 14px;margin:18px 0 0;">
        &#128216; <strong>Mode op&eacute;ratoire pour bien d&eacute;marrer</strong>${guide ? " (joint &agrave; ce mail)" : ""}&nbsp;: les 9 &eacute;tapes pour mettre Suiv'Heures en place, dans l'ordre.<br>
        <a href="${lienGuide}" target="_blank" style="color:#0f3a8a;font-weight:bold;">Ouvrir le mode op&eacute;ratoire (PDF)</a>
      </div>`}
    </td></tr>
    <tr><td style="background:#f8fafc;padding:16px 28px;font-size:12px;color:#94a3b8;border-top:1px solid #e2e8f0;">
      Suiv'Heures — par Volitis · <a href="${appUrl}" style="color:#0f3a8a;text-decoration:none;">suivi-heures.volitis.net</a>
    </td></tr>
  </table>
</td></tr>
</table>
</body></html>`;

  const resp = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: {
      "Authorization": `Bearer ${apiKey}`,
      "Content-Type": "application/json"
    },
    body: JSON.stringify({
      from: `Suiv'Heures <${from}>`,
      to: [email],
      subject: "Bienvenue sur Suiv'Heures — votre essai de 30 jours",
      text,
      html,
      ...(guide ? { attachments: [guide] } : {})
    })
  });

  if (!resp.ok) {
    const detail = await resp.text().catch(() => "");
    throw new Error(`Resend ${resp.status} : ${detail}`);
  }
  return true;
}

// ════════════════ COMMUNICATION CLIENTS (envoi groupé depuis l'admin) ════════════════

function _esc(s) {
  return String(s == null ? "" : s)
    .replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

// Transforme le texte saisi dans l'admin en blocs :
//   ligne vide           → nouveau paragraphe
//   ligne « - » ou « • » → puce
// Renvoie [{ type:'p', lignes:[…] } | { type:'ul', items:[…] }]
function _blocs(message) {
  const blocs = [];
  let cur = null;
  String(message || "").replace(/\r/g, "").split("\n").forEach(brut => {
    const l = brut.trim();
    if (!l) { cur = null; return; }
    const puce = l.match(/^[-•*]\s+(.*)$/);
    if (puce) {
      if (!cur || cur.type !== "ul") { cur = { type: "ul", items: [] }; blocs.push(cur); }
      cur.items.push(puce[1]);
    } else {
      if (!cur || cur.type !== "p") { cur = { type: "p", lignes: [] }; blocs.push(cur); }
      cur.lignes.push(l);
    }
  });
  return blocs;
}

// **gras** → <strong>
function _gras(s) { return _esc(s).replace(/\*\*(.+?)\*\*/g, "<strong>$1</strong>"); }

/* Construit le mail (html + texte) d'une communication.
   {entreprise} dans l'objet ou le message est remplacé par le nom du client.
   L'image (si fournie) est placée sous le premier paragraphe (après « Bonjour, »). */
export function construireMailCommunication({ sujet, message, nomClient, imageUrl, boutonTexte, boutonUrl }) {
  const appUrl = process.env.APP_URL || "https://suivi-heures.volitis.net";
  const nom = (nomClient || "").trim();
  const perso = (s) => String(s || "").replace(/\{entreprise\}/gi, nom || "");
  const sujetFinal = perso(sujet).trim();
  const blocs = _blocs(perso(message));

  // L'image se place sous le premier vrai paragraphe : si le message commence
  // par une formule d'appel courte (« Bonjour, »), on la saute.
  const salut = blocs[0] && blocs[0].type === "p" && blocs[0].lignes.length === 1 && blocs[0].lignes[0].length <= 30;
  const idxImage = salut && blocs.length > 1 ? 1 : 0;

  let corps = "";
  blocs.forEach((b, i) => {
    if (b.type === "p") {
      corps += `<p style="margin:0 0 14px;font-size:15px;line-height:1.6;color:#334155;">${b.lignes.map(_gras).join("<br>")}</p>`;
    } else {
      corps += `<ul style="margin:0 0 14px;padding-left:22px;font-size:15px;line-height:1.6;color:#334155;">${b.items.map(it => `<li style="margin:0 0 4px;">${_gras(it)}</li>`).join("")}</ul>`;
    }
    if (i === idxImage && imageUrl) {
      corps += `<div style="margin:6px 0 18px;"><img src="${_esc(imageUrl)}" alt="" width="544" style="display:block;width:100%;max-width:544px;height:auto;border:0;border-radius:8px;"></div>`;
    }
  });
  if (!blocs.length && imageUrl) {
    corps += `<div style="margin:0 0 18px;"><img src="${_esc(imageUrl)}" alt="" width="544" style="display:block;width:100%;max-width:544px;height:auto;border:0;border-radius:8px;"></div>`;
  }

  const lienBouton = (boutonUrl || "").trim() || appUrl;
  const bouton = (boutonTexte || "").trim()
    ? `<table role="presentation" cellpadding="0" cellspacing="0" border="0" style="margin:8px 0 6px;">
        <tr><td align="center" bgcolor="#f59e0b" style="border-radius:8px;">
          <a href="${_esc(lienBouton)}" target="_blank" style="display:inline-block;padding:13px 28px;font-family:Arial,Helvetica,sans-serif;font-size:15px;font-weight:bold;color:#412402;text-decoration:none;border-radius:8px;">${_esc(boutonTexte.trim())}&nbsp;&rarr;</a>
        </td></tr>
      </table>`
    : "";

  const html = `<!DOCTYPE html><html lang="fr"><head><meta charset="utf-8"><title>${_esc(sujetFinal)}</title></head><body style="margin:0;padding:0;background:#e9edf3;">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="background:#e9edf3;padding:24px 12px;">
<tr><td align="center">
  <table role="presentation" width="600" cellpadding="0" cellspacing="0" border="0" style="width:600px;max-width:600px;background:#ffffff;border-radius:14px;overflow:hidden;font-family:Arial,Helvetica,sans-serif;box-shadow:0 6px 24px rgba(15,23,42,.12);">
    <tr><td style="background:#0f3a8a;padding:20px 28px;color:#ffffff;font-size:20px;font-weight:bold;">Suiv'Heures</td></tr>
    <tr><td style="padding:26px 28px 28px;">
      <div style="font-size:21px;font-weight:bold;color:#0f3a8a;margin:0 0 16px;">${_esc(sujetFinal)}</div>
      ${corps}
      ${bouton}
    </td></tr>
    <tr><td style="background:#f8fafc;padding:16px 28px;font-size:12px;line-height:1.5;color:#94a3b8;border-top:1px solid #e2e8f0;">
      Vous recevez ce message en tant qu'utilisateur de Suiv'Heures. Une question&nbsp;? Répondez simplement à ce mail.<br>
      Suiv'Heures — par Volitis · <a href="${_esc(appUrl)}" style="color:#0f3a8a;text-decoration:none;">suivi-heures.volitis.net</a>
    </td></tr>
  </table>
</td></tr>
</table>
</body></html>`;

  const text =
    sujetFinal + "\n\n" +
    blocs.map(b => b.type === "p" ? b.lignes.join("\n") : b.items.map(it => "- " + it).join("\n")).join("\n\n").replace(/\*\*(.+?)\*\*/g, "$1") +
    ((boutonTexte || "").trim() ? `\n\n${boutonTexte.trim()} : ${lienBouton}` : "") +
    `\n\n--\nSuiv'Heures — par Volitis · ${appUrl}`;

  return { sujet: sujetFinal, html, text };
}

const _pause = (ms) => new Promise(r => setTimeout(r, ms));

/* Envoie une liste de mails individuels (chaque destinataire reçoit SON mail,
   aucune adresse n'est visible des autres) via l'API « batch » de Resend :
   jusqu'à 100 mails par appel, avec une pause entre deux appels pour rester
   sous la limite de débit de Resend.
   mails : [{ email, sujet, html, text }]
   Renvoie un tableau de même longueur : [{ ok:true } | { ok:false, erreur }].
   Ne lève pas d'exception pour un échec d'envoi : l'échec est reporté par mail. */
export async function envoyerMailsCommunication(mails) {
  const apiKey = process.env.RESEND_API_KEY;
  if (!apiKey) {
    return mails.map(() => ({ ok: false, erreur: "RESEND_API_KEY non configurée sur le serveur" }));
  }
  const from    = process.env.MAIL_FROM || process.env.SMTP_FROM || "contact@volitis.net";
  const replyTo = process.env.MAIL_REPLY_TO || from;

  const resultats = [];
  for (let i = 0; i < mails.length; i += 100) {
    const lot = mails.slice(i, i + 100);
    try {
      const resp = await fetch("https://api.resend.com/emails/batch", {
        method: "POST",
        headers: { "Authorization": `Bearer ${apiKey}`, "Content-Type": "application/json" },
        body: JSON.stringify(lot.map(m => ({
          from: `Suiv'Heures <${from}>`,
          to: [m.email],
          reply_to: replyTo,
          subject: m.sujet,
          html: m.html,
          text: m.text
        })))
      });
      if (resp.ok) {
        lot.forEach(() => resultats.push({ ok: true }));
      } else {
        const detail = (await resp.text().catch(() => "")).slice(0, 300);
        lot.forEach(() => resultats.push({ ok: false, erreur: `Resend ${resp.status} : ${detail}` }));
      }
    } catch (err) {
      lot.forEach(() => resultats.push({ ok: false, erreur: err.message }));
    }
    if (i + 100 < mails.length) await _pause(1000);
  }
  return resultats;
}

// ════════════════ SIGNATURE DU CONTRAT DE LICENCE ════════════════
// Deux e-mails envoyés juste après une signature (routes/signatures.js) :
//   - envoyerMailSignatureVolitis : prévient Volitis (MAIL_NOTIF, sinon MAIL_FROM)
//   - envoyerMailSignatureClient  : confirmation au client + montant + RIB
// Les deux reçoivent le document Signature complet (contrat figé + preuve).

const RIB_VOLITIS = {
  titulaire: "VOLITIS",
  iban: "FR76 3004 7146 5000 0213 1980 134",
  bic: "CMCIFRPP",
  banque: "CIC LE MANS CENTRE"
};

function _euro(n) {
  return Number(n || 0).toLocaleString("fr-FR", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

function _dateHeure(d) {
  try {
    return new Date(d).toLocaleString("fr-FR", { timeZone: "Europe/Paris", dateStyle: "long", timeStyle: "short" });
  } catch { return ""; }
}

// Montant à régler à la souscription : forfait du 1er semestre + frais d'ouverture (Plus)
function _totalTTC(c = {}) {
  return Number(c.forfaitTTC || 0) + Number(c.fraisOuvertureTTC || 0);
}

function _referenceVirement(c = {}) {
  return "Suiv'Heures — " + (c.raisonSociale || "");
}

// Envoi unitaire via l'API Resend. Lève une erreur si l'envoi échoue.
async function _envoyerResend({ to, subject, html, text, replyTo, bcc }) {
  const apiKey = process.env.RESEND_API_KEY;
  if (!apiKey) {
    console.warn("RESEND_API_KEY non configurée : e-mail « " + subject + " » non envoyé.");
    return false;
  }
  const from = process.env.MAIL_FROM || process.env.SMTP_FROM || "contact@volitis.net";
  const resp = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: { "Authorization": `Bearer ${apiKey}`, "Content-Type": "application/json" },
    body: JSON.stringify({
      from: `Suiv'Heures <${from}>`,
      to: [to],
      reply_to: replyTo || from,
      ...(bcc ? { bcc: [bcc] } : {}),
      subject, html, text
    })
  });
  if (!resp.ok) {
    const detail = await resp.text().catch(() => "");
    throw new Error(`Resend ${resp.status} : ${detail}`);
  }
  return true;
}

// Gabarit commun (mêmes couleurs que les autres mails Suiv'Heures)
function _gabarit(titre, corps) {
  const appUrl = process.env.APP_URL || "https://suivi-heures.volitis.net";
  return `<!DOCTYPE html><html lang="fr"><head><meta charset="utf-8"><title>${_esc(titre)}</title></head><body style="margin:0;padding:0;background:#e9edf3;">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="background:#e9edf3;padding:24px 12px;">
<tr><td align="center">
  <table role="presentation" width="600" cellpadding="0" cellspacing="0" border="0" style="width:600px;max-width:600px;background:#ffffff;border-radius:14px;overflow:hidden;font-family:Arial,Helvetica,sans-serif;box-shadow:0 6px 24px rgba(15,23,42,.12);">
    <tr><td style="background:#0f3a8a;padding:20px 28px;color:#ffffff;font-size:20px;font-weight:bold;">Suiv'Heures</td></tr>
    <tr><td style="padding:26px 28px 28px;">
      <div style="font-size:21px;font-weight:bold;color:#0f3a8a;margin:0 0 16px;">${_esc(titre)}</div>
      ${corps}
    </td></tr>
    <tr><td style="background:#f8fafc;padding:16px 28px;font-size:12px;line-height:1.5;color:#94a3b8;border-top:1px solid #e2e8f0;">
      Suiv'Heures — par Volitis · <a href="${_esc(appUrl)}" style="color:#0f3a8a;text-decoration:none;">suivi-heures.volitis.net</a>
    </td></tr>
  </table>
</td></tr>
</table>
</body></html>`;
}

// Tableau libellé / valeur (valeurs échappées)
function _lignes(rows) {
  return `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="font-size:14px;color:#334155;margin:0 0 18px;">` +
    rows.filter(r => r && r[1] !== undefined && r[1] !== null && r[1] !== "").map(([k, v, fort]) =>
      `<tr><td style="padding:7px 0;border-bottom:1px dashed #e2e8f0;color:#64748b;width:42%;vertical-align:top;">${_esc(k)}</td>` +
      `<td style="padding:7px 0;border-bottom:1px dashed #e2e8f0;text-align:right;${fort ? "font-weight:bold;color:#0f3a8a;" : "font-weight:bold;"}word-break:break-all;">${_esc(v)}</td></tr>`
    ).join("") + `</table>`;
}

function _bouton(texte, url) {
  return `<table role="presentation" cellpadding="0" cellspacing="0" border="0" style="margin:6px 0 4px;">
    <tr><td align="center" bgcolor="#f59e0b" style="border-radius:8px;">
      <a href="${_esc(url)}" target="_blank" style="display:inline-block;padding:13px 28px;font-family:Arial,Helvetica,sans-serif;font-size:15px;font-weight:bold;color:#412402;text-decoration:none;border-radius:8px;">${_esc(texte)}&nbsp;&rarr;</a>
    </td></tr>
  </table>`;
}

// ── Notification à Volitis : un contrat vient d'être signé ──
export async function envoyerMailSignatureVolitis(d) {
  const appUrl = process.env.APP_URL || "https://suivi-heures.volitis.net";
  const c = d.contrat || {};
  const p = d.preuve || {};
  const plus = c.formule === "Plus";
  const lien = `${appUrl}/signer/${d.token}`;
  const origine = d.source === "commande" ? "Commande en ligne (commander.html)" : "Demande créée par Volitis";
  const dest = process.env.MAIL_NOTIF || process.env.MAIL_FROM || process.env.SMTP_FROM || "contact@volitis.net";

  const code = (d.codeClient || "").trim();
  const rows = [
    ["Origine", origine],
    ["Licence d'essai à activer", code || "non rattachée — à rapprocher par le nom ou l'e-mail", !!code],
    ["Société", c.raisonSociale],
    ["SIREN", c.siren],
    ["Signataire", p.nomTape],
    ["E-mail du client", d.signataire?.email || "non renseigné"],
    ["Formule", c.formule],
    plus ? ["Effectif", (c.effectif || 0) + " salarié(s)"] : null,
    ["Forfait semestriel", _euro(c.forfaitHT) + " € HT"],
    plus ? ["Frais d'ouverture", _euro(c.fraisOuvertureHT) + " € HT"] : null,
    c.garage ? ["Contrat", "Suiv'Heures Garage"] : null,
    c.scanPieces ? ["Option Scan'Pièces", "oui — à activer dans l'admin", true] : null,
    ["À encaisser", _euro(_totalTTC(c)) + " € TTC", true],
    ["Référence du virement", _referenceVirement(c)],
    ["Signé le", _dateHeure(p.signeLe)],
    ["Adresse IP", p.ip],
    ["Empreinte SHA-256", d.documentHash]
  ];

  const corps =
    `<p style="margin:0 0 16px;font-size:15px;line-height:1.6;color:#334155;">Un contrat de licence vient d'être signé électroniquement.</p>` +
    _lignes(rows) +
    `<div style="font-size:14px;color:#475569;line-height:1.55;background:#fef6e7;border:1px solid #f7dda6;border-radius:10px;padding:12px 14px;margin:0 0 18px;">` +
    `<strong>À faire :</strong> vérifier la réception du virement, puis passer ${code ? "la licence <strong>" + _esc(code) + "</strong>" : "la licence du client"} en ${_esc(c.formule || "")} dans l'admin${c.scanPieces ? " et activer l'option <strong>Scan'Pièces</strong>" : ""}.` +
    `</div>` +
    _bouton("Voir le contrat signé", lien);

  const text =
    `Contrat signé — ${c.raisonSociale || ""}\n\n` +
    rows.filter(Boolean).filter(r => r[1]).map(([k, v]) => `${k} : ${v}`).join("\n") +
    `\n\nÀ faire : vérifier le virement puis passer ${code ? "la licence " + code : "la licence du client"} en ${c.formule || ""}${c.scanPieces ? " et activer l'option Scan'Pièces" : ""}.\nContrat signé : ${lien}`;

  return _envoyerResend({
    to: dest,
    subject: `✍️ Contrat signé — ${c.raisonSociale || "client"} (${c.formule || ""})${code ? " — " + code : ""}`,
    html: _gabarit("Contrat signé — " + (c.raisonSociale || ""), corps),
    text,
    replyTo: d.signataire?.email || undefined   // « Répondre » écrit directement au client
  });
}

// ── Confirmation au client : contrat signé + montant + RIB ──
export async function envoyerMailSignatureClient(d) {
  const email = (d.signataire?.email || "").trim();
  if (!email) return false;

  const appUrl = process.env.APP_URL || "https://suivi-heures.volitis.net";
  const c = d.contrat || {};
  const p = d.preuve || {};
  const plus = c.formule === "Plus";
  const lien = `${appUrl}/signer/${d.token}`;
  const nom = (p.nomTape || d.signataire?.nom || "").trim();
  const total = _euro(_totalTTC(c)) + " € TTC";
  const ref = _referenceVirement(c);

  const recap = [
    ["Société", c.raisonSociale],
    ["Formule", c.formule],
    plus ? ["Effectif", (c.effectif || 0) + " salarié(s)"] : null,
    ["Forfait semestriel", _euro(c.forfaitHT) + " € HT (" + _euro(c.forfaitTTC) + " € TTC)"],
    plus ? ["Frais d'ouverture (une fois)", _euro(c.fraisOuvertureHT) + " € HT (" + _euro(c.fraisOuvertureTTC) + " € TTC)"] : null,
    c.scanPieces ? ["Option Scan'Pièces", "incluse dans le forfait (1,50 € HT / salarié / mois)"] : null,
    ["Signé le", _dateHeure(p.signeLe)]
  ];

  const rib = `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="background:#eaf6ef;border:1px solid #bfe6cd;border-radius:10px;margin:0 0 18px;">
    <tr><td style="padding:14px 16px;">
      <div style="font-size:15px;font-weight:bold;color:#15803d;margin:0 0 6px;">Règlement par virement</div>
      <div style="font-size:14px;color:#334155;margin:0 0 10px;">Montant à régler à la souscription : <strong>${_esc(total)}</strong></div>
      ${_lignes([
        ["Titulaire", RIB_VOLITIS.titulaire],
        ["IBAN", RIB_VOLITIS.iban],
        ["BIC", RIB_VOLITIS.bic],
        ["Banque", RIB_VOLITIS.banque],
        ["Référence à indiquer", ref, true]
      ])}
    </td></tr>
  </table>`;

  const corps =
    `<p style="margin:0 0 14px;font-size:15px;line-height:1.6;color:#334155;">Bonjour${nom ? " " + _esc(nom) : ""},</p>` +
    `<p style="margin:0 0 16px;font-size:15px;line-height:1.6;color:#334155;">Merci pour votre confiance&nbsp;! Votre contrat de licence Suiv'Heures a bien été signé. En voici le récapitulatif&nbsp;:</p>` +
    _lignes(recap) +
    rib +
    `<p style="margin:0 0 16px;font-size:15px;line-height:1.6;color:#334155;">Votre licence est activée <strong>dès réception de votre règlement</strong>.</p>` +
    _bouton("Consulter mon contrat signé", lien) +
    `<p style="margin:14px 0 0;font-size:13px;color:#94a3b8;">Vous pouvez imprimer le contrat ou l'enregistrer en PDF depuis ce lien. Une question&nbsp;? Répondez simplement à ce mail.</p>`;

  const text =
    `Bonjour${nom ? " " + nom : ""},\n\n` +
    `Votre contrat de licence Suiv'Heures a bien été signé.\n\n` +
    recap.filter(Boolean).filter(r => r[1]).map(([k, v]) => `${k} : ${v}`).join("\n") +
    `\n\nMontant à régler à la souscription : ${total}\n` +
    `Titulaire : ${RIB_VOLITIS.titulaire}\nIBAN : ${RIB_VOLITIS.iban}\nBIC : ${RIB_VOLITIS.bic}\nBanque : ${RIB_VOLITIS.banque}\n` +
    `Référence à indiquer : ${ref}\n\n` +
    `Votre licence est activée dès réception de votre règlement.\n` +
    `Votre contrat signé : ${lien}\n\nL'équipe Volitis`;

  return _envoyerResend({
    to: email,
    subject: "Votre contrat Suiv'Heures est signé",
    html: _gabarit("Votre contrat est signé", corps),
    text
  });
}

// ════════════════ NOTIFICATION À VOLITIS : NOUVELLE AUTO-INSCRIPTION À L'ESSAI ════════════════
// Envoyée juste après la création d'un essai (routes/auth.js, POST /inscription).
// Destinataire : MAIL_NOTIF, sinon MAIL_FROM (comme la notification de signature).
export async function envoyerMailInscriptionVolitis({ email, nomClient, code, dateExpiration, prescripteur, prescripteurNom, garage }) {
  const appUrl = process.env.APP_URL || "https://suivi-heures.volitis.net";
  const dest = process.env.MAIL_NOTIF || process.env.MAIL_FROM || process.env.SMTP_FROM || "contact@volitis.net";
  const presc = prescripteur ? (prescripteurNom ? prescripteurNom + " (" + prescripteur + ")" : prescripteur) : "aucun (inscription directe)";

  const rows = [
    ["Entreprise", nomClient],
    ["E-mail", email],
    ["Code client", code, true],
    ["Prescripteur", presc],
    ["Activité", garage ? "Garage automobile (version garagiste activée)" : "Bâtiment, services…"],
    ["Inscrit le", _dateHeure(new Date())],
    ["Fin de l'essai", _fmtDate(dateExpiration)]
  ];

  const corps =
    `<p style="margin:0 0 16px;font-size:15px;line-height:1.6;color:#334155;">Une nouvelle entreprise vient de créer son espace d'essai Suiv'Heures (30 jours, formule Plus).</p>` +
    _lignes(rows) +
    _bouton("Ouvrir l'admin", `${appUrl}/admin.html`);

  const text =
    `Nouvel essai Suiv'Heures — ${nomClient || ""}\n\n` +
    rows.filter(r => r[1]).map(([k, v]) => `${k} : ${v}`).join("\n") +
    `\n\nAdmin : ${appUrl}/admin.html`;

  return _envoyerResend({
    to: dest,
    subject: `🆕 Nouvel essai Suiv'Heures — ${nomClient || "entreprise"} (${code})`,
    html: _gabarit("Nouvel essai — " + (nomClient || ""), corps),
    text,
    replyTo: email || undefined   // « Répondre » écrit directement au prospect
  });
}

// ════════════════ INVITATION D'UN CLIENT PAR UN PRESCRIPTEUR ════════════════
// Envoyée depuis l'Espace prescripteur (routes/presc.js, POST /inviter).
// Le client reçoit un bouton qui porte le lien d'inscription du prescripteur
// (?p=IDENTIFIANT) : la licence créée lui est rattachée automatiquement.
// « Répondre » écrit au prescripteur. Le prescripteur reçoit une copie de contrôle.
export async function envoyerMailInvitationPrescripteur({ email, nomEntreprise, message, lien, prescripteurNom, prescripteurEmail }) {
  const presc = (prescripteurNom || "").trim() || "Votre conseiller";
  const ent   = (nomEntreprise || "").trim();
  const perso = (message || "").trim();
  const video = "https://www.youtube.com/watch?v=TkeWDXS-Usk";

  const corps =
    `<p style="margin:0 0 14px;font-size:15px;line-height:1.6;color:#334155;">Bonjour${ent ? " " + _esc(ent) : ""},</p>` +
    `<p style="margin:0 0 14px;font-size:15px;line-height:1.6;color:#334155;"><strong>${_esc(presc)}</strong> vous recommande <strong>Suiv'Heures</strong>, l'outil qui suit les heures de vos équipes, du devis à la facture&nbsp;: prévisionnel, planning, pointage sur mobile et éléments variables de paie.</p>` +
    (perso ? `<div style="font-size:15px;line-height:1.6;color:#334155;background:#f1f5f9;border-left:4px solid #0f3a8a;border-radius:6px;padding:12px 14px;margin:0 0 16px;">${_esc(perso).replace(/\r?\n/g, "<br>")}</div>` : "") +
    `<p style="margin:0 0 18px;font-size:15px;line-height:1.6;color:#334155;">Essayez-le <strong>gratuitement pendant 30 jours</strong>, avec toutes les fonctionnalités, sans engagement.</p>` +
    _bouton("Démarrer mon essai gratuit", lien) +
    `<p style="margin:16px 0 0;font-size:14px;color:#475569;">&#9654;&#65039; <a href="${video}" target="_blank" style="color:#0f3a8a;font-weight:bold;">Voir la présentation en vidéo (3 min)</a></p>` +
    `<p style="margin:14px 0 0;font-size:13px;color:#94a3b8;">Une question&nbsp;? Répondez simplement à ce mail.</p>`;

  const text =
    `Bonjour${ent ? " " + ent : ""},\n\n` +
    `${presc} vous recommande Suiv'Heures, l'outil qui suit les heures de vos équipes, du devis à la facture.\n\n` +
    (perso ? perso + "\n\n" : "") +
    `Essayez-le gratuitement pendant 30 jours, sans engagement :\n${lien}\n\n` +
    `Présentation en vidéo (3 min) : ${video}\n\nL'équipe Suiv'Heures`;

  await _envoyerResend({
    to: email,
    subject: `${presc} vous invite à essayer Suiv'Heures`,
    html: _gabarit("Découvrez Suiv'Heures", corps),
    text,
    replyTo: prescripteurEmail || undefined
  });

  // Copie de contrôle au prescripteur : un échec ici ne doit pas faire échouer l'invitation
  if (prescripteurEmail) {
    try {
      await _envoyerResend({
        to: prescripteurEmail,
        subject: `Copie — invitation envoyée à ${ent || email}`,
        html: _gabarit("Invitation envoyée",
          `<p style="margin:0 0 16px;font-size:15px;line-height:1.6;color:#334155;">Votre invitation à essayer Suiv'Heures est partie. Dès que votre client crée son essai, il apparaît dans votre Espace prescripteur.</p>` +
          _lignes([["Destinataire", email], ["Entreprise", ent], ["Votre message", perso]])),
        text: `Votre invitation à essayer Suiv'Heures a été envoyée à ${email}${ent ? " (" + ent + ")" : ""}.`
      });
    } catch (err) {
      console.warn("Copie d'invitation au prescripteur non envoyée : " + err.message);
    }
  }
  return true;
}

// Copie cachée des rappels automatiques (fin d'essai, renouvellement) à Volitis.
// Modifiable par la variable MAIL_COPIE_RAPPELS ; vide → aucune copie.
const COPIE_RAPPELS = (process.env.MAIL_COPIE_RAPPELS ?? "contact@volitis.net").trim() || undefined;

// ════════════════ RAPPEL DE FIN D'ESSAI (J-15) ════════════════
// Envoyé une seule fois par le job quotidien server/jobs/rappelFinEssai.js.
// Rappelle la démarche pour confirmer l'abonnement : commande depuis l'espace
// (menu Contrat › Tarifs › Commander), signature du contrat en ligne, virement.
// La commande doit partir de l'espace connecté pour être rattachée au compte d'essai.
// « Répondre » écrit à Volitis.
// Si le client est rattaché à un prescripteur ayant un e-mail (prescripteurEmail),
// celui-ci reçoit ensuite une copie dans un envoi SÉPARÉ : une adresse erronée
// chez le prescripteur n'empêche jamais le rappel d'arriver au client.
export async function envoyerMailRappelFinEssai({ email, nomClient, code, dateExpiration, garage = false, prescripteurNom = "", prescripteurEmail = "" }) {
  const appUrl = (process.env.APP_URL || "https://suivi-heures.volitis.net").replace(/\/+$/, "");
  const fin  = _fmtDate(dateExpiration);
  const nom  = (nomClient || "").trim();
  const pageTarifs = garage ? "tarifs-garage.html" : "tarifs.html";
  const etapes = [
    ["Connectez-vous à votre espace, de préférence sur ordinateur", `Rendez-vous sur ${appUrl.replace(/^https?:\/\//, "")} avec votre code d'accès <b>${_esc(code)}</b>.`],
    ["Ouvrez le menu Contrat › Tarifs", "Choisissez votre formule et cliquez sur « Commander »."],
    ["Saisissez votre SIRET", "Vos coordonnées se remplissent automatiquement : vérifiez-les, ainsi que le récapitulatif."],
    ["Signez votre contrat en ligne", "Cliquez sur « ✍️ Signer ma commande » : le contrat complet s'affiche, vous le lisez et le signez électroniquement."],
    ["Réglez par virement", "Les coordonnées bancaires s'affichent aussitôt et vous sont envoyées par e-mail avec la confirmation de signature. Votre abonnement est activé dès réception du règlement."]
  ];

  const corps = `
    <p style="font-size:15px;line-height:1.6;color:#334155;margin:0 0 14px;">Bonjour${nom ? " " + _esc(nom) : ""},</p>
    <p style="font-size:15px;line-height:1.6;color:#334155;margin:0 0 14px;">
      Nous espérons que vos premières semaines avec Suiv'Heures vous donnent satisfaction !
      Votre essai gratuit se termine le <b style="color:#0f3a8a;">${_esc(fin)}</b>.
      Pour continuer sans interruption, avec toutes vos données et vos réglages, il vous suffit de confirmer votre abonnement :
    </p>
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="margin:4px 0 18px;">
      ${etapes.map(([t, d], i) => `<tr>
        <td style="width:34px;vertical-align:top;padding:8px 0;">
          <div style="width:26px;height:26px;line-height:26px;border-radius:50%;background:#0f3a8a;color:#fff;text-align:center;font-weight:bold;font-size:13px;">${i + 1}</div>
        </td>
        <td style="vertical-align:top;padding:8px 0;font-size:14px;line-height:1.55;color:#334155;">
          <b style="color:#0f3a8a;">${_esc(t)}</b><br>${d.includes("<b>") ? d : _esc(d)}
        </td></tr>`).join("")}
    </table>
    <p style="font-size:14px;line-height:1.6;color:#334155;margin:0 0 6px;">
      ⚠️ Passez bien par votre espace connecté : c'est ce qui rattache votre commande à votre compte d'essai.
    </p>
    ${_bouton("Ouvrir mon espace Suiv'Heures", appUrl)}
    <p style="font-size:13px;line-height:1.6;color:#64748b;margin:10px 0 18px;">
      Pour consulter les tarifs avant de vous connecter : <a href="${_esc(appUrl + "/" + pageTarifs)}" style="color:#0f3a8a;">${_esc(appUrl.replace(/^https?:\/\//, "") + "/" + pageTarifs)}</a>
    </p>
    <p style="font-size:15px;line-height:1.6;color:#334155;margin:0 0 14px;">
      Une question sur les formules, le contrat ou le paramétrage ? Répondez simplement à ce message : nous vous répondons avec plaisir.
    </p>
    <p style="font-size:15px;line-height:1.6;color:#334155;margin:0;">
      Merci de votre confiance, et à très bientôt.<br><br>
      Bien cordialement,<br>
      <b>Nicolas Austry</b><br>
      Volitis – Suiv'Heures
    </p>`;

  const text =
    `Bonjour${nom ? " " + nom : ""},\n\n` +
    `Nous espérons que vos premières semaines avec Suiv'Heures vous donnent satisfaction !\n` +
    `Votre essai gratuit se termine le ${fin}.\n` +
    `Pour continuer sans interruption, avec toutes vos données et vos réglages, il vous suffit de confirmer votre abonnement :\n\n` +
    etapes.map(([t, d], i) => `${i + 1}. ${t}\n   ${d.replace(/<[^>]+>/g, "")}`).join("\n") +
    `\n\nPassez bien par votre espace connecté : c'est ce qui rattache votre commande à votre compte d'essai.\n` +
    `Votre espace : ${appUrl}\nLes tarifs : ${appUrl}/${pageTarifs}\n\n` +
    `Une question sur les formules, le contrat ou le paramétrage ? Répondez simplement à ce message.\n\n` +
    `Merci de votre confiance, et à très bientôt.\n\nBien cordialement,\nNicolas Austry\nVolitis – Suiv'Heures`;

  const sujet = `Votre essai Suiv'Heures se termine le ${fin} : comment confirmer votre abonnement`;
  const ok = await _envoyerResend({
    to: email,
    subject: sujet,
    html: _gabarit("Votre essai se termine le " + fin, corps),
    text,
    bcc: COPIE_RAPPELS
  });

  // Copie au prescripteur rattaché (jamais bloquante pour le rappel du client)
  const presEmail = (prescripteurEmail || "").trim();
  if (ok && presEmail && presEmail.toLowerCase() !== (email || "").trim().toLowerCase()) {
    const client  = nom || code;
    const presNom = (prescripteurNom || "").trim();
    const intro = `
    <div style="background:#fff7e6;border:1px solid #f59e0b;border-radius:10px;padding:14px 16px;margin:0 0 20px;font-size:14px;line-height:1.6;color:#334155;">
      Bonjour${presNom ? " " + _esc(presNom) : ""},<br>
      L'essai Suiv'Heures de votre client <b>${_esc(client)}</b> se termine le <b>${_esc(fin)}</b>.
      Voici, pour information, le mail que nous venons de lui envoyer. Un mot de votre part peut l'aider à se décider.
    </div>`;
    try {
      await _envoyerResend({
        to: presEmail,
        subject: `Copie : l'essai Suiv'Heures de ${client} se termine le ${fin}`,
        html: _gabarit("L'essai de votre client se termine le " + fin, intro + corps),
        text: `Bonjour${presNom ? " " + presNom : ""},\n\n` +
          `L'essai Suiv'Heures de votre client ${client} se termine le ${fin}.\n` +
          `Voici, pour information, le mail que nous venons de lui envoyer. Un mot de votre part peut l'aider à se décider.\n\n` +
          `----------------------------------------\n\n` + text
      });
    } catch (err) {
      console.warn("Copie du rappel de fin d'essai au prescripteur non envoyée : " + err.message);
    }
  }
  return ok;
}

// ════════════════ RAPPEL DE RENOUVELLEMENT (J-45) ════════════════
// Envoyé une fois par période par le job server/jobs/rappelRenouvellement.js
// aux licences « client » actives. Le contrat est reconduit tacitement par
// périodes de 6 mois, sauf dénonciation écrite 30 jours avant l'échéance :
// le mail rappelle la reconduction, le règlement par virement à réception de
// la facture, et la date limite pour changer de formule ou ne pas reconduire.
export async function envoyerMailRappelRenouvellement({ email, nomClient, code, dateExpiration, type }) {
  const appUrl = (process.env.APP_URL || "https://suivi-heures.volitis.net").replace(/\/+$/, "");
  const echeance = new Date(dateExpiration);
  const fin   = _fmtDate(echeance);
  const limiteD = new Date(echeance.getTime() - 30 * 24 * 60 * 60 * 1000);
  const limite  = _fmtDate(limiteD);
  const limiteOk = limiteD.getTime() > Date.now();
  const nom   = (nomClient || "").trim();
  const formule = type === "plus" ? "Plus" : "Standard";

  const p = (html) => `<p style="font-size:15px;line-height:1.6;color:#334155;margin:0 0 14px;">${html}</p>`;
  const rib = [
    ["Titulaire", RIB_VOLITIS.titulaire],
    ["IBAN", RIB_VOLITIS.iban],
    ["BIC", RIB_VOLITIS.bic],
    ["Banque", RIB_VOLITIS.banque],
    ["Référence", "Suiv'Heures — " + (nom || code)]
  ];
  const changement = limiteOk
    ? `Vous souhaitez changer de formule, modifier votre effectif ou ne pas reconduire votre abonnement ? Il suffit de nous l'écrire <b style="color:#0f3a8a;">avant le ${_esc(limite)}</b> (30 jours avant l'échéance), en répondant simplement à ce message.`
    : `Vous souhaitez changer de formule ou modifier votre effectif ? Répondez simplement à ce message, nous en parlerons ensemble.`;

  const corps =
    p(`Bonjour${nom ? " " + _esc(nom) : ""},`) +
    p(`Merci pour votre confiance ! La période en cours de votre abonnement Suiv'Heures (formule <b>${formule}</b>) arrive à son terme le <b style="color:#0f3a8a;">${_esc(fin)}</b>.`) +
    p(`Conformément à votre contrat, il est <b>reconduit automatiquement pour six mois</b> : vous n'avez aucune démarche à faire dans l'outil, vos accès, vos données et vos réglages restent inchangés.`) +
    `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="margin:4px 0 18px;">
      ${[["Vous recevez la facture du semestre", "Elle vous parvient par e-mail avant l'échéance."],
         ["Vous la réglez par virement", "Le règlement se fait d'avance, à réception de la facture, sur le compte ci-dessous."],
         ["Votre abonnement continue sans interruption", "Votre licence est prolongée dès réception du règlement."]]
        .map(([t, d], i) => `<tr>
        <td style="width:34px;vertical-align:top;padding:8px 0;">
          <div style="width:26px;height:26px;line-height:26px;border-radius:50%;background:#0f3a8a;color:#fff;text-align:center;font-weight:bold;font-size:13px;">${i + 1}</div>
        </td>
        <td style="vertical-align:top;padding:8px 0;font-size:14px;line-height:1.55;color:#334155;">
          <b style="color:#0f3a8a;">${_esc(t)}</b><br>${_esc(d)}
        </td></tr>`).join("")}
    </table>
    <table role="presentation" cellpadding="0" cellspacing="0" border="0" style="margin:0 0 18px;background:#f1f5fb;border-radius:10px;width:100%;">
      ${rib.map(([k, v]) => `<tr><td style="padding:6px 14px;font-size:13px;color:#64748b;width:110px;">${_esc(k)}</td><td style="padding:6px 14px;font-size:14px;color:#0f172a;font-weight:bold;">${_esc(v)}</td></tr>`).join("")}
    </table>` +
    p(changement) +
    _bouton("Ouvrir mon espace Suiv'Heures", appUrl) +
    `<p style="font-size:15px;line-height:1.6;color:#334155;margin:18px 0 0;">
      Nous restons à votre disposition pour toute question.<br><br>
      Bien cordialement,<br>
      <b>Nicolas Austry</b><br>
      Volitis – Suiv'Heures
    </p>`;

  const text =
    `Bonjour${nom ? " " + nom : ""},\n\n` +
    `Merci pour votre confiance ! La période en cours de votre abonnement Suiv'Heures (formule ${formule}) arrive à son terme le ${fin}.\n` +
    `Conformément à votre contrat, il est reconduit automatiquement pour six mois : aucune démarche à faire dans l'outil, vos accès, vos données et vos réglages restent inchangés.\n\n` +
    `1. Vous recevez la facture du semestre, par e-mail, avant l'échéance.\n` +
    `2. Vous la réglez par virement, d'avance, à réception de la facture.\n` +
    `3. Votre abonnement continue sans interruption : votre licence est prolongée dès réception du règlement.\n\n` +
    rib.map(([k, v]) => `${k} : ${v}`).join("\n") + `\n\n` +
    changement.replace(/<[^>]+>/g, "") + `\n\n` +
    `Votre espace : ${appUrl}\n\n` +
    `Nous restons à votre disposition pour toute question.\n\nBien cordialement,\nNicolas Austry\nVolitis – Suiv'Heures`;

  return _envoyerResend({
    to: email,
    subject: `Votre abonnement Suiv'Heures se renouvelle le ${fin}`,
    html: _gabarit("Renouvellement de votre abonnement", corps),
    text,
    bcc: COPIE_RAPPELS
  });
}
