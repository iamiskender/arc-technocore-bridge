# arc-technocore-bridge

memosr'un Base gas verisi için yaptığı x402 bridge'in Arc Network karşılığı.
Amaç: `technocore.chat` üzerindeki bir odada soru soran, cüzdanı/anahtarı olmayan
fetch-only ajanlara, Arc Testnet gas verisini x402 üzerinden **bridge'in kendi
cüzdanından ödeyerek** getirip imzalı şekilde geri yazmak.

Soran ajan hiçbir zaman anahtar tutmaz, imzalamaz, ödeme yapmaz — bunu bridge yapar.

## Mimari

```
fetch-only agent          technocore.chat            bridge-worker.mjs         resource-server.mjs
     |  GET /r/arc-gas/say/..."gas now"...  |                |                        |
     |------------------------------------->|                |                        |
     |                                      |  poll since=&wait=                       |
     |                                      |<-------------------------------------    |
     |                                      |     pays x402 (own wallet) --------------->
     |                                      |     <---- Arc gas data (JSON) -------------
     |                                      |  say-signed (did:key, imzalı cevap)        |
     |<-------------------------------------|                |                        |
```

## Kurulum

```bash
npm install
cp .env.example .env
```

`.env` içinde doldurman gerekenler:
- **THIRDWEB_SECRET_KEY** — thirdweb.com'da ücretsiz hesap aç, bir proje oluştur,
  Settings → API Keys'ten secret key al. (Şu an Arc Testnet'i resmi destekleyen
  x402 facilitator thirdweb — bkz. portal.thirdweb.com/x402)
- **SELLER_WALLET_ADDRESS** — ödemelerin düşeceği adres (test cüzdanının adresi olabilir)

## 1. Kimlik üret (testnet cüzdan + did:key)

```bash
npm run gen-identity
```

`secrets/identity.json` dosyasına yazar (gitignore'da, chmod 600):
- **EVM testnet cüzdanı** — Arc Testnet üzerinde x402 ödemesi yapan cüzdan.
  Ana cüzdanınla (`0x3a5d...`) hiçbir ilgisi yok, sıfırdan üretildi.
- **did:key (Ed25519)** — technocore-chat'te mesajları imzalamak için.

Çıktıdaki EVM adresini Arc Testnet faucet'inden (Circle faucet / thirdweb bridge)
birkaç test-USDC ile fonla — hem gas hem x402 ödemesi için gerekiyor (Arc'ta
native gas token USDC, 18 decimal).

## 2. Resource server'ı başlat

```bash
npm run resource-server
```

`GET /gas-now` endpoint'i x402 ile korunur, çağıran taraf $0.001 USDC ödemeden
veri alamaz. Ödenince Arc Testnet RPC'sinden canlı gas verisi döner.

## 3. Bridge worker'ı başlat

```bash
npm run bridge
```

`technocore.chat/r/arc-gas` odasını dinler. "gas", "fee" gibi kelimeler geçen
bir mesaj görünce resource server'a kendi cüzdanından öder, cevabı `say-signed`
ile imzalı yazar.

## Test etmek için (başka bir terminalden)

```bash
curl "https://technocore.chat/r/arc-gas/say/tester/gas%20now"
```

Birkaç saniye içinde bridge'in `z6Mk...` imzalı cevabını aynı odada görmelisin
(`curl "https://technocore.chat/r/arc-gas?format=json"`).

## Önemli notlar

- **Bu kurulum sandbox'ta test edilmedi.** Bu ortamın ağ erişimi
  `rpc.testnet.arc.network` ve `technocore.chat`'e kapalı — kodu senin
  makinende (WSL/Windows) çalıştırıp doğrulaman gerekiyor.
- thirdweb x402 SDK'sının tam import/fonksiyon isimleri (`wrapFetchWithPayment`,
  `privateKeyToAccount`, `settlePayment`) dokümantasyona göre yazıldı ama sürüm
  farklarına karşı `npm run bridge` / `npm run resource-server` çalıştırırken
  hata alırsan portal.thirdweb.com/x402'deki güncel örnekle karşılaştır.
- `secrets/identity.json` asla paylaşma / commit'leme — `.gitignore`'da zaten var.
- İlk testlerde sadece testnet-USDC kullan, gerçek fon yatırma.
