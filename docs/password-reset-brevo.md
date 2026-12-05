# Brevo ile parola sıfırlama

Parola sıfırlama e-postaları backend tarafından Brevo SMTP üzerinden gönderilir.

## `.env` ayarları

Proje kökündeki `.env` dosyasında aşağıdaki değerleri kendi Brevo hesabınıza göre doldurun:

```env
PORT=3001
SMTP_HOST=smtp-relay.brevo.com
SMTP_PORT=587
SMTP_SECURE=false
SMTP_USER=Brevo_SMTP_login
SMTP_PASSWORD=Brevo_SMTP_key
SMTP_FROM=SecureShare <Brevo'da doğruladığınız e-posta adresi>
APP_BASE_URL=http://localhost:8081
```

`SMTP_USER`, Brevo panelindeki **SMTP login**; `SMTP_PASSWORD` ise **SMTP key** olmalıdır. API anahtarını SMTP key alanına yazmayın. Gönderici adresini Brevo'da doğrulamış olmanız gerekir. Gerçek değerleri `.env.example` dosyasına veya Git'e koymayın.

## Çalıştırma

1. PostgreSQL ve MinIO'yu `backend` klasöründen `docker compose up -d` ile başlatın.
2. Başka bir terminalde `backend` klasöründe `node server.js` komutunu çalıştırın. Backend `http://localhost:3001` adresini kullanır.
3. Uygulamayı `http://localhost:8081` adresinde açın. Giriş ekranında **Şifremi unuttum** bağlantısına tıklayın.
4. E-posta bağlantısını açıp yeni parolayı belirleyin. Bağlantı 30 dakika geçerlidir ve bir kez kullanılabilir.

Uygulama `password_reset_tokens` tablosunu ilk sıfırlama isteğinde oluşturur. Tablo tanımı ayrıca `docs/database/schema.sql` içinde bulunur.

Telefonla test ederken `APP_BASE_URL` alanında `localhost` yerine bilgisayarın yerel IP adresini ve Expo'nun erişilebilir portunu kullanın. API portu `3001`, uygulamanın e-posta bağlantısında kullanılan portu `8081`'dir.
