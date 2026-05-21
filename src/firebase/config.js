import { initializeApp } from "https://www.gstatic.com/firebasejs/10.12.5/firebase-app.js";
import { getAuth } from "https://www.gstatic.com/firebasejs/10.12.5/firebase-auth.js";
import { getFirestore } from "https://www.gstatic.com/firebasejs/10.12.5/firebase-firestore.js";

// Firebase config is safe to keep in the frontend. Protect private content with
// Authentication, Firestore rules, and Storage rules, not by hiding this object.
const firebaseConfig = {
  apiKey: "AIzaSyDUHYmwSN85moAGEx9dCcVkap4xCDyuKfE",
  authDomain: "memories-website-34e96.firebaseapp.com",
  projectId: "memories-website-34e96",
  storageBucket: "memories-website-34e96.firebasestorage.app",
  messagingSenderId: "758156616914",
  appId: "1:758156616914:web:41a454681cdff70695790b"
};

export const app = initializeApp(firebaseConfig);
export const auth = getAuth(app);
export const db = getFirestore(app);
