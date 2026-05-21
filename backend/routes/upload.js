const express = require("express");
const cloudinary = require("cloudinary").v2;
const rateLimit = require("express-rate-limit");
const { Readable } = require("stream");
const { admin, db } = require("../firebaseAdmin");
const { verifyUser } = require("../middleware/verifyUser");

const router = express.Router();
const USERS_COLLECTION = "users";
const MEMORIES_COLLECTION = "memories";
const MAX_IMAGE_SIZE = 5 * 1024 * 1024;
const ALLOWED_MIME_TYPES = new Set(["image/jpeg", "image/png", "image/webp"]);
const ALLOWED_FORMATS = new Set(["jpg", "jpeg", "png", "webp"]);
const CLOUDINARY_ALLOWED_FORMATS = "jpg,jpeg,png,webp";
const CLOUDINARY_FOLDER = process.env.CLOUDINARY_UPLOAD_FOLDER || "memory-website";

cloudinary.config({
  cloud_name: process.env.CLOUDINARY_CLOUD_NAME,
  api_key: process.env.CLOUDINARY_API_KEY,
  api_secret: process.env.CLOUDINARY_API_SECRET
});

const uploadLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 20,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: "Too many upload attempts. Please wait and try again." }
});

const deleteLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 40,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: "Too many delete requests. Please wait and try again." }
});

const proxyLimiter = rateLimit({
  windowMs: 60 * 1000,
  limit: 120,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: "Too many image requests. Please wait and try again." }
});

const readLimiter = rateLimit({
  windowMs: 60 * 1000,
  limit: 120,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: "Too many memory requests. Please wait and try again." }
});

router.get("/memories", readLimiter, verifyUser, requireKnownUser, async (_request, response) => {
  try {
    const snapshot = await db.collection(MEMORIES_COLLECTION).orderBy("date", "desc").get();
    const memories = snapshot.docs.map((doc) => sanitizeMemory(doc.id, doc.data()));

    return response.json({ memories });
  } catch (error) {
    return response.status(500).json({ error: "Could not load memories." });
  }
});

router.post("/generate-signature", uploadLimiter, verifyUser, requireKnownUser, requireAdmin, async (request, response) => {
  try {
    ensureCloudinaryConfigured();
    validateUploadRequest(request.body);

    const timestamp = Math.round(Date.now() / 1000);
    const signedParams = {
      timestamp,
      folder: CLOUDINARY_FOLDER,
      allowed_formats: CLOUDINARY_ALLOWED_FORMATS
    };

    // The API secret is used only on the server. The browser receives a
    // short-lived signature for the exact upload parameters it is allowed to use.
    const signature = cloudinary.utils.api_sign_request(
      signedParams,
      process.env.CLOUDINARY_API_SECRET
    );

    return response.json({
      signature,
      timestamp,
      cloudName: process.env.CLOUDINARY_CLOUD_NAME,
      apiKey: process.env.CLOUDINARY_API_KEY,
      folder: CLOUDINARY_FOLDER,
      allowedFormats: CLOUDINARY_ALLOWED_FORMATS
    });
  } catch (error) {
    return response.status(error.status || 400).json({
      error: error.message || "Could not generate upload signature."
    });
  }
});

router.post("/memories", uploadLimiter, verifyUser, requireKnownUser, requireAdmin, async (request, response) => {
  const { public_id: publicId, asset_id: assetId, title, date } = request.body || {};

  try {
    ensureCloudinaryConfigured();
    validateMemoryPayload({ publicId, title, date });

    const cloudinaryResource = await cloudinary.api.resource(publicId, {
      resource_type: "image"
    });

    if (assetId && cloudinaryResource.asset_id !== assetId) {
      return response.status(400).json({ error: "Cloudinary asset verification failed." });
    }

    validateCloudinaryResource(cloudinaryResource);

    const memoryReference = db.collection(MEMORIES_COLLECTION).doc();
    const memory = {
      imageUrl: `/image/${memoryReference.id}`,
      public_id: publicId,
      title: title.trim(),
      date,
      createdBy: request.user.uid,
      deleteRequests: [],
      asset_id: cloudinaryResource.asset_id || assetId || null,
      imageFormat: cloudinaryResource.format,
      imageBytes: cloudinaryResource.bytes,
      createdAt: admin.firestore.FieldValue.serverTimestamp()
    };

    await memoryReference.set(memory);

    return response.status(201).json({
      memory: sanitizeMemory(memoryReference.id, memory)
    });
  } catch (error) {
    if (publicId && error.status === 400) {
      await cloudinary.uploader.destroy(publicId, { resource_type: "image" }).catch(() => {});
    }

    return response.status(error.status || 500).json({
      error: error.message || "Could not save memory."
    });
  }
});

router.post("/delete-memory", deleteLimiter, verifyUser, requireKnownUser, async (request, response) => {
  try {
    ensureCloudinaryConfigured();

    const { memoryId } = request.body || {};

    if (!memoryId || typeof memoryId !== "string") {
      return response.status(400).json({ error: "A valid memoryId is required." });
    }

    const knownUserIds = await getKnownUserIds();
    const memoryReference = db.collection(MEMORIES_COLLECTION).doc(memoryId);

    const deleteState = await db.runTransaction(async (transaction) => {
      const memorySnapshot = await transaction.get(memoryReference);

      if (!memorySnapshot.exists) {
        return { status: "missing" };
      }

      const memory = memorySnapshot.data();
      const currentRequests = Array.isArray(memory.deleteRequests)
        ? memory.deleteRequests.filter((uid) => knownUserIds.includes(uid))
        : [];
      const nextRequests = currentRequests.includes(request.user.uid)
        ? currentRequests
        : [...currentRequests, request.user.uid];
      const approved = knownUserIds.every((uid) => nextRequests.includes(uid));

      transaction.update(memoryReference, {
        deleteRequests: nextRequests,
        deleteRequestedAt: admin.firestore.FieldValue.serverTimestamp(),
        ...(approved ? { deleteApprovedAt: admin.firestore.FieldValue.serverTimestamp() } : {})
      });

      return {
        status: approved ? "approved" : "pending",
        alreadyRequested: currentRequests.includes(request.user.uid),
        approvalCount: nextRequests.length,
        requiredApprovals: knownUserIds.length,
        publicId: memory.public_id
      };
    });

    if (deleteState.status === "missing") {
      return response.status(404).json({ error: "Memory not found or already deleted." });
    }

    if (deleteState.status === "approved") {
      if (!deleteState.publicId) {
        return response.status(409).json({ error: "Memory is missing its Cloudinary public_id." });
      }

      await cloudinary.uploader.destroy(deleteState.publicId, {
        resource_type: "image",
        invalidate: true
      });
      await memoryReference.delete();

      return response.json({
        status: "deleted",
        approvalCount: deleteState.requiredApprovals,
        requiredApprovals: deleteState.requiredApprovals
      });
    }

    return response.json({
      status: deleteState.alreadyRequested ? "already_requested" : "pending",
      approvalCount: deleteState.approvalCount,
      requiredApprovals: deleteState.requiredApprovals
    });
  } catch (error) {
    return response.status(error.status || 500).json({
      error: error.message || "Could not request memory deletion."
    });
  }
});

router.get("/image/:id", proxyLimiter, verifyUser, requireKnownUser, async (request, response) => {
  try {
    const memorySnapshot = await db.collection(MEMORIES_COLLECTION).doc(request.params.id).get();

    if (!memorySnapshot.exists) {
      return response.status(404).json({ error: "Memory image not found." });
    }

    const memory = memorySnapshot.data();

    if (!memory.public_id) {
      return response.status(404).json({ error: "Memory image is missing its Cloudinary public_id." });
    }

    const cloudinaryUrl = cloudinary.url(memory.public_id, {
      secure: true,
      resource_type: "image"
    });
    const cloudinaryResponse = await fetch(cloudinaryUrl);

    if (!cloudinaryResponse.ok || !cloudinaryResponse.body) {
      return response.status(502).json({ error: "Could not load the image from Cloudinary." });
    }

    const contentType = cloudinaryResponse.headers.get("content-type") || "application/octet-stream";

    if (!contentType.startsWith("image/")) {
      return response.status(502).json({ error: "Cloudinary did not return an image." });
    }

    response.setHeader("Content-Type", contentType);
    response.setHeader("Cache-Control", "private, max-age=300, stale-while-revalidate=60");
    Readable.fromWeb(cloudinaryResponse.body).pipe(response);
  } catch (error) {
    return response.status(error.status || 401).json({
      error: error.message || "Could not load memory image."
    });
  }
});

async function requireKnownUser(request, response, next) {
  try {
    const profile = await db.collection(USERS_COLLECTION).doc(request.user.uid).get();

    if (!profile.exists) {
      return response.status(403).json({ error: "This account is not allowed to access the memory website." });
    }

    const knownUserIds = await getKnownUserIds();

    if (!knownUserIds.includes(request.user.uid)) {
      return response.status(403).json({ error: "This account is not one of the two approved users." });
    }

    request.profile = profile.data();
    request.knownUserIds = knownUserIds;
    return next();
  } catch (error) {
    return response.status(error.status || 500).json({ error: error.message || "Could not verify user access." });
  }
}

function requireAdmin(request, response, next) {
  if (request.profile?.role !== "admin") {
    return response.status(403).json({ error: "Only the admin can upload memories." });
  }

  return next();
}

async function getKnownUserIds() {
  const configuredUserIds = (process.env.ALLOWED_USER_IDS || "")
    .split(",")
    .map((uid) => uid.trim())
    .filter(Boolean);

  if (configuredUserIds.length > 0) {
    if (configuredUserIds.length !== 2) {
      const error = new Error("ALLOWED_USER_IDS must contain exactly two Firebase UIDs.");
      error.status = 500;
      throw error;
    }

    return configuredUserIds;
  }

  const usersSnapshot = await db.collection(USERS_COLLECTION).get();
  const userIds = usersSnapshot.docs.map((doc) => doc.id);

  if (userIds.length !== 2) {
    const error = new Error("The users collection must contain exactly two approved user documents.");
    error.status = 500;
    throw error;
  }

  return userIds;
}

function ensureCloudinaryConfigured() {
  if (!process.env.CLOUDINARY_CLOUD_NAME || !process.env.CLOUDINARY_API_KEY || !process.env.CLOUDINARY_API_SECRET) {
    const error = new Error("Cloudinary environment variables are not configured.");
    error.status = 500;
    throw error;
  }
}

function validateUploadRequest({ fileType, fileSize } = {}) {
  if (!ALLOWED_MIME_TYPES.has(fileType)) {
    const error = new Error("Only JPG, PNG, and WEBP images are allowed.");
    error.status = 400;
    throw error;
  }

  if (!Number.isFinite(fileSize) || fileSize <= 0 || fileSize > MAX_IMAGE_SIZE) {
    const error = new Error("Image must be 5MB or smaller.");
    error.status = 400;
    throw error;
  }
}

function validateMemoryPayload({ publicId, title, date }) {
  if (!publicId || typeof publicId !== "string" || publicId.length > 255) {
    const error = new Error("A valid Cloudinary public_id is required.");
    error.status = 400;
    throw error;
  }

  if (!title || typeof title !== "string" || title.trim().length > 140) {
    const error = new Error("A title between 1 and 140 characters is required.");
    error.status = 400;
    throw error;
  }

  if (!/^\d{4}-\d{2}-\d{2}$/.test(date || "")) {
    const error = new Error("A valid YYYY-MM-DD date is required.");
    error.status = 400;
    throw error;
  }
}

function validateCloudinaryResource(resource) {
  if (resource.resource_type !== "image" || !ALLOWED_FORMATS.has(resource.format)) {
    const error = new Error("Cloudinary asset must be a JPG, PNG, or WEBP image.");
    error.status = 400;
    throw error;
  }

  if (!Number.isFinite(resource.bytes) || resource.bytes > MAX_IMAGE_SIZE) {
    const error = new Error("Cloudinary asset exceeds the 5MB limit.");
    error.status = 400;
    throw error;
  }
}

function sanitizeMemory(id, memory) {
  return {
    id,
    imageUrl: `/image/${id}`,
    title: memory.title,
    date: memory.date,
    createdBy: memory.createdBy,
    deleteRequests: Array.isArray(memory.deleteRequests) ? memory.deleteRequests : []
  };
}

module.exports = router;
