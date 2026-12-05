const path = require("path");
const crypto = require("crypto");
const express = require("express");
const cors = require("cors");
const { Pool } = require("pg");
const argon2 = require("argon2");
const jwt = require("jsonwebtoken");
const nodemailer = require("nodemailer");

const filesRouter = require("./routes/files");
const {
  createMinioClientFromEnv,
  createStorage,
} = require("./storage/minioStorage");

require("dotenv").config({
  path: path.resolve(__dirname, "..", ".env"),
});

const app = express();
const port = Number(process.env.PORT) || 3000;

if (!process.env.JWT_SECRET) {
  throw new Error("JWT_SECRET .env dosyasında bulunamadı.");
}

const db = new Pool({
  host: process.env.POSTGRES_HOST || "localhost",
  port: Number(process.env.POSTGRES_PORT) || 5432,
  user: process.env.POSTGRES_USER,
  password: process.env.POSTGRES_PASSWORD,
  database: process.env.POSTGRES_DB,
});

const allowedOrigins = (
  process.env.CORS_ORIGINS ||
  "http://localhost:5173,http://127.0.0.1:5173,http://localhost:8081,http://127.0.0.1:8081,http://localhost:8082,http://127.0.0.1:8082,http://localhost:8083,http://127.0.0.1:8083,http://localhost:8084,http://127.0.0.1:8084"
)
  .split(",")
  .map((origin) => origin.trim());

app.use(
  cors({
    origin: (origin, callback) => {
      // Mobil uygulama gibi Origin göndermeyen istemciler
      if (!origin || allowedOrigins.includes(origin)) {
        return callback(null, true);
      }

      return callback(new Error("CORS erişimine izin verilmedi."));
    },
    methods: ["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
    allowedHeaders: ["Content-Type", "Authorization"],
  })
);
app.use(express.json({ limit: "1mb" }));
// IP bazlı istek sınırlandırma
const requestLimits = new Map();

function rateLimit({ windowMs, max, message }) {
  return (req, res, next) => {
    const key = `${req.path}:${req.ip}`;
    const now = Date.now();
    const current = requestLimits.get(key);

    if (!current || now - current.start >= windowMs) {
      requestLimits.set(key, { start: now, count: 1 });
      return next();
    }

    if (current.count >= max) {
      return res.status(429).json({ error: message });
    }

    current.count++;
    next();
  };
}

// Aynı e-posta için başarısız giriş denemeleri
const failedLogins = new Map();

function normalizeEmail(email) {
  return String(email || "").trim().toLowerCase();
}
app.locals.db = db;

let passwordResetSchemaPromise;

function ensurePasswordResetSchema() {
  if (!passwordResetSchemaPromise) {
    passwordResetSchemaPromise = db
      .query(`
        CREATE TABLE IF NOT EXISTS password_reset_tokens (
          user_id UUID PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
          token_hash CHAR(64) NOT NULL UNIQUE,
          expires_at TIMESTAMPTZ NOT NULL,
          created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
          used_at TIMESTAMPTZ
        )
      `)
      .catch((error) => {
        passwordResetSchemaPromise = null;
        throw error;
      });
  }

  return passwordResetSchemaPromise;
}

function isSmtpConfigured() {
  return Boolean(
    process.env.SMTP_HOST &&
      process.env.SMTP_USER &&
      process.env.SMTP_PASSWORD &&
      process.env.SMTP_FROM &&
      process.env.SMTP_USER !== "BREVO_SMTP_LOGIN" &&
      process.env.SMTP_PASSWORD !== "BREVO_SMTP_KEY" &&
      !process.env.SMTP_FROM.includes("dogrulanmis-gonderen-adresin")
  );
}

function createMailTransport() {
  const smtpPort = Number(process.env.SMTP_PORT) || 587;

  return nodemailer.createTransport({
    host: process.env.SMTP_HOST,
    port: smtpPort,
    secure: process.env.SMTP_SECURE === "true" || smtpPort === 465,
    auth: {
      user: process.env.SMTP_USER,
      pass: process.env.SMTP_PASSWORD,
    },
  });
}

function passwordResetLink(token) {
  const baseUrl = (process.env.APP_BASE_URL || "http://localhost:8081").replace(
    /\/+$/,
    ""
  );
  const link = new URL(`${baseUrl}/reset-password`);
  link.searchParams.set("token", token);
  return link.toString();
}

// MinIO bağlantısı
try {
  const minioClient = createMinioClientFromEnv();

  const storage = createStorage(
    minioClient,
    process.env.MINIO_BUCKET || "secureshare-files"
  );

  app.locals.storage = storage;

  storage
    .ensureBucket()
    .then(() => console.log("MinIO bucket hazır."))
    .catch((error) => {
      console.error("MinIO bucket hatası:", error.message);
    });
} catch (error) {
  console.warn("MinIO başlatılamadı:", error.message);
}

function createToken(user) {
  return jwt.sign(
    {
      sub: user.id,
      email: user.email,
    },
    process.env.JWT_SECRET,
    {
      expiresIn: "1h",
    }
  );
}

// Backend sağlık kontrolü
app.get("/health", (req, res) => {
  res.json({
    status: "Backend çalışıyor!",
  });
});

// PostgreSQL sağlık kontrolü
app.get("/health/db", async (req, res) => {
  try {
    const result = await db.query("SELECT 1 AS sonuc");

    res.json({
      status: "Bağlantı başarılı!",
      database: result.rows[0].sonuc,
    });
  } catch (error) {
    console.error("Veritabanı bağlantı hatası:", error.message);

    res.status(500).json({
      error: "Veritabanına bağlanılamadı.",
    });
  }
});
app.use(
  "/api/auth/register",
  rateLimit({
    windowMs: 15 * 60 * 1000,
    max: 5,
    message: "Çok fazla kayıt isteği gönderdiniz. Daha sonra tekrar deneyin.",
  })
);

app.use(
  "/api/auth/login",
  rateLimit({
    windowMs: 15 * 60 * 1000,
    max: 20,
    message: "Çok fazla giriş isteği gönderdiniz. Daha sonra tekrar deneyin.",
  })
);

app.use(
  "/api/auth/forgot-password",
  rateLimit({
    windowMs: 15 * 60 * 1000,
    max: 5,
    message: "Çok fazla sıfırlama isteği gönderdiniz. Daha sonra tekrar deneyin.",
  })
);

app.use(
  "/api/auth/reset-password",
  rateLimit({
    windowMs: 15 * 60 * 1000,
    max: 10,
    message: "Çok fazla deneme yaptınız. Daha sonra tekrar deneyin.",
  })
);

const resetRequestAcceptedMessage =
  "E-posta adresiniz sistemde kayıtlıysa parola sıfırlama bağlantısı gönderildi. Gelen kutunuzu ve spam klasörünü kontrol edin.";

app.post("/api/auth/forgot-password", async (req, res) => {
  const email = normalizeEmail(req.body?.email);

  if (!email || email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    return res.status(400).json({ error: "Geçerli bir e-posta adresi girin." });
  }

  if (!isSmtpConfigured()) {
    return res.status(503).json({
      error: "E-posta servisi yapılandırılmamış. Brevo SMTP ayarlarını kontrol edin.",
    });
  }

  let userId;
  let tokenHash;

  try {
    await ensurePasswordResetSchema();

    const userResult = await db.query("SELECT id FROM users WHERE email = $1", [email]);
    if (userResult.rowCount === 0) {
      return res.json({ message: resetRequestAcceptedMessage });
    }

    userId = userResult.rows[0].id;
    const recentRequest = await db.query(
      `SELECT 1 FROM password_reset_tokens
       WHERE user_id = $1 AND created_at > NOW() - INTERVAL '60 seconds'`,
      [userId]
    );

    if (recentRequest.rowCount > 0) {
      return res.json({ message: resetRequestAcceptedMessage });
    }

    const rawToken = crypto.randomBytes(32).toString("hex");
    tokenHash = crypto.createHash("sha256").update(rawToken).digest("hex");

    await db.query(
      `INSERT INTO password_reset_tokens (user_id, token_hash, expires_at, created_at, used_at)
       VALUES ($1, $2, NOW() + INTERVAL '30 minutes', NOW(), NULL)
       ON CONFLICT (user_id) DO UPDATE
       SET token_hash = EXCLUDED.token_hash,
           expires_at = EXCLUDED.expires_at,
           created_at = NOW(),
           used_at = NULL`,
      [userId, tokenHash]
    );

    const link = passwordResetLink(rawToken);
    await createMailTransport().sendMail({
      from: process.env.SMTP_FROM,
      to: email,
      subject: "SecureShare parola sıfırlama",
      text: `SecureShare parolanızı yenilemek için bu bağlantıyı 30 dakika içinde açın:\n\n${link}\n\nBu isteği siz yapmadıysanız bu e-postayı yok sayabilirsiniz.`,
      html: `<p>SecureShare parolanızı yenilemek için aşağıdaki bağlantıyı 30 dakika içinde açın:</p><p><a href="${link}">Parolamı sıfırla</a></p><p>Bu isteği siz yapmadıysanız bu e-postayı yok sayabilirsiniz.</p>`,
    });

    return res.json({ message: resetRequestAcceptedMessage });
  } catch (error) {
    if (userId && tokenHash) {
      await db
        .query(
          "DELETE FROM password_reset_tokens WHERE user_id = $1 AND token_hash = $2",
          [userId, tokenHash]
        )
        .catch(() => {});
    }

    console.error("Parola sıfırlama e-postası gönderilemedi:", error.code || "SMTP_ERROR");
    return res.status(503).json({
      error: "Sıfırlama e-postası gönderilemedi. Brevo SMTP ayarlarını kontrol edin.",
    });
  }
});

app.post("/api/auth/reset-password", async (req, res) => {
  const token = String(req.body?.token || "");
  const password = req.body?.password;

  if (!/^[a-f0-9]{64}$/i.test(token)) {
    return res.status(400).json({ error: "Sıfırlama bağlantısı geçersiz veya süresi dolmuş." });
  }

  if (
    typeof password !== "string" ||
    !/^(?=.*[a-z])(?=.*[A-Z])(?=.*\d)(?=.*[^\w\s]).{12,}$/.test(password)
  ) {
    return res.status(400).json({
      error: "Parola en az 12 karakter olmalı; büyük harf, küçük harf, rakam ve sembol içermeli.",
    });
  }

  let client;

  try {
    await ensurePasswordResetSchema();
    client = await db.connect();
    await client.query("BEGIN");

    const tokenHash = crypto.createHash("sha256").update(token).digest("hex");
    const resetResult = await client.query(
      `SELECT user_id FROM password_reset_tokens
       WHERE token_hash = $1 AND expires_at > NOW() AND used_at IS NULL
       FOR UPDATE`,
      [tokenHash]
    );

    if (resetResult.rowCount === 0) {
      await client.query("ROLLBACK");
      return res.status(400).json({
        error: "Sıfırlama bağlantısı geçersiz, kullanılmış veya süresi dolmuş.",
      });
    }

    const passwordHash = await argon2.hash(password, { type: argon2.argon2id });
    const userId = resetResult.rows[0].user_id;

    await client.query(
      "UPDATE users SET password_hash = $1, updated_at = NOW() WHERE id = $2",
      [passwordHash, userId]
    );
    await client.query(
      "UPDATE password_reset_tokens SET used_at = NOW() WHERE user_id = $1",
      [userId]
    );
    await client.query("COMMIT");

    return res.json({ message: "Parolanız yenilendi. Yeni parolanızla giriş yapabilirsiniz." });
  } catch (error) {
    if (client) await client.query("ROLLBACK").catch(() => {});
    console.error("Parola güncellenemedi:", error.code || "PASSWORD_RESET_ERROR");
    return res.status(500).json({ error: "Parola sıfırlama işlemi tamamlanamadı." });
  } finally {
    client?.release();
  }
});

// Kullanıcı kaydı
app.post("/api/auth/register", async (req, res) => {
  try {
    const { fullName, email, password } = req.body || {};

    if (
      typeof fullName !== "string" ||
      !fullName.trim() ||
      fullName.trim().length > 100 ||
      typeof email !== "string" ||
      !email.trim() ||
      email.trim().length > 254 ||
      typeof password !== "string" ||
      !password
    ) {
      return res.status(400).json({
        error: "Ad soyad, e-posta ve parola zorunludur.",
      });
    }

    const strongPassword =
      /^(?=.*[a-z])(?=.*[A-Z])(?=.*\d)(?=.*[^\w\s]).{12,}$/

    if (!strongPassword.test(password)) {
      return res.status(400).json({
        error:
          "Parola en az 8 karakter, büyük harf, küçük harf, rakam ve sembol içermelidir.",
      });
    }

    const normalizedEmail = email.trim().toLowerCase();
    const attempt = failedLogins.get(normalizedEmail);

    if (attempt && attempt.blockedUntil > Date.now()) {
      return res.status(429).json({
        error: "Çok fazla başarısız giriş denemesi. 15 dakika sonra tekrar deneyin.",
      });
    }
    const passwordHash = await argon2.hash(password, {
      type: argon2.argon2id,
    });

    const result = await db.query(
      `
      INSERT INTO users (full_name, email, password_hash)
      VALUES ($1, $2, $3)
      RETURNING id, full_name, email, created_at
      `,
      [fullName.trim(), normalizedEmail, passwordHash]
    );

    const user = result.rows[0];

    res.status(201).json({
      message: "Kayıt başarılı.",
      token: createToken(user),
      user,
    });
  } catch (error) {
    if (error.code === "23505") {
      return res.status(409).json({
        error: "Bu e-posta adresi zaten kayıtlı.",
      });
    }

    console.error("Kayıt hatası:", error.message);

    res.status(500).json({
      error: "Kayıt işlemi başarısız oldu.",
    });
  }
});

// Kullanıcı girişi
app.post("/api/auth/login", async (req, res) => {
  try {
    const { email, password } = req.body || {};

    if (
      typeof email !== "string" ||
      !email.trim() ||
      typeof password !== "string" ||
      !password
    ) {
      return res.status(400).json({
        error: "E-posta ve parola zorunludur.",
      });
    }

    const normalizedEmail = email.trim().toLowerCase();

    const result = await db.query(
      `
      SELECT id, full_name, email, password_hash
      FROM users
      WHERE email = $1
      `,
      [normalizedEmail]
    );

    if (result.rows.length === 0) {
      const current = failedLogins.get(normalizedEmail) || { count: 0 };
      current.count++;

      if (current.count >= 5) {
        current.blockedUntil = Date.now() + 15 * 60 * 1000;
      }

      failedLogins.set(normalizedEmail, current);

      return res.status(401).json({
        error: "E-posta veya parola hatalı.",
      });
    }

    const user = result.rows[0];

    const passwordIsValid = await argon2.verify(
      user.password_hash,
      password
    );

    if (!passwordIsValid) {
      const current = failedLogins.get(normalizedEmail) || { count: 0 };
      current.count++;

      if (current.count >= 5) {
        current.blockedUntil = Date.now() + 15 * 60 * 1000;
      }

      failedLogins.set(normalizedEmail, current);

      return res.status(401).json({
        error: "E-posta veya parola hatalı.",
      });
    }
    failedLogins.delete(normalizedEmail);
    res.json({
      message: "Giriş başarılı.",
      token: createToken(user),
      user: {
        id: user.id,
        full_name: user.full_name,
        email: user.email,
      },
    });
  } catch (error) {
    console.error("Giriş hatası:", error.message);

    res.status(500).json({
      error: "Giriş işlemi başarısız oldu.",
    });
  }
});

// Dosya API route'u
app.use("/api/files", filesRouter);

// Bulunamayan endpoint'ler
app.use((req, res) => {
  res.status(404).json({
    error: "İstenen endpoint bulunamadı.",
  });
});

// Genel hata yakalayıcı
// Genel hata yakalayıcı
app.use((err, req, res, next) => {
  console.error("Sunucu hatası:", err.message);

  if (res.headersSent) {
    return next(err);
  }

  if (err.code === "LIMIT_FILE_SIZE") {
    return res.status(413).json({
      error: "Dosya boyutu 50 MB sınırını aşamaz.",
    });
  }

  if (err.code === "LIMIT_UNEXPECTED_FILE") {
    return res.status(400).json({
      error: "Yalnızca bir dosya yükleyebilirsiniz.",
    });
  }

  res.status(err.status || 500).json({
    error:
      err.status && err.status < 500
        ? err.message
        : "Sunucuda beklenmeyen bir hata oluştu.",
  });
});

db.on("error", (error) => {
  console.error("PostgreSQL hatası:", error.message);
});

const server = app.listen(port, () => {
  console.log(`Backend http://localhost:${port} adresinde çalışıyor.`);
});

let shuttingDown = false;

async function shutdown() {
  if (shuttingDown) return;

  shuttingDown = true;
  console.log("Backend kapatılıyor...");

  server.close(async () => {
    try {
      await db.end();
      console.log("Veritabanı bağlantısı kapatıldı.");
      process.exit(0);
    } catch (error) {
      console.error("Kapatma hatası:", error.message);
      process.exit(1);
    }
  });
}

process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);
