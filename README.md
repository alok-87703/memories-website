# Private Memory Website

A production-ready private memory website for two Firebase Auth users. The
frontend stays HTML/CSS/vanilla JS, while sensitive work runs through a secured
Node.js + Express backend using Firebase Admin SDK and Cloudinary signed uploads.

## Architecture

```text
public/
  index.html
  home.html
  css/style.css
  js/app.js
  js/auth.js
src/firebase/
  config.js
  auth.js
  db.js
backend/
  firebaseAdmin.js
  middleware/verifyUser.js
  routes/upload.js
  server.js
  .env
  serviceAccountKey.json
  package.json
firestore.rules
firebase.json
```

## Install

```bash
cd backend
npm install express cors dotenv cloudinary firebase-admin express-rate-limit
```

Run locally:

```bash
cd backend
npm run dev
```

Serve the frontend from the project root:

```bash
python -m http.server 4173
```

Open:

```text
http://127.0.0.1:4173/public/index.html
```

## Firebase Admin Setup

1. Open Firebase Console.
2. Go to Project Settings.
3. Open Service Accounts.
4. Click Generate New Private Key.
5. Save the downloaded JSON as:

```text
backend/serviceAccountKey.json
```

This file is ignored by git. Never commit it.

The backend also supports:

```env
FIREBASE_SERVICE_ACCOUNT_PATH=./serviceAccountKey.json
```

## Environment

Fill `backend/.env`:

```env
CLOUDINARY_CLOUD_NAME=your_cloud_name
CLOUDINARY_API_KEY=your_api_key
CLOUDINARY_API_SECRET=your_api_secret
CLOUDINARY_UPLOAD_FOLDER=memory-website
PORT=5000
CLIENT_ORIGIN=http://127.0.0.1:4173
ALLOWED_USER_IDS=adminFirebaseUid,friendFirebaseUid
FIREBASE_SERVICE_ACCOUNT_PATH=./serviceAccountKey.json
```

For production, set `CLIENT_ORIGIN` to your deployed frontend origin. For
multiple origins, separate them with commas.

## Firebase Data

Create exactly two user documents:

```js
// users/{adminFirebaseUid}
{
  displayName: "Your Name",
  role: "admin"
}

// users/{friendFirebaseUid}
{
  displayName: "Best Friend",
  role: "viewer"
}
```

Memory documents are created only by the backend:

```js
{
  imageUrl: "/image/{memoryId}",
  public_id: "cloudinary_public_id",
  title: "A tiny sentence for this day",
  date: "2026-05-21",
  createdBy: "adminFirebaseUid",
  deleteRequests: []
}
```

## Exact Replacements

Remove all unsigned Cloudinary upload code from frontend files:

```js
upload_preset: "unsigned_preset"
```

```js
fetch("https://api.cloudinary.com/v1_1/<cloud>/image/upload", {
  method: "POST",
  body: unsignedFormData
});
```

Remove direct browser memory deletion:

```js
deleteDoc(doc(db, "memories", memory.id));
```

Remove direct browser memory creation:

```js
addDoc(collection(db, "memories"), memoryPayload);
```

Use these frontend helpers instead:

```js
uploadMemoryPhoto({ file, title, date });
requestMemoryDelete(memoryId);
getMemoryImageObjectUrl(memoryId);
```

## Secure Backend Routes

Every sensitive route requires:

```http
Authorization: Bearer <firebase-id-token>
```

Routes:

```text
GET  /memories
POST /generate-signature
POST /memories
POST /delete-memory
GET  /image/:id
```

`verifyUser()` reads the Bearer token, calls
`admin.auth().verifyIdToken()`, rejects missing/invalid/expired tokens, and
attaches the decoded user to `req.user`.

## Upload Flow

1. Admin selects JPG, PNG, or WEBP up to 5MB.
2. Frontend gets `currentUser.getIdToken()`.
3. Frontend calls `POST /generate-signature` with file type and size.
4. Backend verifies Firebase token, known user, admin role, MIME type, and size.
5. Backend signs Cloudinary params with `CLOUDINARY_API_SECRET`.
6. Frontend uploads directly to Cloudinary using the signed params.
7. Frontend calls `POST /memories`.
8. Backend verifies the Cloudinary asset, then creates the Firestore memory doc.

The Cloudinary API secret is never exposed to frontend code.

## Image Privacy Proxy

The UI does not put Cloudinary CDN URLs in `<img src>`.

The frontend calls:

```text
GET /image/:id
```

The backend verifies the Firebase token, loads the memory doc, fetches the image
from Cloudinary by `public_id`, and streams it back with private cache headers.

## Dual Approval Delete

1. User clicks `Request Delete`.
2. Backend adds their UID to `deleteRequests`.
3. Duplicate requests from the same UID are ignored.
4. After both allowed UIDs approve, backend runs:

```js
cloudinary.uploader.destroy(public_id, {
  resource_type: "image",
  invalidate: true
});
```

5. Backend deletes the Firestore memory document.

UI states:

```text
Request Delete
Waiting for other user
Approved by both. Removing...
Deleted
```

## Firestore Rules

Deploy:

```bash
firebase deploy --only firestore:rules
```

Rules prevent anonymous access, direct browser memory creation, direct browser
memory updates, direct `deleteRequests` edits, direct `imageUrl`/`public_id`
changes, and direct browser deletion.

## Production Deployment

1. Deploy the backend to a Node.js host such as Cloud Run, Render, Railway, or
   another HTTPS server.
2. Set all backend environment variables in the host dashboard.
3. Store the Firebase service account as a protected secret, not in source.
4. Update `API_BASE_URL` in `src/firebase/db.js` to your backend HTTPS URL.
5. Set `CLIENT_ORIGIN` to your production frontend URL.
6. Deploy Firebase Hosting:

```bash
firebase deploy --only hosting
```

## Security Checklist

- Firebase Admin SDK initializes in `backend/firebaseAdmin.js`.
- `verifyUser()` protects all sensitive backend routes.
- Firebase ID tokens are sent before every backend request.
- `CLOUDINARY_API_SECRET` exists only in `.env`.
- No unsigned upload preset exists in frontend code.
- Memory creation and deletion are backend-controlled.
- Browser clients cannot directly delete memory docs.
- Image delivery uses `/image/:id` proxy.
- Upload, delete, and proxy routes are rate-limited.
- `backend/.env`, `backend/serviceAccountKey.json`, and generated service
  account JSON files are ignored by git.
