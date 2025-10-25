import express from "express";
import cors from "cors";
import axios from "axios";
import mongoose from "mongoose";
import dotenv from "dotenv";
import jwt from "jsonwebtoken";
import bcrypt from "bcryptjs";

dotenv.config();

const app = express();
app.use(cors());
app.use(express.json());

// =================================
// 🧱 DATABASE CONNECTION
// =================================
mongoose
  .connect(process.env.MONGO_URI, {
    useNewUrlParser: true,
    useUnifiedTopology: true,
  })
  .then(() => console.log("✅ Connected to MongoDB Atlas"))
  .catch((err) => console.error("❌ MongoDB connection error:", err));

// =================================
// 🧩 MODELS
// =================================
const ChatSchema = new mongoose.Schema({
  sessionId: String,
  userMessage: String,
  aiReply: String,
  timestamp: { type: Date, default: Date.now },
});

const InterpretationSchema = new mongoose.Schema({
  test: String,
  value: Number,
  unit: String,
  category: String,
  createdAt: { type: Date, default: Date.now },
});

const AdminSchema = new mongoose.Schema({
  email: { type: String, required: true, unique: true },
  passwordHash: { type: String, required: true },
});

const Chat = mongoose.model("Chat", ChatSchema);
const Interpretation = mongoose.model("Interpretation", InterpretationSchema);
const Admin = mongoose.model("Admin", AdminSchema);

// =================================
// 🧠 MEMORY STORAGE
// =================================
const memory = new Map();

function remember(sessionId, role, content) {
  if (!memory.has(sessionId)) memory.set(sessionId, []);
  const history = memory.get(sessionId);
  history.push({ role, content });
  if (history.length > 10) history.shift();
  memory.set(sessionId, history);
  return history;
}

// =================================
// 🔐 JWT SETUP
// =================================
const JWT_SECRET = process.env.JWT_SECRET || "techaiq_secret_key";

// Verify JWT middleware
function verifyToken(req, res, next) {
  const authHeader = req.headers.authorization;
  if (!authHeader)
    return res.status(401).json({ error: "Missing token" });

  const token = authHeader.split(" ")[1];
  try {
    const decoded = jwt.verify(token, JWT_SECRET);
    req.user = decoded;
    next();
  } catch (err) {
    return res.status(403).json({ error: "Invalid or expired token" });
  }
}

// =================================
// 👑 INITIAL ADMIN CREATION
// =================================
async function ensureAdminExists() {
  const existingAdmin = await Admin.findOne({ email: "admin@techaiq.com" });
  if (!existingAdmin) {
    const passwordHash = await bcrypt.hash("TechAIQ2025!", 10);
    await Admin.create({ email: "admin@techaiq.com", passwordHash });
    console.log("✅ Default admin created: admin@techaiq.com / TechAIQ2025!");
  }
}
ensureAdminExists();

// =================================
// 🔐 ADMIN LOGIN
// =================================
app.post("/api/auth/login", async (req, res) => {
  const { email, password } = req.body;
  try {
    const admin = await Admin.findOne({ email });
    if (!admin)
      return res.status(401).json({ error: "Invalid credentials" });

    const isValid = await bcrypt.compare(password, admin.passwordHash);
    if (!isValid)
      return res.status(401).json({ error: "Invalid credentials" });

    const token = jwt.sign({ email, role: "admin" }, JWT_SECRET, {
      expiresIn: "6h",
    });
    res.json({ token });
  } catch (err) {
    res.status(500).json({ error: "Login failed" });
  }
});

// =================================
// 🧠 CHAT ROUTE
// =================================
app.post("/api/chat", async (req, res) => {
  const { message, sessionId = "default" } = req.body;

  const systemPrompt = `
  You are TechAIQ AI Health Assistant — a professional AI that supports healthcare innovation.
  You interpret test results responsibly, explain lab concepts, and communicate clearly and empathetically.
  `;

  try {
    const chatHistory = memory.get(sessionId) || [];
    const messages = [
      { role: "system", content: systemPrompt },
      ...chatHistory,
      { role: "user", content: message },
    ];

    remember(sessionId, "user", message);

    const response = await axios.post(
      "https://api.openai.com/v1/chat/completions",
      {
        model: "gpt-4o-mini",
        messages,
        temperature: 0.7,
      },
      { headers: { Authorization: `Bearer ${process.env.OPENAI_API_KEY}` } }
    );

    const reply = response.data.choices[0].message.content.trim();

    await Chat.create({ sessionId, userMessage: message, aiReply: reply });
    remember(sessionId, "assistant", reply);

    res.json({ reply });
  } catch (error) {
    console.error("AI Error:", error.response?.data || error.message);
    res.status(500).json({
      reply:
        "⚠️ Sorry, I encountered an issue connecting to the AI service. Please try again.",
    });
  }
});

// =================================
// 🧪 INTERPRETATION ROUTE
// =================================
app.post("/api/interpret", async (req, res) => {
  try {
    const { test, value, unit = "" } = req.body;
    if (!test || typeof value !== "number")
      return res
        .status(400)
        .json({ error: "Provide test (string) and value (number)." });

    const result = { test, value, unit, category: "unknown" };

    if (test.toLowerCase().includes("hba1c")) {
      if (value < 5.7) result.category = "normal";
      else if (value < 6.5) result.category = "prediabetes";
      else result.category = "diabetes-range";
    }

    await Interpretation.create(result);
    res.json({ data: result });
  } catch {
    res.status(500).json({ error: "Server error" });
  }
});

// =================================
// 🧮 ADMIN METRICS (Protected)
// =================================
app.get("/api/admin/metrics", verifyToken, async (req, res) => {
  try {
    const totalChats = await Chat.countDocuments();
    const totalInterpretations = await Interpretation.countDocuments();
    const topTests = await Interpretation.aggregate([
      { $group: { _id: "$test", count: { $sum: 1 } } },
      { $sort: { count: -1 } },
      { $limit: 5 },
    ]);
    const recentChats = await Chat.find()
      .sort({ timestamp: -1 })
      .limit(5);
    res.json({ totalChats, totalInterpretations, topTests, recentChats });
  } catch {
    res.status(500).json({ error: "Metrics fetch failed" });
  }
});

// =================================
// 🩺 HEALTH CHECK
// =================================
app.get("/", (req, res) => {
  res.send("✅ TechAIQ AI Backend is running securely...");
});

// =================================
// 🚀 START SERVER
// =================================
const PORT = process.env.PORT || 5050;
app.listen(PORT, () =>
  console.log(`✅ TechAIQ backend running on port ${PORT}`)
);
