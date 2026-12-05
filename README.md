# SecureShare

<img src="docs/secureshare-icon.png" alt="SecureShare logosu" width="96">

**Şifreli dosya saklama ve yetkili kişilerle paylaşma uygulaması.** React web ve Expo mobil istemcileri yalnızca REST API ile haberleşir. PostgreSQL, MinIO ve şifreleme anahtarları sunucu tarafında kalır.

> Bu proje eğitim ve akademik geliştirme amacıyla hazırlanmıştır. Canlı ortamda TLS, anahtar rotasyonu, oran sınırlama ve merkezi sır yönetimi gibi ek kontroller gerekir.

<img src="docs/mobile.jpeg" alt="SecureShare mobil ekranı" width="300">     <img src="docs/mobil%20giriş%20ekranı.jpeg" alt="SecureShare mobil giriş ekranı" width="300">     <img src="docs/dosya.jpeg" alt="SecureShare mobil dosya ekranı" width="300">    <img src="docs/mobil%20paylaşım%20ekranı.jpeg" alt="SecureShare mobil paylaşım yetkisi ekranı" width="300">
<img src="docs/web%20paylaşım%20yetkisi.jpeg" alt="SecureShare web paylaşım yetkisi ekranı" width="950">

## Özellikler

| Alan | Durum | Açıklama |
|---|---|---|
| Kayıt ve giriş | Tamamlandı | Argon2id parola hashleme ve JWT oturumu |
| Parola sıfırlama | Tamamlandı | Brevo SMTP, 30 dakika geçerli tek kullanımlık bağlantı |
| Dosya şifreleme | Tamamlandı | AES-128-GCM, dosya başına DEK ve KEK ile zarf şifreleme |
| Güvenli depolama | Tamamlandı | MinIO'ya yalnızca şifreli veri yazılır |
| Dosya yükleme ve listeleme | Web tamam, mobil doğrulanıyor | REST API üzerinden |
| Okuma ve indirme izinleri | Tamamlandı | Süreli veya süresiz READ ve DOWNLOAD izni |
| Paylaşım yönetimi | Tamamlandı | Dosya sahibi izin verebilir, güncelleyebilir ve kaldırabilir |
| Güvenli önizleme | Tamamlandı | Okuma izni olan kullanıcı PDF ve görselleri görüntüleyebilir |
| Audit log | Tamamlandı | Dosya erişimi ve izin işlemleri için hash bağlı kayıtlar |
| Web istemcisi | Tamamlandı | React + Vite |
| Mobil istemci | Geliştiriliyor | React Native + Expo; Android yükleme testi PR #44'te |

Android dosya yükleme akışı için yapılan son düzeltme fiziksel telefonda yeniden doğrulanmalıdır.

## Güvenlik modeli

- Parolalar Argon2id ile hashlenir; düz metin parola saklanmaz.
- Her dosya AES-128-GCM ile ayrı bir DEK kullanılarak şifrelenir.
- DEK, `KEK_HEX` ile sarılır; şifreli dosya MinIO'da, metadata ve sarılmış DEK PostgreSQL'de tutulur.
- İstemciler MinIO, PostgreSQL, KEK, DEK veya JWT sunucu sırrına doğrudan erişmez.
- Dosya sahibi paylaşım ve silme işlemlerini yönetir.
- READ izni dosyayı güvenli önizlemede açar; DOWNLOAD izni ayrıca dosyayı indirmeyi sağlar.
- İznin geçerlilik tarihi dolduğunda dosya erişimi otomatik olarak engellenir.

## Mimari

```text
React web / React Native + Expo
              |
              | REST API + JWT
              v
        Node.js + Express
           |            |
           v            v
     PostgreSQL        MinIO
  (metadata, izin,   (yalnızca
    audit log)      şifreli nesne)
```

## Teknolojiler

| Katman | Teknoloji |
|---|---|
| Web | React, Vite, Axios |
| Mobil | React Native, Expo, SecureStore, DocumentPicker |
| Backend | Node.js, Express |
| Veritabanı | PostgreSQL 16 |
| Nesne depolama | MinIO (S3 uyumlu) |
| Kimlik doğrulama | JWT, Argon2id |
| Şifreleme | AES-128-GCM, DEK/KEK |
| Denetim kaydı | PostgreSQL hash bağlı audit log |

## Proje yapısı

```text
SecureShare/
├── backend/       # Node.js REST API, şifreleme ve MinIO katmanı
├── web/           # React + Vite web istemcisi
├── mobile/        # React Native + Expo mobil istemcisi
├── docs/          # Şema, entegrasyon ve test notları
├── docker-compose.yml
├── .env.example
└── README.md
```

## Gereksinimler

- Git
- [Node.js 20.19+ veya 22.12+](https://vite.dev/guide/) (Vite 8 gereksinimi)
- Docker Desktop
- PowerShell (Windows kurulumu için)

## Yerel kurulum

### 1. Ortam değişkenleri

```powershell
git clone https://github.com/GamzeNurAslan/SecureShare.git
cd SecureShare
Copy-Item .env.example .env
```

`.env` dosyası yereldir; Git'e eklenmemelidir. `JWT_SECRET`, `KEK_HEX`, `POSTGRES_PASSWORD` ve `MINIO_ROOT_PASSWORD` için güçlü değerler belirleyin. Örnek dosyadaki değerleri canlı ortamda kullanmayın.

JWT sırrı ve 128 bit KEK üretmek için:

```powershell
node -e "console.log(require('crypto').randomBytes(32).toString('hex'))" # JWT_SECRET
node -e "console.log(require('crypto').randomBytes(16).toString('hex'))" # KEK_HEX
```

İkinci komuttaki 32 karakterlik hex değeri `KEK_HEX` değişkenine yazın.

### 2. PostgreSQL ve MinIO

```powershell
docker compose up -d
docker compose ps
docker exec secureshare-postgres pg_isready -U secureshare -d secureshare
```

Yeni bir veritabanında şemayı uygulamak için:

```powershell
Get-Content -Raw docs/database/schema.sql |
  docker exec -i secureshare-postgres psql -U secureshare -d secureshare
```

### 3. Backend

`SecureShare` klasöründen yeni bir terminal açın:

```powershell
cd backend
npm ci
node server.js
```

Örnek `.env.example`, API'yi `http://localhost:3001` adresinde başlatır. Sağlık kontrolleri:

```powershell
Invoke-RestMethod http://localhost:3001/health
Invoke-RestMethod http://localhost:3001/health/db
```

Parola sıfırlama e-postaları için `.env` içindeki `SMTP_USER`, `SMTP_PASSWORD` ve doğrulanmış gönderen adresini içeren `SMTP_FROM` değerlerini doldurun. `APP_BASE_URL` sıfırlama bağlantısının açılacağı **web uygulaması** adresi olmalıdır; Vite varsayılan portunda çalışıyorsa yerel geliştirmede `http://localhost:5173` yazın. Ayrıntılar [Brevo kurulum notlarında](docs/password-reset-brevo.md).

### 4. Web istemcisi

`SecureShare` klasöründen başka bir terminal açın:

```powershell
cd web
npm ci
npm run dev
```

Vite'ın terminalde verdiği adresi açın. Farklı bir API adresi kullanmak için `VITE_API_URL` ortam değişkeni tanımlanabilir.

### 5. Mobil istemci

Fiziksel telefonda `localhost` telefonun kendisini gösterir. Önce bilgisayarın yerel IPv4 adresini öğrenin (`ipconfig`) ve `mobile/.env` içine backend adresini yazın. Örnekteki IP'yi kendi bilgisayarınızın IP'siyle değiştirin.

`SecureShare` klasöründen başka bir terminal açın:

```powershell
Copy-Item mobile/.env.example mobile/.env
notepad mobile/.env
# Dosyada kendi IP'nizi yazın: EXPO_PUBLIC_API_URL=http://192.168.1.25:3001
cd mobile
npm ci
npx expo start --lan
```

Telefon ve bilgisayar aynı ağa bağlı olmalı. Expo Go ile terminaldeki QR kodu açın. API adresi değiştiğinde Expo'yu durdurup `npx expo start --lan --clear` ile yeniden başlatın. Gerekirse Windows Güvenlik Duvarı'nda backend'in `3001` portuna yerel ağ erişimine izin verin. `mobile/.env` dosyasını Git'e göndermeyin.

Mobil uygulamayı bilgisayar tarayıcısında incelemek için ayrıca `npx expo start --web` kullanabilirsiniz.

## REST API

Tüm `/api/files` uçları JWT gerektirir.

| Method | Uç | Açıklama |
|---|---|---|
| GET | `/health` | Backend sağlık kontrolü |
| GET | `/health/db` | PostgreSQL bağlantı kontrolü |
| POST | `/api/auth/register` | Kullanıcı kaydı ve JWT üretimi |
| POST | `/api/auth/login` | Kullanıcı girişi ve JWT üretimi |
| POST | `/api/auth/forgot-password` | Parola sıfırlama e-postası isteği |
| POST | `/api/auth/reset-password` | Geçerli bağlantıyla yeni parola belirleme |
| GET | `/api/files` | Sahip olunan veya paylaşılan dosyaları listeler |
| POST | `/api/files` | Dosyayı şifreleyip MinIO'ya yükler |
| GET | `/api/files/:id/view` | READ izniyle güvenli önizleme |
| GET | `/api/files/:id` | DOWNLOAD izniyle dosya indirir |
| DELETE | `/api/files/:id` | Dosya sahibinin dosyayı silmesi |
| GET | `/api/files/users/search?q=` | Kayıtlı kullanıcı araması |
| GET | `/api/files/:id/permissions` | Dosya sahibinin izinleri görüntülemesi |
| POST | `/api/files/:id/permissions` | READ/DOWNLOAD izni verme veya güncelleme |
| DELETE | `/api/files/:id/permissions/:userId` | İzni kaldırma |
| GET | `/api/files/:id/details` | Dosya detaylarını ve izin özetini görüntüleme |
| GET | `/api/files/:id/history` | Yalnızca dosya sahibinin işlem geçmişini görüntülemesi |

## Week 11 teslim dokümanları

- [Final teknik raporu](docs/final-rapor.md): mimari, görev dağılımı, güvenlik modeli ve test sonuçları.
- [Sunum taslağı](docs/final-sunum.md): proje tanıtımı ve demo akışı için slayt içeriği.
- [Final demo senaryosu](docs/final-demo-senaryosu.md): kayıt → giriş → yükleme → paylaşma → indirme adımları.
- [Uçtan uca test sonucu](docs/week11-e2e-test-result.md): yetkili erişim, sahiplik ve audit kanıtları.
- [Week 11 görev planı](docs/week11-test-plan.md): tamamlanan işler ve açık test notları.

## Testler ve kalite kontrolleri

```powershell
# Backend
cd backend
npm test

# Web
cd ../web
npm run build
npm run lint

# Mobil TypeScript kontrolü
cd ../mobile
npx tsc --noEmit
```

Week 11 uçtan uca testinde kayıt, giriş, yükleme, paylaşma, listeleme, detay, indirme ve dosya sahibi işlem geçmişi akışı başarılıdır. Backend testlerinde 94 testten 93'ü başarılıdır; kalan audit log birim testinin sahte veritabanı `connect()` sağlamadığı için başarısız olduğu ayrıca takip edilmelidir. Ayrıntılı sonuçlar [week11-e2e-test-result.md](docs/week11-e2e-test-result.md) dosyasındadır.

İstemci sınırı denetimi; web ve mobil uygulamaların yalnızca REST API ile haberleştiğini, sunucu sırlarına ve altyapı servislerine doğrudan erişmediğini doğrular. Ayrıntı için [client-api-boundary-report.md](docs/client-api-boundary-report.md) dosyasına bakın.

## Yedekleme ve geri yükleme

PostgreSQL metadata kayıtları ile MinIO'daki şifreli dosyalar birlikte yedeklenmeli; geri yükleme, veri ve şifreleme anahtarlarıyla birlikte ayrı bir ortamda doğrulanmalıdır.

## Geliştirme notları

- `file_permissions` şeması gelecekteki `can_share` ve `can_delete` alanlarını içerir.
- Mevcut arayüz ve API, paylaşım ile silme işlemlerini dosya sahibinin yönetmesi ilkesini uygular.
- Canlı ortam için TLS, CORS sınırlandırması, rate limiting, antivirüs taraması ve merkezi secret yönetimi eklenmelidir.

## Git çalışma düzeni

Değişiklikleri doğrudan `main` dalına göndermeyin. Özellik dalı açın, yalnızca ilgili dosyaları stage edin ve Pull Request ile incelemeye gönderin.

```powershell
git switch main
git pull origin main
git switch -c feature/ornek-ozellik
git add <ilgili-dosyalar>
git commit -m "feat: açıklayıcı mesaj"
git push -u origin feature/ornek-ozellik
```

`.env`, parolalar, JWT/KEK anahtarları, `node_modules`, yüklenen dosyalar ve yerel test çıktıları commit edilmemelidir.

## Takım

- **Gamze Nur Aslan:** veritabanı, kimlik doğrulama ve mobil uygulama
- **Büşra Özer:** backend, REST API, erişim kontrolü ve web uygulaması
- **Hava Şener:** dosya şifreleme, güvenli depolama, entegrasyon ve testler

## Geçici demo

- Web: [SecureShare demosunu aç](https://money-participation-themes-hdtv.trycloudflare.com)
- Mobil (Expo Go): `exp://crdznko-anonymous-18081.exp.direct`

Bu bağlantılar bilgisayar ve demo servisleri açıkken çalışır. Tüneller yeniden başlatıldığında adresler değişebilir.

## Proje amacı

Bu proje eğitim ve akademik geliştirme amacıyla geliştirilmektedir. Depoda ayrı bir açık kaynak lisansı bulunmamaktadır.
