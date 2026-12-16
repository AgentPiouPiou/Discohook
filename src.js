require("dotenv").config();

const express = require("express");
const session = require("express-session");
const helmet = require("helmet");
const cors = require("cors");
const crypto = require("node:crypto");
const {
  Client, GatewayIntentBits, EmbedBuilder, PermissionFlagsBits
} = require("discord.js");

const required = ["DISCORD_TOKEN", "DISCORD_CLIENT_ID", "DISCORD_CLIENT_SECRET", "DISCORD_REDIRECT_URI", "SESSION_SECRET"];
for (const key of required) {
  if (!process.env[key]) {
    console.error(`Variable manquante : ${key}. Copie .env.example vers .env et complète-le.`);
    process.exit(1);
  }
}

const client = new Client({ intents: [GatewayIntentBits.Guilds] });
const app = express();
const PORT = Number(process.env.PORT || 3000);

if (process.env.NODE_ENV === "production") app.set("trust proxy", 1);
const frontendOrigin = process.env.FRONTEND_ORIGIN;
if (frontendOrigin) {
  app.use(cors({ origin: frontendOrigin, credentials: true }));
}
app.use(helmet({ contentSecurityPolicy: false }));
app.use(express.json({ limit: "40kb" }));
app.use(session({
  name: "discord-dashboard",
  secret: process.env.SESSION_SECRET,
  resave: false,
  saveUninitialized: false,
  cookie: {
    httpOnly: true,
    sameSite: process.env.NODE_ENV === "production" ? "none" : "lax",
    secure: process.env.NODE_ENV === "production",
    maxAge: 8 * 60 * 60 * 1000
  }
}));
app.use(express.static("public"));

const oauthBase = "https://discord.com/oauth2";
const apiBase = "https://discord.com/api/v10";

function requireLogin(req, res, next) {
  if (!req.session.accessToken) return res.status(401).json({ error: "Connecte-toi avec Discord." });
  next();
}
function requireCsrf(req, res, next) {
  if (!req.session.csrf || req.get("x-csrf-token") !== req.session.csrf) {
    return res.status(403).json({ error: "Jeton de sécurité invalide. Recharge la page." });
  }
  next();
}
async function discordUserRequest(path, token) {
  const response = await fetch(`${apiBase}${path}`, {
    headers: { Authorization: `Bearer ${token}` }
  });
  if (!response.ok) throw new Error(`Discord OAuth API : ${response.status}`);
  return response.json();
}

app.get("/login", (req, res) => {
  const state = crypto.randomBytes(24).toString("hex");
  req.session.oauthState = state;
  const params = new URLSearchParams({
    client_id: process.env.DISCORD_CLIENT_ID,
    redirect_uri: process.env.DISCORD_REDIRECT_URI,
    response_type: "code",
    scope: "identify guilds",
    state
  });
  res.redirect(`${oauthBase}/authorize?${params}`);
});

app.get("/auth/callback", async (req, res) => {
  try {
    if (!req.query.code || !req.query.state || req.query.state !== req.session.oauthState) {
      return res.status(400).send("Connexion refusée : état OAuth invalide. Recommence la connexion.");
    }
    const body = new URLSearchParams({
      client_id: process.env.DISCORD_CLIENT_ID,
      client_secret: process.env.DISCORD_CLIENT_SECRET,
      grant_type: "authorization_code",
      code: String(req.query.code),
      redirect_uri: process.env.DISCORD_REDIRECT_URI
    });
    const tokenResponse = await fetch(`${oauthBase}/token`, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body
    });
    if (!tokenResponse.ok) throw new Error("Échange du code OAuth impossible.");
    const token = await tokenResponse.json();
    req.session.accessToken = token.access_token;
    req.session.csrf = crypto.randomBytes(24).toString("hex");
    delete req.session.oauthState;
    res.redirect(process.env.FRONTEND_URL || "/");
  } catch (error) {
    console.error(error);
    res.status(500).send("La connexion Discord a échoué. Vérifie la configuration OAuth2.");
  }
});

app.post("/logout", requireLogin, requireCsrf, (req, res) => {
  req.session.destroy(() => res.json({ ok: true }));
});

app.get("/api/me", requireLogin, async (req, res) => {
  try {
    const user = await discordUserRequest("/users/@me", req.session.accessToken);
    res.json({ user: { username: user.username, avatar: user.avatar }, csrf: req.session.csrf });
  } catch {
    req.session.destroy(() => {});
    res.status(401).json({ error: "Session Discord expirée. Reconnecte-toi." });
  }
});

app.get("/api/guilds", requireLogin, async (req, res) => {
  try {
    const [userGuilds] = await Promise.all([
      discordUserRequest("/users/@me/guilds", req.session.accessToken)
    ]);
    const result = userGuilds
      .filter(g => client.guilds.cache.has(g.id))
      .filter(g => {
        const p = BigInt(g.permissions);
        return (p & PermissionFlagsBits.Administrator) !== 0n ||
               (p & PermissionFlagsBits.ManageGuild) !== 0n;
      })
      .map(g => ({ id: g.id, name: g.name }));
    res.json(result);
  } catch (error) {
    console.error(error);
    res.status(502).json({ error: "Impossible de récupérer tes serveurs Discord." });
  }
});

app.get("/api/guilds/:guildId/channels", requireLogin, async (req, res) => {
  try {
    const guild = client.guilds.cache.get(req.params.guildId);
    if (!guild) return res.status(404).json({ error: "Serveur introuvable ou bot absent." });
    const channels = await guild.channels.fetch();
    res.json(channels
      .filter(c => c && c.isTextBased() && c.guildId === guild.id && typeof c.send === "function")
      .map(c => ({ id: c.id, name: c.name }))
      .sort((a, b) => a.name.localeCompare(b.name)));
  } catch (error) {
    console.error(error);
    res.status(500).json({ error: "Impossible de charger les salons." });
  }
});

app.post("/api/send", requireLogin, requireCsrf, async (req, res) => {
  try {
    const { guildId, channelId, content = "", embed = null } = req.body || {};
    if (typeof guildId !== "string" || typeof channelId !== "string") {
      return res.status(400).json({ error: "Choisis un serveur et un salon." });
    }
    if (typeof content !== "string" || content.length > 2000) {
      return res.status(400).json({ error: "Le texte doit faire au maximum 2 000 caractères." });
    }

    // Vérifie aussi côté serveur les droits réels du bot dans le salon.
    const guild = client.guilds.cache.get(guildId);
    if (!guild) return res.status(403).json({ error: "Le bot n'est pas sur ce serveur." });
    const channel = await guild.channels.fetch(channelId);
    if (!channel || !channel.isTextBased() || typeof channel.send !== "function") {
      return res.status(400).json({ error: "Salon invalide." });
    }
    const me = await guild.members.fetchMe();
    const permissions = channel.permissionsFor(me);
    if (!permissions?.has([PermissionFlagsBits.ViewChannel, PermissionFlagsBits.SendMessages])) {
      return res.status(403).json({ error: "Le bot n'a pas les permissions Voir le salon et Envoyer des messages." });
    }

    const payload = {};
    if (content.trim()) payload.content = content;
    if (embed && typeof embed === "object") {
      const e = new EmbedBuilder();
      if (typeof embed.title === "string" && embed.title.trim()) e.setTitle(embed.title.slice(0, 256));
      if (typeof embed.description === "string" && embed.description.trim()) e.setDescription(embed.description.slice(0, 4096));
      if (typeof embed.color === "string" && /^#[0-9a-fA-F]{6}$/.test(embed.color)) e.setColor(embed.color);
      if (typeof embed.url === "string" && /^https:\/\/\S+$/i.test(embed.url)) e.setURL(embed.url);
      if (typeof embed.footer === "string" && embed.footer.trim()) e.setFooter({ text: embed.footer.slice(0, 2048) });
      if (typeof embed.author === "string" && embed.author.trim()) e.setAuthor({ name: embed.author.slice(0, 256) });
      if (e.data.title || e.data.description || e.data.footer || e.data.author || e.data.url) {
        payload.embeds = [e];
      }
    }
    if (!payload.content && !payload.embeds) return res.status(400).json({ error: "Écris un message ou remplis l'intégration (embed)." });
    await channel.send(payload);
    res.json({ ok: true });
  } catch (error) {
    console.error(error);
    res.status(500).json({ error: "Envoi impossible. Vérifie les permissions et les limites Discord." });
  }
});

app.get("/api/status", (_req, res) => {
  res.json({ ready: client.isReady(), tag: client.user?.tag || null });
});

client.once("ready", () => console.log(`Bot connecté : ${client.user.tag}`));
client.login(process.env.DISCORD_TOKEN).catch(err => {
  console.error("Connexion du bot impossible :", err);
  process.exit(1);
});
app.listen(PORT, () => console.log(`Dashboard disponible sur http://localhost:${PORT}`));
