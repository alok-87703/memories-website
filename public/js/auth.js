import { loginWithEmail, watchAuth } from "../../src/firebase/auth.js";

const loginForm = document.querySelector("[data-login-form]");
const emailInput = document.querySelector("[data-email]");
const passwordInput = document.querySelector("[data-password]");
const errorBox = document.querySelector("[data-login-error]");
const submitButton = document.querySelector("[data-login-submit]");

watchAuth((user) => {
  if (user) {
    window.location.replace("./home.html");
  }
});

loginForm?.addEventListener("submit", async (event) => {
  event.preventDefault();
  errorBox.textContent = "";
  submitButton.disabled = true;
  submitButton.textContent = "Opening memories...";

  try {
    await loginWithEmail(emailInput.value.trim(), passwordInput.value);
    window.location.replace("./home.html");
  } catch (error) {
    errorBox.textContent = readableAuthError(error.code);
  } finally {
    submitButton.disabled = false;
    submitButton.textContent = "Log in";
  }
});

function readableAuthError(code) {
  const messages = {
    "auth/invalid-email": "Please enter a valid email address.",
    "auth/invalid-credential": "That email or password is not correct.",
    "auth/user-disabled": "This account has been disabled.",
    "auth/too-many-requests": "Too many attempts. Please wait and try again."
  };

  return messages[code] || "Login failed. Please check your details and try again.";
}
