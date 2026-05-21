const express = require("express");
const cors = require("cors");
const dotenv = require("dotenv");
const rateLimit = require("express-rate-limit");

dotenv.config();

const uploadRoutes = require("./routes/upload");

const app = express();
const port = process.env.PORT || 5000;
const allowedOrigins = (process.env.CLIENT_ORIGIN || "http://127.0.0.1:4173")
  .split(",")
  .map((origin) => origin.trim())
  .filter(Boolean);

app.disable("x-powered-by");

app.use((_request, response, next) => {
  response.setHeader("X-Content-Type-Options", "nosniff");
  response.setHeader("Referrer-Policy", "no-referrer");
  next();
});

// Keep CORS scoped to your known frontend origins. For production, set
// CLIENT_ORIGIN to your deployed Firebase Hosting URL.
app.use(cors({
  origin(origin, callback) {
    if (!origin || allowedOrigins.includes(origin)) {
      return callback(null, true);
    }

    return callback(new Error("CORS origin is not allowed."));
  },
  methods: ["POST", "GET"],
  allowedHeaders: ["Content-Type", "Authorization"]
}));

app.use(rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 300,
  standardHeaders: true,
  legacyHeaders: false
}));

app.use(express.json({ limit: "20kb" }));

app.get("/health", (_request, response) => {
  response.json({ ok: true });
});

app.use("/", uploadRoutes);

app.listen(port, () => {
  console.log(`Secure upload backend running on http://localhost:${port}`);
});
