import { getCurrentUserProfile, isAdmin, logout, watchAuth } from "../../src/firebase/auth.js";
import {
  getMemoryImageObjectUrl,
  loadMemories,
  requestMemoryDelete,
  uploadMemoryPhoto
} from "../../src/firebase/db.js";

const MAX_IMAGE_SIZE = 5 * 1024 * 1024;
const ALLOWED_IMAGE_TYPES = new Set(["image/jpeg", "image/png", "image/webp"]);

const state = {
  user: null,
  profile: null,
  memories: [],
  isLoadingGallery: true,
  isUploading: false,
  eventsBound: false
};

const imageObjectUrls = new Map();
const pendingDeleteRetries = new Set();

const elements = {
  adminBadge: document.querySelector("[data-admin-badge]"),
  friendName: document.querySelector("[data-friend-name]"),
  gallery: document.querySelector("[data-gallery]"),
  logoutButton: document.querySelector("[data-logout]"),
  photoForm: document.querySelector("[data-photo-form]"),
  photoInput: document.querySelector("[data-photo-input]"),
  titleInput: document.querySelector("[data-title-input]"),
  dateInput: document.querySelector("[data-date-input]"),
  uploadSection: document.querySelector("[data-upload-section]"),
  viewerNote: document.querySelector("[data-viewer-note]"),
  uploadSubmit: document.querySelector("[data-upload-submit]"),
  uploadLabel: document.querySelector("[data-upload-label]"),
  uploadSpinner: document.querySelector("[data-upload-spinner]"),
  fileName: document.querySelector("[data-file-name]"),
  refreshGallery: document.querySelector("[data-refresh-gallery]"),
  status: document.querySelector("[data-status]")
};

watchAuth(async (user) => {
  if (!user) {
    window.location.replace("./index.html");
    return;
  }

  state.user = user;
  state.profile = await getCurrentUserProfile(user.uid);

  if (!state.profile) {
    await logout();
    window.location.replace("./index.html");
    return;
  }

  hydrateUserUi();
  setTodayAsDefaultDate();
  bindEvents();
  await refreshGallery({ showSkeleton: true });
});

function bindEvents() {
  if (state.eventsBound) {
    return;
  }

  state.eventsBound = true;

  elements.logoutButton?.addEventListener("click", async () => {
    await logout();
    window.location.replace("./index.html");
  });

  elements.refreshGallery?.addEventListener("click", () => {
    refreshGallery({ showSkeleton: true });
  });

  elements.photoInput?.addEventListener("change", () => {
    const file = elements.photoInput.files?.[0];

    if (!file) {
      elements.fileName.textContent = "Choose a JPG, PNG, or WEBP under 5MB";
      return;
    }

    try {
      validateSelectedImage(file);
      elements.fileName.textContent = `${file.name} - ${formatBytes(file.size)}`;
    } catch (error) {
      elements.photoInput.value = "";
      elements.fileName.textContent = "Choose a JPG, PNG, or WEBP under 5MB";
      showStatus(error.message, "error");
    }
  });

  elements.photoForm?.addEventListener("submit", handleUploadSubmit);
}

function hydrateUserUi() {
  const admin = isAdmin(state.profile);

  elements.friendName.textContent = state.profile.displayName || state.user.email;
  elements.adminBadge.hidden = !admin;
  elements.uploadSection.hidden = !admin;
  elements.viewerNote.hidden = admin;
}

async function handleUploadSubmit(event) {
  event.preventDefault();

  if (!state.user) {
    showStatus("Please log in again before uploading.", "error");
    return;
  }

  if (!isAdmin(state.profile)) {
    showStatus("Only the admin account can upload photos.", "error");
    return;
  }

  const file = elements.photoInput.files?.[0];
  const title = elements.titleInput.value.trim();
  const date = elements.dateInput.value;

  try {
    validateUploadForm({ file, title, date });
    setUploadState(true);

    await uploadMemoryPhoto({ file, title, date });

    elements.photoForm.reset();
    elements.fileName.textContent = "Choose a JPG, PNG, or WEBP under 5MB";
    setTodayAsDefaultDate();
    showStatus("Photo uploaded privately.", "success");
    await refreshGallery({ showSkeleton: true });
  } catch (error) {
    showStatus(error.message || "Upload failed. Please try again.", "error");
  } finally {
    setUploadState(false);
  }
}

async function refreshGallery({ showSkeleton = false } = {}) {
  if (showSkeleton) {
    state.isLoadingGallery = true;
    renderGallerySkeleton();
  }

  try {
    state.memories = await loadMemories();
    state.isLoadingGallery = false;
    await renderGallery();
  } catch (error) {
    state.isLoadingGallery = false;
    renderGalleryError(error.message || "Could not load memories.");
  }
}

async function renderGallery() {
  revokeImageObjectUrls();
  elements.gallery.innerHTML = "";

  if (state.memories.length === 0) {
    elements.gallery.append(createEmptyGallery());
    return;
  }

  for (const memory of state.memories) {
    elements.gallery.append(await createMemoryCard(memory));
  }
}

async function createMemoryCard(memory) {
  const card = document.createElement("article");
  card.className = "memory-card";
  card.dataset.memoryId = memory.id;

  const imageWrap = document.createElement("div");
  imageWrap.className = "memory-card__image";
  imageWrap.append(createImageSkeleton());

  const title = memory.title || "A quiet little memory";
  const imageUrl = await loadMemoryImage(memory.id);
  imageWrap.innerHTML = "";

  if (imageUrl) {
    const image = document.createElement("img");
    image.src = imageUrl;
    image.alt = title;
    image.loading = "lazy";
    imageWrap.append(image);
  } else {
    const fallback = document.createElement("div");
    fallback.className = "memory-card__placeholder";
    fallback.textContent = "Private image unavailable";
    imageWrap.append(fallback);
  }

  const body = document.createElement("div");
  body.className = "memory-card__body";

  const heading = document.createElement("h3");
  heading.textContent = title;

  const date = document.createElement("time");
  date.dateTime = memory.date || "";
  date.textContent = formatDate(memory.date);

  const status = createDeleteStatus(memory);
  const action = createDeleteAction(memory);

  body.append(heading, date, status, action);
  card.append(imageWrap, body);

  return card;
}

async function loadMemoryImage(memoryId) {
  try {
    const objectUrl = await getMemoryImageObjectUrl(memoryId);
    imageObjectUrls.set(memoryId, objectUrl);
    return objectUrl;
  } catch (error) {
    showStatus(error.message || "Could not load a private image.", "error");
    return "";
  }
}

function createDeleteStatus(memory) {
  const deleteRequests = getDeleteRequests(memory);
  const userRequested = deleteRequests.includes(state.user.uid);
  const status = document.createElement("span");
  status.className = "status-badge";

  if (deleteRequests.length >= 2) {
    status.classList.add("status-badge--danger");
    status.textContent = "Both approvals received";
    queueApprovedDeletion(memory.id);
    return status;
  }

  if (userRequested) {
    status.classList.add("status-badge--waiting");
    status.textContent = "Waiting for other user approval";
    return status;
  }

  status.textContent = `${deleteRequests.length}/2 delete approvals`;
  return status;
}

function createDeleteAction(memory) {
  const deleteRequests = getDeleteRequests(memory);
  const userRequested = deleteRequests.includes(state.user.uid);

  if (deleteRequests.length >= 2) {
    const removing = document.createElement("span");
    removing.className = "card-note danger";
    removing.textContent = "Removing...";
    return removing;
  }

  if (userRequested) {
    const waiting = document.createElement("span");
    waiting.className = "card-note";
    waiting.textContent = "Waiting for other user approval";
    return waiting;
  }

  const button = document.createElement("button");
  button.className = "danger-button";
  button.type = "button";
  button.textContent = "Request Delete";
  button.addEventListener("click", () => handleDeleteRequest(memory.id, button));
  return button;
}

async function handleDeleteRequest(memoryId, button) {
  button.disabled = true;
  button.textContent = "Requesting...";

  try {
    const result = await requestMemoryDelete(memoryId);

    if (result.status === "deleted") {
      showStatus("Deleted after both approvals.", "success");
    } else {
      showStatus("Delete request saved. Waiting for the other user.", "success");
    }

    await refreshGallery();
  } catch (error) {
    button.disabled = false;
    button.textContent = "Request Delete";
    showStatus(error.message || "Could not request deletion.", "error");
  }
}

function queueApprovedDeletion(memoryId) {
  if (pendingDeleteRetries.has(memoryId)) {
    return;
  }

  pendingDeleteRetries.add(memoryId);
  window.setTimeout(async () => {
    try {
      const result = await requestMemoryDelete(memoryId);

      if (result.status === "deleted") {
        showStatus("Deleted after both approvals.", "success");
        await refreshGallery();
      }
    } catch (error) {
      showStatus(error.message || "Could not finish approved deletion.", "error");
    } finally {
      pendingDeleteRetries.delete(memoryId);
    }
  }, 250);
}

function renderGallerySkeleton() {
  revokeImageObjectUrls();
  elements.gallery.innerHTML = "";

  for (let index = 0; index < 6; index += 1) {
    const skeleton = document.createElement("article");
    skeleton.className = "memory-card memory-card--loading";
    skeleton.innerHTML = `
      <div class="skeleton skeleton-image"></div>
      <div class="memory-card__body">
        <div class="skeleton skeleton-line skeleton-line--wide"></div>
        <div class="skeleton skeleton-line"></div>
        <div class="skeleton skeleton-pill"></div>
      </div>
    `;
    elements.gallery.append(skeleton);
  }
}

function renderGalleryError(message) {
  revokeImageObjectUrls();
  elements.gallery.innerHTML = "";

  const errorState = document.createElement("div");
  errorState.className = "empty-state empty-state--error";
  errorState.innerHTML = `
    <h3>Could not load the gallery</h3>
    <p>${escapeHtml(message)}</p>
  `;
  elements.gallery.append(errorState);
}

function createEmptyGallery() {
  const empty = document.createElement("div");
  empty.className = "empty-state";
  empty.innerHTML = `
    <h3>No photos yet</h3>
    <p>The first memory will appear here after the admin uploads a private photo.</p>
  `;
  return empty;
}

function createImageSkeleton() {
  const skeleton = document.createElement("div");
  skeleton.className = "skeleton skeleton-image";
  return skeleton;
}

function validateUploadForm({ file, title, date }) {
  validateSelectedImage(file);

  if (!title) {
    throw new Error("Add a title for this memory.");
  }

  if (title.length > 140) {
    throw new Error("Title must be 140 characters or fewer.");
  }

  if (!date) {
    throw new Error("Choose a date for this memory.");
  }
}

function validateSelectedImage(file) {
  if (!file) {
    throw new Error("Choose a photo first.");
  }

  if (!ALLOWED_IMAGE_TYPES.has(file.type)) {
    throw new Error("Only JPG, PNG, and WEBP images are allowed.");
  }

  if (file.size > MAX_IMAGE_SIZE) {
    throw new Error("Image must be 5MB or smaller.");
  }
}

function setUploadState(isUploading) {
  state.isUploading = isUploading;
  elements.uploadSubmit.disabled = isUploading;
  elements.photoInput.disabled = isUploading;
  elements.titleInput.disabled = isUploading;
  elements.dateInput.disabled = isUploading;
  elements.uploadSpinner.hidden = !isUploading;
  elements.uploadLabel.textContent = isUploading ? "Uploading..." : "Upload Photo";
}

function setTodayAsDefaultDate() {
  if (!elements.dateInput || elements.dateInput.value) {
    return;
  }

  elements.dateInput.value = new Date().toISOString().slice(0, 10);
}

function getDeleteRequests(memory) {
  return Array.isArray(memory.deleteRequests) ? memory.deleteRequests : [];
}

function formatDate(value) {
  if (!value) {
    return "A day worth remembering";
  }

  return new Intl.DateTimeFormat("en", {
    day: "numeric",
    month: "short",
    year: "numeric"
  }).format(new Date(`${value}T00:00:00`));
}

function formatBytes(bytes) {
  if (bytes < 1024 * 1024) {
    return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  }

  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function showStatus(message, tone = "info") {
  elements.status.textContent = message;
  elements.status.dataset.tone = tone;

  window.clearTimeout(showStatus.timeout);
  showStatus.timeout = window.setTimeout(() => {
    if (elements.status.textContent === message) {
      elements.status.textContent = "";
      elements.status.dataset.tone = "";
    }
  }, 4200);
}

function revokeImageObjectUrls() {
  imageObjectUrls.forEach((url) => URL.revokeObjectURL(url));
  imageObjectUrls.clear();
}

function escapeHtml(value) {
  return String(value)
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#039;");
}
