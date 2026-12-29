# El Kontrollü Block Puzzle — Masaüstü & Mobil (AR + PWA)

Hem **masaüstünde** hem de **telefonda** oynanabilen, el işaretlerini gerçek zamanlı algılayan modern Block Puzzle oyunu!

## Nasıl Çalıştırılır?
1. Klasördeki **`BASLAT.bat`** dosyasına çift tıkla.
2. Konsolda hem **Masaüstü adresi** (`http://localhost:8765`) hem de **Telefon adresi** (`http://192.168.x.x:8765`) yazılır.
   - **Bilgisayarda:** Tarayıcı otomatik açılır, kamera iznini ver ve sağ elinle oyna!
   - **Telefonda:** Telefonu bilgisayarla **aynı Wi-Fi ağına** bağla, konsolda yazan `http://192.168.x.x:8765` adresini telefon tarayıcısında aç. İstersen **"Ana Ekrana Ekle"** ile uygulama gibi yükleyebilirsin!

> **Kamera notu (Mobil):** Mobil tarayıcılar güvenlik gereği yalnızca **HTTPS** adreslerinde kamera izni verir. Aynı Wi-Fi üzerinden `http://` ile açıldığında **dokunmatik + titreşimli kontrol** anında çalışır. Telefonda da kamera el takibini açmak istersen projeyi ücretsiz bir HTTPS barındırma hizmetine (GitHub Pages / Netlify / Cloudflare Pages) yükleyebilirsin.

## Kontroller
| Platform | Hareket | İşlev |
| --- | --- | --- |
| Masaüstü (Kamera) | ✋ **Sağ El** | İmleci kontrol eder (`Sağ El` / `Sol El` / `İki El` değiştirilebilir) |
| Masaüstü (Kamera) | 🤏 **Kıstır** veya ✊ **Yumruk** | Akan parçayı tutar / sürükler |
| Masaüstü (Fare) | 🖱️ **Sürükle-Bırak** | Yedek kontrol |
| Telefon | 👆 **Dokun & Sürükle** | Parça parmağının üstünde yükselir, yuvayı rahatça görürsün + titreşimli geri bildirim |
| Ortak | 🧲 **Oto-Bırak** | Hedef yuvaya değdiği an otomatik kilitlenir |
| Kısayollar | `Boşluk` / `R` / `M` | Duraklat / Yeniden başlat / Ses |

## Yeni Geliştirmeler
- **PWA Desteği** (`manifest.json`, `icon.svg`, `sw.js`) — telefonda tam ekran uygulama gibi yüklenebilir
- **Dikey (Portrait) & Yatay (Landscape)** duyarlı mobil arayüz ve safe-area desteği
- **Dokunmatik parmak üstü kaldırma** (`touchLift`) ve **titreşim (haptic)** geri bildirimi
- **Parçalar birer birer gelir** + **SIRADAKİ** parça önizleme kartı
- **⚡ Yıldırım Satır Bombası** — her 6. parça altın yıldırım bombası olarak gelir, bırakıldığı satırın tamamını anında parçalar!
- **Seviye sistemi**, **canlı kombo süre çubuğu**, **kalıcı rekor/istatistikler** ve **tercih kaydetme**
- **Tam Ekran** düğmesi (`⛶`)
- Telefonda daha akıcı FPS ve düşük pil tüketimi için otomatik optimize kamera çözünürlüğü
