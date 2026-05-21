const { admin } = require("../firebaseAdmin");

async function verifyUser(request, response, next) {
  try {
    const authHeader = request.headers.authorization || "";
    const [scheme, token] = authHeader.split(" ");

    if (scheme !== "Bearer" || !token) {
      return response.status(401).json({ error: "Missing Firebase ID token." });
    }

    // verifyIdToken rejects invalid, revoked, malformed, and expired tokens.
    request.user = await admin.auth().verifyIdToken(token);
    return next();
  } catch (error) {
    return response.status(401).json({ error: "Invalid or expired Firebase ID token." });
  }
}

module.exports = {
  verifyUser
};
