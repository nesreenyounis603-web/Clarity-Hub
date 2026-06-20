const express = require("express"); 
const cors = require("cors");
const multer = require("multer");
const fs = require("fs");
const pdfParse = require("pdf-parse");
const Groq = require("groq-sdk");
const { GoogleGenAI } = require("@google/genai"); // مكتبة جوجل الرسمية الحديثة
require("dotenv").config();

const app = express();

app.use(cors({ origin: "*", methods: ["GET", "POST"], allowedHeaders: ["Content-Type"] }));
app.use(express.json());
app.use(express.urlencoded({ extended: true }));

const upload = multer({ dest: "uploads/" });

// ربط محركات الذكاء الاصطناعي بالمفاتيح من ملف .env
const groq = new Groq({ apiKey: process.env.GROQ_API_KEY });
const ai = new GoogleGenAI({ apiKey: process.env.GEMINI_API_KEY });

let reviewsDatabase = [];

// ===================== 1. شات بوت ذكي وسريع عبر Groq =====================
app.post("/chat", async (req, res) => {
  try {
    const { message } = req.body;
    if (!message) return res.status(400).json({ success: false, message: "Message required" });

    const chatCompletion = await groq.chat.completions.create({
      messages: [{ role: "user", content: message }],
      model: "llama-3.3-70b-versatile",
    });

    return res.json({ success: true, reply: chatCompletion.choices[0]?.message?.content || "No reply" });
  } catch (error) {
    console.error("Groq Chat Error:", error);
    res.status(500).json({ success: false, message: "AI Chat is temporarily busy. Please try again." });
  }
});

// ===================== 2. تحليل الـ PDF (عبر Groq) والصور (عبر Gemini 2.5 المستقر) =====================
app.post("/summarize-pdf", upload.single("pdf"), async (req, res) => {
  try {
    const action = req.body.action || "summary"; 
    if (!req.file) return res.status(400).json({ success: false, message: "No file uploaded" });

    const originalName = req.file.originalname.toLowerCase();
    const filePath = req.file.path;
    let pageCount = 1;
    let promptText = "";

    if (action === "key_points") {
      promptText = "Extract the core technical key points from this content as a clear bulleted list.";
    } else if (action === "quiz") {
      promptText = "Generate an academic multiple-choice quiz (MCQ) based on this content with clear answers.";
    } else if (action === "do_task") {
      promptText = "Create practical exercises or a technical roadmap based on this content.";
    } else {
      promptText = "Provide a comprehensive academic summary for this text layout highlighting main concepts.";
    }

    let aiResponseText = "";

    // 📸 --- أ. لو الملف المرفوع هو صورة ---
    if (originalName.endsWith(".png") || originalName.endsWith(".jpg") || originalName.endsWith(".jpeg") || originalName.endsWith(".webp")) {
      const imageBuffer = fs.readFileSync(filePath);
      
      const imagePart = {
        inlineData: {
          data: imageBuffer.toString("base64"),
          mimeType: req.file.mimetype
        }
      };

      // هنا تم تعديل الموديل لـ gemini-2.5-flash المتوافق تماماً لتجنب خطأ الـ 404
      const response = await ai.models.generateContent({
        model: "gemini-2.5-flash",
        contents: [promptText, imagePart]
      });
      
      aiResponseText = response.text;
    } 
    // 📄 --- ب. لو الملف المرفوع هو PDF ---
    else if (originalName.endsWith(".pdf")) {
      const pdfBuffer = fs.readFileSync(filePath);
      const pdfData = await pdfParse(pdfBuffer);
      pageCount = pdfData.numpages || 1;

      const chatCompletion = await groq.chat.completions.create({
        messages: [
          { role: "system", content: "You are an expert data science academic assistant." },
          { role: "user", content: `${promptText}\n\nDocument Content:\n${pdfData.text}` }
        ],
        model: "llama-3.3-70b-versatile",
      });

      aiResponseText = chatCompletion.choices[0]?.message?.content || "";
    } 
    // 📁 --- ج. لو الملف فولدر مضغوط ---
    else {
      aiResponseText = "### Directory Structure\nFolder received successfully. For optimal multi-file context tracking, please submit your target core sheets or source files individually.";
    }

    // مسح الملف المؤقت فوراً لحماية السيرفر والمساحة
    if (fs.existsSync(filePath)) fs.unlinkSync(filePath);

    return res.json({ success: true, summary: aiResponseText, pages: pageCount });

  } catch (error) {
    console.error("🔥 Error Detail:", error);
    if (req.file && fs.existsSync(req.file.path)) fs.unlinkSync(req.file.path); 
    res.status(500).json({ success: false, message: "The AI system is currently evaluating data. Please re-click in a few seconds." });
  }
});

// ===================== نظام الـ Reviews =====================
app.post("/api/reviews", (req, res) => {
  const { name, comment } = req.body;
  if (!name || !comment) return res.status(400).json({ success: false, message: "Name and comment required" });
  const newReview = { name, comment, date: new Date().toLocaleDateString() };
  reviewsDatabase.push(newReview);
  res.json({ success: true, message: "Review added!", review: newReview });
});

app.get("/api/reviews", (req, res) => {
  res.json({ success: true, reviews: reviewsDatabase });
});

const PORT = 3000;
app.listen(PORT, () => console.log(`🚀 Hybrid Groq/Gemini Server running perfectly on port ${PORT}`));