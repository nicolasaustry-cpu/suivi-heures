import express from "express";
import mongoose from "mongoose";
import dotenv from "dotenv";
import cors from "cors";
import path from "path";
import zlib from "zlib";
import { fileURLToPath } from "url";
import authRoutes   from "./routes/auth.js";
import dataRoutes   from "./routes/data.js";
import adminRoutes  from "./routes/admin.js";
import saisiesRoutes from "./routes/saisies.js";
import faqRoutes    from "./routes/faq.js";
import bevRoutes    from "./routes/bev.js";
import prescRoutes  from "./routes/presc.js";
import pushRoutes   from "./routes/push.js";
import restaurationRoutes from "./routes/restauration.js";
import documentsRoutes from "./routes/documents.js";
import auditRoutes from "./routes/audit.js";
import masqueInterventionRoutes from "./routes/masqueIntervention.js";
import bonInterventionRoutes from "./routes/bonIntervention.js";
import signatureSalarieRoutes from "./routes/signatureSalarie.js";
import henrriRoutes from "./routes/henrri.js";
import equipementRoutes from "./routes/equipement.js";
import scanPiecesRoutes from "./routes/scanPieces.js";
import { planifierSauvegardeQuotidienne } from "./jobs/backupQuotidien.js";
import { planifierRappelsRdv } from "./jobs/rappelsRdv.js";
import { planifierSynchroReservio } from "./jobs/syncReservio.js";
import { planifierRappelFinEssai } from "./jobs/rappelFinEssai.js";
import { planifierRappelRenouvellement } from "./jobs/rappelRenouvellement.js";

dotenv.config();

const app = express();
const __filename = fileURLToPath(import.meta.url);
const __dirname  = path.dirname(__filename);

app.use(cors());
app.use(express.json({ limit: "5mb" }));   // notes avec photos compressées (3 max ≈ 1,5 Mo)
app.use(express.static(path.join(__dirname, "../public")));

/* Réponses de l'API compressées (gzip) : un planning d'un an ou un mois d'heures pèse 10 à 20 fois
   moins lourd à télécharger. Petites réponses et très gros envois (photos) : inchangés. */
app.use("/api", (req, res, next) => {
  if (!/\bgzip\b/.test(String(req.headers["accept-encoding"] || ""))) return next();
  const json = res.json.bind(res);
  res.json = function (corps) {
    const texte = JSON.stringify(corps);
    if (typeof texte !== "string" || texte.length < 2048 || texte.length > 15e6) return json(corps);
    zlib.gzip(Buffer.from(texte), { level: 5 }, (err, z) => {
      if (res.headersSent) return;
      if (err) return json(corps);
      res.vary("Accept-Encoding");
      if (!res.get("Content-Type")) res.set("Content-Type", "application/json; charset=utf-8");
      res.set("Content-Encoding", "gzip");
      res.send(z);
    });
    return res;
  };
  next();
});

app.use("/api/auth",    authRoutes);
app.use("/api/data",    dataRoutes);
app.use("/api/admin",   adminRoutes);
app.use("/api/saisies", saisiesRoutes);
app.use("/api/faq",     faqRoutes);
app.use("/api/bev",     bevRoutes);
app.use("/api/presc",   prescRoutes);
app.use("/api/push",    pushRoutes);
app.use("/api/restauration", restaurationRoutes);
app.use("/api/documents", documentsRoutes);
app.use("/api/audit", auditRoutes);
app.use("/api/masques-intervention", masqueInterventionRoutes);
app.use("/api/bons-intervention", bonInterventionRoutes);
app.use("/api/signature-salarie", signatureSalarieRoutes);
app.use("/api/henrri", henrriRoutes);
app.use("/api/equipements", equipementRoutes);
app.use("/api/scan-pieces", scanPiecesRoutes);

// Endpoint de santé : vérifie l'état du serveur et de la base.
// Utile pour le monitoring (UptimeRobot…) et le diagnostic de panne.
app.get("/api/health", (req, res) => {
  const etatMongo = mongoose.connection.readyState; // 1 = connecté
  res.json({
    ok: true,
    serveur: "en ligne",
    mongo: etatMongo === 1 ? "connecté" : "déconnecté",
    timestamp: new Date().toISOString()
  });
});

// Version en ligne : identifiant du déploiement Railway (change à chaque mise en ligne).
// Lue régulièrement par les pages (sync.js) pour proposer « Mise à jour disponible ».
// Repli hors Railway : heure de démarrage du serveur (change à chaque redémarrage).
const VERSION_EN_LIGNE = process.env.RAILWAY_DEPLOYMENT_ID || process.env.RAILWAY_GIT_COMMIT_SHA
  || ("demarrage-" + Date.now());
app.get("/api/version", (req, res) => {
  res.set("Cache-Control", "no-store");
  res.json({ ok: true, version: VERSION_EN_LIGNE });
});

// URL courte et partageable pour l'auto-inscription à l'essai
app.get("/essai", (req, res) => {
  res.sendFile(path.join(__dirname, "../public/inscription.html"));
});

// Fallback SPA : uniquement pour les requêtes qui ne sont pas /api et
// qui ne ciblent pas un fichier statique avec extension. Évite que GET /api/inexistant
// ou GET /favicon-inexistant.png renvoient le HTML de index.html.
app.get("*", (req, res, next) => {
  if (req.path.startsWith("/api/"))      return res.status(404).json({ ok: false, message: "Route API inconnue" });
  if (path.extname(req.path))            return res.status(404).send("Fichier introuvable");
  res.sendFile(path.join(__dirname, "../public/index.html"));
});

// ─────────────────────────────────────────────────────────────
// Connexion MongoDB résiliente
// Le serveur ne s'arrête JAMAIS si MongoDB est temporairement
// indisponible : il réessaie en boucle et se reconnecte tout seul.
// Cela évite l'écran "Application failed to respond".
// ─────────────────────────────────────────────────────────────
const MONGO_OPTS = {
  serverSelectionTimeoutMS: 10000, // 10s pour trouver le serveur avant de réessayer
};

async function connecterMongo() {
  try {
    await mongoose.connect(process.env.MONGO_URI, MONGO_OPTS);
    console.log("✅ Connecté à MongoDB Atlas");
  } catch (err) {
    console.error("❌ Connexion MongoDB échouée :", err.message);
    console.log("⏳ Nouvelle tentative dans 5 secondes…");
    setTimeout(connecterMongo, 5000); // réessaie sans tuer le serveur
  }
}

// Si la connexion est perdue en cours de route, Mongoose tente de se reconnecter
mongoose.connection.on('disconnected', () => {
  console.warn("⚠️  MongoDB déconnecté — tentative de reconnexion automatique…");
});
mongoose.connection.on('reconnected', () => {
  console.log("✅ MongoDB reconnecté");
});
mongoose.connection.on('error', (err) => {
  console.error("⚠️  Erreur MongoDB :", err.message);
});

connecterMongo();

// Sauvegarde quotidienne « maison » → collection donnees_history (rétention 30 j)
planifierSauvegardeQuotidienne();

// Rappels de RDV par notification push (chaque minute, Europe/Paris)
planifierRappelsRdv();

// Synchronisation Reservio → planning (clients ayant activé la connexion, toutes les 15 min)
planifierSynchroReservio();

// Rappel de fin d'essai par e-mail, 15 jours avant l'expiration (chaque jour 9 h 37, Europe/Paris)
planifierRappelFinEssai();

// Rappel de renouvellement par e-mail, 45 jours avant l'échéance des licences clientes (chaque jour 9 h 41, Europe/Paris)
planifierRappelRenouvellement();

const PORT = process.env.PORT || 3000;
app.listen(PORT, () => console.log(`🚀 Serveur lancé sur le port ${PORT}`));
