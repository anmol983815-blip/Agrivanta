// Vercel serverless function: /api/reset
// Lets a farmer or trader set a new password using a one-time code from their agent (or from support).
// Needs two environment variables in Vercel: FIREBASE_SERVICE_ACCOUNT (the JSON key) and ADMIN_EMAIL.
const admin = require("firebase-admin");
const n = x => +x || 0;

function init() {
  if (!admin.apps.length) {
    admin.initializeApp({ credential: admin.credential.cert(JSON.parse(process.env.FIREBASE_SERVICE_ACCOUNT)) });
  }
  return admin;
}

module.exports = async (req, res) => {
  try {
    if (req.method !== "POST") return res.status(405).json({ error: "method" });
    if (!process.env.FIREBASE_SERVICE_ACCOUNT) return res.status(501).json({ error: "not configured" });

    const b = req.body || {};
    const mobile = String(b.mobile || "").replace(/\D/g, "").slice(-10);
    const code = String(b.code || "").toUpperCase().trim();
    const password = String(b.password || "");
    if (!/^[6-9]\d{9}$/.test(mobile) || code.length !== 8 || password.length < 6 || password.length > 64) {
      return res.status(400).json({ error: "bad request" });
    }

    const fb = init(), db = fb.firestore(), auth = fb.auth();
    const fail = () => res.status(400).json({ error: "invalid" });

    const ref = db.collection("resets").doc(code);
    const snap = await ref.get();
    if (!snap.exists) return fail();
    const r = snap.data();
    if (r.used || n(r.exp) < Date.now() || r.mobile !== mobile) return fail();

    let user;
    try { user = await auth.getUserByEmail("91" + mobile + "@agrivanta.app"); } catch (e) { return fail(); }

    // Who made this code? Either the admin, or the agent this person joined with.
    let ok = false;
    const creator = await auth.getUser(r.createdBy).catch(() => null);
    if (creator && r.admin === true && process.env.ADMIN_EMAIL && creator.email === process.env.ADMIN_EMAIL && creator.emailVerified) {
      ok = true;
    } else {
      const inv = await db.collection("invites").doc(String(r.partyCode || "-")).get();
      const d = inv.exists && inv.data();
      if (d && d.used === true && d.uid === user.uid && d.agentId === r.createdBy && d.mobile === mobile) ok = true;
    }
    if (!ok) return fail();

    await auth.updateUser(user.uid, { password });
    await auth.revokeRefreshTokens(user.uid);
    await ref.update({ used: true, usedAt: Date.now() });
    return res.status(200).json({ ok: true });
  } catch (e) {
    console.error(e);
    return res.status(500).json({ error: "server" });
  }
};
