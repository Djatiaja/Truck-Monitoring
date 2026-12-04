#include <WiFi.h>
#include <WiFiClientSecure.h>
#include <HTTPClient.h>
#include "esp_camera.h"

// ============================================================
// Konfigurasi WiFi & Server Vercel
// ============================================================
const char* WIFI_SSID = "NAMA_WIFI_ANDA";
const char* WIFI_PASS = "PASSWORD_WIFI_ANDA";

const char* SERVER_URL = "https://your-vercel-app.vercel.app/api/trucks/truck-01/frame";
const char* API_KEY = "dev-esp32-secret-key-change-me";

// Interval antar foto (ms). Rekomendasi: 1500 - 5000 ms
const unsigned long CAPTURE_INTERVAL_MS = 2000;
// Set "true" jika ingin frame ikut disimpan ke arsip ber-timestamp
const char* ENABLE_ARCHIVE_HEADER = "false";

// ============================================================
// Pin Mapping ESP32-CAM AI-Thinker
// ============================================================
#define PWDN_GPIO_NUM     32
#define RESET_GPIO_NUM    -1
#define XCLK_GPIO_NUM      0
#define SIOD_GPIO_NUM     26
#define SIOC_GPIO_NUM     27
#define Y9_GPIO_NUM       35
#define Y8_GPIO_NUM       34
#define Y7_GPIO_NUM       39
#define Y6_GPIO_NUM       36
#define Y5_GPIO_NUM       21
#define Y4_GPIO_NUM       19
#define Y3_GPIO_NUM       18
#define Y2_GPIO_NUM        5
#define VSYNC_GPIO_NUM    25
#define HREF_GPIO_NUM     23
#define PCLK_GPIO_NUM     22

unsigned long lastCaptureMs = 0;

bool initCamera() {
  camera_config_t config;
  config.ledc_channel = LEDC_CHANNEL_0;
  config.ledc_timer = LEDC_TIMER_0;
  config.pin_d0 = Y2_GPIO_NUM;
  config.pin_d1 = Y3_GPIO_NUM;
  config.pin_d2 = Y4_GPIO_NUM;
  config.pin_d3 = Y5_GPIO_NUM;
  config.pin_d4 = Y6_GPIO_NUM;
  config.pin_d5 = Y7_GPIO_NUM;
  config.pin_d6 = Y8_GPIO_NUM;
  config.pin_d7 = Y9_GPIO_NUM;
  config.pin_xclk = XCLK_GPIO_NUM;
  config.pin_pclk = PCLK_GPIO_NUM;
  config.pin_vsync = VSYNC_GPIO_NUM;
  config.pin_href = HREF_GPIO_NUM;
  config.pin_sccb_sda = SIOD_GPIO_NUM;
  config.pin_sccb_scl = SIOC_GPIO_NUM;
  config.pin_pwdn = PWDN_GPIO_NUM;
  config.pin_reset = RESET_GPIO_NUM;
  config.xclk_freq_hz = 20000000;
  config.pixel_format = PIXFORMAT_JPEG;

  if (psramFound()) {
    config.frame_size = FRAMESIZE_SVGA;  // 800x600
    config.jpeg_quality = 14;            // 0-63 (lebih kecil = lebih bagus)
    config.fb_count = 2;
  } else {
    config.frame_size = FRAMESIZE_VGA;   // 640x480
    config.jpeg_quality = 16;
    config.fb_count = 1;
  }

  esp_err_t err = esp_camera_init(&config);
  if (err != ESP_OK) {
    Serial.printf("Camera init failed with error 0x%x\n", err);
    return false;
  }
  return true;
}

void ensureWifiConnected() {
  if (WiFi.status() == WL_CONNECTED) return;

  Serial.print("Menghubungkan WiFi");
  WiFi.begin(WIFI_SSID, WIFI_PASS);
  unsigned long startAttempt = millis();
  while (WiFi.status() != WL_CONNECTED && millis() - startAttempt < 15000) {
    delay(400);
    Serial.print(".");
  }
  Serial.println();

  if (WiFi.status() == WL_CONNECTED) {
    Serial.print("WiFi terhubung, IP: ");
    Serial.println(WiFi.localIP());
  } else {
    Serial.println("WiFi gagal terhubung, coba lagi pada siklus berikutnya.");
  }
}

void uploadFrame() {
  camera_fb_t* fb = esp_camera_fb_get();
  if (!fb) {
    Serial.println("Gagal mengambil frame dari kamera");
    return;
  }

  WiFiClient plainClient;
  WiFiClientSecure secureClient;
  HTTPClient http;
  bool began = false;

  if (String(SERVER_URL).startsWith("https://")) {
    // Untuk produksi dengan validasi sertifikat penuh, ganti dengan secureClient.setCACert(ROOT_CA)
    secureClient.setInsecure();
    began = http.begin(secureClient, SERVER_URL);
  } else {
    began = http.begin(plainClient, SERVER_URL);
  }

  if (!began) {
    Serial.println("HTTP begin gagal");
    esp_camera_fb_return(fb);
    return;
  }

  http.setTimeout(10000);
  http.addHeader("Content-Type", "image/jpeg");
  http.addHeader("x-api-key", API_KEY);
  http.addHeader("x-archive", ENABLE_ARCHIVE_HEADER);
  http.addHeader("x-rssi", String(WiFi.RSSI()));

  int httpCode = http.POST(fb->buf, fb->len);
  if (httpCode > 0) {
    String response = http.getString();
    Serial.printf("POST %d (%u bytes): %s\n", httpCode, fb->len, response.c_str());
  } else {
    Serial.printf("POST error: %s\n", http.errorToString(httpCode).c_str());
  }

  http.end();
  esp_camera_fb_return(fb);
}

void setup() {
  Serial.begin(115200);
  delay(500);

  if (!initCamera()) {
    Serial.println("Restarting in 5s...");
    delay(5000);
    ESP.restart();
  }

  WiFi.mode(WIFI_STA);
  ensureWifiConnected();
}

void loop() {
  ensureWifiConnected();

  unsigned long now = millis();
  if (WiFi.status() == WL_CONNECTED && (now - lastCaptureMs >= CAPTURE_INTERVAL_MS)) {
    lastCaptureMs = now;
    uploadFrame();
  }

  delay(50);
}
