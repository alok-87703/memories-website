import { auth } from "./config.js";

const API_BASE_URL = "http://localhost:5000";
const MEMORIES_ENDPOINT = `${API_BASE_URL}/memories`;
const SIGNATURE_ENDPOINT = `${API_BASE_URL}/generate-signature`;
const DELETE_MEMORY_ENDPOINT = `${API_BASE_URL}/delete-memory`;
const IMAGE_PROXY_ENDPOINT = `${API_BASE_URL}/image`;
const MAX_IMAGE_SIZE = 5 * 1024 * 1024;
const ALLOWED_IMAGE_TYPES = new Set(["image/jpeg", "image/png", "image/webp"]);
const ALLOWED_IMAGE_FORMATS = new Set(["jpg", "jpeg", "png", "webp"]);

export async function loadMemories() {
  const idToken = await getCurrentUserToken();
  const response = await fetch(MEMORIES_ENDPOINT, {
    headers: {
      Authorization: `Bearer ${idToken}`
    }
  });

  if (!response.ok) {
    const payload = await response.json().catch(() => ({}));
    throw new Error(payload.error || "Could not load memories.");
  }

  const payload = await response.json();
  return payload.memories || [];
}

export async function uploadMemoryPhoto({ file, title, date }) {
  validateMemoryImage(file);

  const user = auth.currentUser;

  if (!user) {
    throw new Error("You must be logged in to upload photos.");
  }

  const idToken = await user.getIdToken();
  const signatureResponse = await fetch(SIGNATURE_ENDPOINT, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${idToken}`,
      "Content-Type": "application/json"
    },
    body: JSON.stringify({
      fileType: file.type,
      fileSize: file.size,
      fileName: file.name
    })
  });

  if (!signatureResponse.ok) {
    const payload = await signatureResponse.json().catch(() => ({}));
    throw new Error(payload.error || "Could not create a secure upload signature.");
  }

  const { signature, timestamp, cloudName, apiKey, folder, allowedFormats } = await signatureResponse.json();
  const cloudinaryForm = new FormData();
  cloudinaryForm.append("file", file);
  cloudinaryForm.append("api_key", apiKey);
  cloudinaryForm.append("timestamp", timestamp);
  cloudinaryForm.append("signature", signature);
  cloudinaryForm.append("folder", folder);
  cloudinaryForm.append("allowed_formats", allowedFormats);

  // This is a signed upload. The Cloudinary API secret is used only by the
  // Express backend.
  const cloudinaryResponse = await fetch(`https://api.cloudinary.com/v1_1/${cloudName}/image/upload`, {
    method: "POST",
    body: cloudinaryForm
  });

  if (!cloudinaryResponse.ok) {
    const payload = await cloudinaryResponse.json().catch(() => ({}));
    throw new Error(payload.error?.message || "Cloudinary upload failed.");
  }

  const uploadedImage = await cloudinaryResponse.json();
  validateUploadedCloudinaryImage(uploadedImage);

  const createResponse = await fetch(MEMORIES_ENDPOINT, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${idToken}`,
      "Content-Type": "application/json"
    },
    body: JSON.stringify({
      public_id: uploadedImage.public_id,
      asset_id: uploadedImage.asset_id,
      title,
      date
    })
  });

  if (!createResponse.ok) {
    const payload = await createResponse.json().catch(() => ({}));
    throw new Error(payload.error || "Could not save memory metadata.");
  }

  const payload = await createResponse.json();
  return payload.memory.id;
}

export async function requestMemoryDelete(memoryId) {
  const user = auth.currentUser;

  if (!user) {
    throw new Error("You must be logged in to request deletion.");
  }

  const idToken = await user.getIdToken();
  const deleteResponse = await fetch(DELETE_MEMORY_ENDPOINT, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${idToken}`,
      "Content-Type": "application/json"
    },
    body: JSON.stringify({ memoryId })
  });

  const payload = await deleteResponse.json().catch(() => ({}));

  if (!deleteResponse.ok) {
    throw new Error(payload.error || "Could not request memory deletion.");
  }

  return payload;
}

export async function getMemoryImageObjectUrl(memoryId) {
  const user = auth.currentUser;

  if (!user) {
    throw new Error("You must be logged in to view photos.");
  }

  const idToken = await user.getIdToken();
  const imageResponse = await fetch(`${IMAGE_PROXY_ENDPOINT}/${encodeURIComponent(memoryId)}`, {
    headers: {
      Authorization: `Bearer ${idToken}`
    }
  });

  if (!imageResponse.ok) {
    throw new Error("Could not load private memory image.");
  }

  return URL.createObjectURL(await imageResponse.blob());
}

async function getCurrentUserToken() {
  const user = auth.currentUser;

  if (!user) {
    throw new Error("You must be logged in.");
  }

  return user.getIdToken();
}

function validateMemoryImage(file) {
  if (!file || file.size === 0) {
    throw new Error("Choose a photo first.");
  }

  if (file.size > MAX_IMAGE_SIZE) {
    throw new Error("Image must be 5MB or smaller.");
  }

  if (!ALLOWED_IMAGE_TYPES.has(file.type)) {
    throw new Error("Only JPG, PNG, and WEBP images are allowed.");
  }
}

function validateUploadedCloudinaryImage(uploadedImage) {
  if (!uploadedImage?.public_id) {
    throw new Error("Cloudinary upload did not return a public_id.");
  }

  if (!ALLOWED_IMAGE_FORMATS.has(uploadedImage.format)) {
    throw new Error("Cloudinary returned an unsupported image format.");
  }

  if (!Number.isFinite(uploadedImage.bytes) || uploadedImage.bytes > MAX_IMAGE_SIZE) {
    throw new Error("Cloudinary image exceeds the 5MB limit.");
  }
}
