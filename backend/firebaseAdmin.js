const fs = require("fs");
const path = require("path");
const admin = require("firebase-admin");

const defaultServiceAccountPath = path.join(__dirname, "serviceAccountKey.json");
const configuredServiceAccountPath = process.env.FIREBASE_SERVICE_ACCOUNT_PATH
  ? path.resolve(__dirname, process.env.FIREBASE_SERVICE_ACCOUNT_PATH)
  : defaultServiceAccountPath;
const generatedServiceAccountPath = fs
  .readdirSync(__dirname)
  .find((fileName) => fileName.endsWith(".json") && fileName.includes("firebase-adminsdk"));
const serviceAccountPath = fs.existsSync(configuredServiceAccountPath)
  ? configuredServiceAccountPath
  : generatedServiceAccountPath
    ? path.join(__dirname, generatedServiceAccountPath)
    : "";

if (!admin.apps.length) {
  if (serviceAccountPath) {
    // Use the private key JSON downloaded from Firebase Console. This file must
    // never be committed, emailed, or exposed to the frontend.
    const serviceAccount = require(serviceAccountPath);

    admin.initializeApp({
      credential: admin.credential.cert(serviceAccount)
    });
  } else {
    // Production-friendly fallback for Google-hosted environments that expose
    // Application Default Credentials.
    admin.initializeApp({
      credential: admin.credential.applicationDefault()
    });
  }
}

module.exports = {
  admin,
  db: admin.firestore()
};
