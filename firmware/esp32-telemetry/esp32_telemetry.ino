/*
  JESKO ESP32 Rocket Telemetry - Simple CSV
  ----------------------------------------
  Hinglish notes: setup mein sensor select karo, I2C wiring check karo, phir
  USB serial ko 115200 baud par kholo. Output ki har line dashboard ke Simple
  CSV parser ke format mein hoti hai; debug text jaan-boojhkar nahi bhejte.

  Required common library:
    - Adafruit BMP280 Library
    - Adafruit Unified Sensor

  IMU_TYPE ke hisaab se sirf ek IMU library install karo:
    - MPU6050: Adafruit MPU6050
    - BNO055:  Adafruit BNO055
*/
#include <Wire.h>
#include <Adafruit_BMP280.h>
#include <Adafruit_Sensor.h>

#define IMU_MPU6050 1
#define IMU_BNO055  2

// Apne board ke liye yahan sensor choose karo: IMU_MPU6050 ya IMU_BNO055.
#define IMU_TYPE IMU_MPU6050

#if IMU_TYPE == IMU_MPU6050
  #include <Adafruit_MPU6050.h>
  Adafruit_MPU6050 imuSensor;
#elif IMU_TYPE == IMU_BNO055
  #include <Adafruit_BNO055.h>
  Adafruit_BNO055 imuSensor(55, 0x28, &Wire);  // BNO055 I2C address aam taur par 0x28
#else
  #error "IMU_TYPE ko IMU_MPU6050 ya IMU_BNO055 set karo"
#endif

// ESP32 DevKit ke common I2C pins; apne board par pins alag hon to badlo.
static const int I2C_SDA_PIN = 21;
static const int I2C_SCL_PIN = 22;

// BMP280 aksar 0x76 hota hai; 0x77 bhi supported hai.
static const uint8_t BMP280_ADDR_LOW  = 0x76;
static const uint8_t BMP280_ADDR_HIGH = 0x77;

// Battery sense: 1-cell Li-ion/LiPo ke liye 100k/100k divider.
// GPIO34 ADC1 input-only pin hai; ADC pin par 3.3V se zyada kabhi na do.
static const int BATTERY_ADC_PIN = 34;
static const float BATTERY_R_TOP_OHM = 100000.0f;
static const float BATTERY_R_BOTTOM_OHM = 100000.0f;
static const float BATTERY_EMPTY_V = 3.30f;  // apne pack ke hisaab se set karo
static const float BATTERY_FULL_V = 4.20f;   // 1S Li-ion/LiPo fully charged

static const uint32_t SAMPLE_PERIOD_MS = 100;  // 10 Hz
static const uint32_t GROUND_CAL_MS = 1000;    // pehla 1 second = pad baseline
static const float RAD_TO_DEG_F = 57.2957795f;
static const float DEG_TO_RAD_F = 0.0174532925f;
static const float PRESSURE_EXPONENT = 0.190294957f;
static const float MPU_COMPLEMENTARY_ALPHA = 0.98f;

#ifndef LED_BUILTIN
  #define LED_BUILTIN 2
#endif

Adafruit_BMP280 bmp;
float groundPressurePa = 0.0f;
uint32_t flightStartMs = 0;
uint32_t lastSampleMs = 0;
float previousAltitudeM = 0.0f;
float filteredAltitudeM = 0.0f;
float filteredVelocityMs = 0.0f;
bool altitudeFilterReady = false;

#if IMU_TYPE == IMU_MPU6050
float gyroBiasXRad = 0.0f;
float gyroBiasYRad = 0.0f;
float gyroBiasZRad = 0.0f;
float pitchEstimateDeg = 0.0f;
float rollEstimateDeg = 0.0f;
float yawEstimateDeg = 0.0f;
bool mpuAttitudeReady = false;
#endif

float clampFloat(float value, float low, float high) {
  return value < low ? low : (value > high ? high : value);
}

float wrapHeading(float degrees) {
  while (degrees < 0.0f) degrees += 360.0f;
  while (degrees >= 360.0f) degrees -= 360.0f;
  return degrees;
}

float wrapSignedAngle(float degrees) {
  while (degrees < -180.0f) degrees += 360.0f;
  while (degrees >= 180.0f) degrees -= 360.0f;
  return degrees;
}

// Sensor na mile to CSV mein random error lines bhejne ke bajay LED blink karo.
// Ek blink = BMP280 issue; do blink = IMU issue. USB stream clean rahega.
void fatalBlink(uint8_t blinks) {
  pinMode(LED_BUILTIN, OUTPUT);
  while (true) {
    for (uint8_t i = 0; i < blinks; i++) {
      digitalWrite(LED_BUILTIN, HIGH);
      delay(140);
      digitalWrite(LED_BUILTIN, LOW);
      delay(180);
    }
    delay(900);
  }
}

bool beginBarometer() {
  if (!bmp.begin(BMP280_ADDR_LOW) && !bmp.begin(BMP280_ADDR_HIGH)) return false;
  bmp.setSampling(Adafruit_BMP280::MODE_NORMAL,
                  Adafruit_BMP280::SAMPLING_X2,   // pressure sample
                  Adafruit_BMP280::SAMPLING_X2,   // low-latency temperature sample
                  Adafruit_BMP280::FILTER_X4,
                  Adafruit_BMP280::STANDBY_MS_1);
  return true;
}

bool beginImu() {
#if IMU_TYPE == IMU_MPU6050
  if (!imuSensor.begin(0x68, &Wire)) return false;
  imuSensor.setAccelerometerRange(MPU6050_RANGE_8_G);
  imuSensor.setGyroRange(MPU6050_RANGE_500_DEG);
  imuSensor.setFilterBandwidth(MPU6050_BAND_21_HZ);
#elif IMU_TYPE == IMU_BNO055
  if (!imuSensor.begin()) return false;
  imuSensor.setExtCrystalUse(true);
#endif
  return true;
}

// Pehla second pressure aur MPU gyro bias average karta hai. Rocket ko is waqt
// bilkul stationary pad par rakho; averaged pressure ko altitude 0 m maana jayega.
void calibrateGround() {
  const uint32_t startedAt = millis();
  uint32_t lastReadAt = startedAt;
  uint16_t pressureCount = 0;
  double pressureSum = 0.0;
#if IMU_TYPE == IMU_MPU6050
  uint16_t gyroCount = 0;
  double gxSum = 0.0, gySum = 0.0, gzSum = 0.0;
#endif

  while (millis() - startedAt < GROUND_CAL_MS) {
    const uint32_t now = millis();
    if (now - lastReadAt >= 50) {
      lastReadAt = now;
      const float pressure = bmp.readPressure();
      if (pressure > 10000.0f && pressure < 120000.0f) {
        pressureSum += pressure;
        pressureCount++;
      }
#if IMU_TYPE == IMU_MPU6050
      sensors_event_t accelEvent, gyroEvent, tempEvent;
      imuSensor.getEvent(&accelEvent, &gyroEvent, &tempEvent);
      gxSum += gyroEvent.gyro.x;
      gySum += gyroEvent.gyro.y;
      gzSum += gyroEvent.gyro.z;
      gyroCount++;
#endif
    }
    delay(2);
  }

  if (pressureCount == 0) fatalBlink(1);
  groundPressurePa = pressureSum / pressureCount;
#if IMU_TYPE == IMU_MPU6050
  if (gyroCount > 0) {
    gyroBiasXRad = gxSum / gyroCount;
    gyroBiasYRad = gySum / gyroCount;
    gyroBiasZRad = gzSum / gyroCount;
  }
#endif
  flightStartMs = millis();
  lastSampleMs = flightStartMs;
}

// Pressure ratio se relative altitude nikalta hai; baseline pressure par output 0 m hai.
float pressureAltitudeMeters(float pressurePa) {
  const float ratio = pressurePa / groundPressurePa;
  const float altitude = 44330.0f * (1.0f - powf(ratio, PRESSURE_EXPONENT));
  return clampFloat(altitude, -0.9f, 30000.0f);
}

// Battery divider ka voltage read karke 1S Li-ion/LiPo ka approximate percent deta hai.
float readBatteryPercent() {
  uint32_t millivoltSum = 0;
  const uint8_t samples = 8;
  for (uint8_t i = 0; i < samples; i++) {
    millivoltSum += analogReadMilliVolts(BATTERY_ADC_PIN);
    delayMicroseconds(150);
  }
  const float adcVolts = (millivoltSum / (float)samples) / 1000.0f;
  const float dividerRatio = (BATTERY_R_TOP_OHM + BATTERY_R_BOTTOM_OHM) / BATTERY_R_BOTTOM_OHM;
  const float batteryVolts = adcVolts * dividerRatio;
  const float pct = 100.0f * (batteryVolts - BATTERY_EMPTY_V) / (BATTERY_FULL_V - BATTERY_EMPTY_V);
  return clampFloat(pct, 0.0f, 100.0f);
}

void readAttitude(float dtSeconds, float &pitchDeg, float &rollDeg, float &yawDeg) {
#if IMU_TYPE == IMU_MPU6050
  sensors_event_t accelEvent, gyroEvent, tempEvent;
  imuSensor.getEvent(&accelEvent, &gyroEvent, &tempEvent);
  const float ax = accelEvent.acceleration.x;
  const float ay = accelEvent.acceleration.y;
  const float az = accelEvent.acceleration.z;
  const float magnitude = sqrtf(ax * ax + ay * ay + az * az);

  // Mount assumption: MPU X-axis rocket nose ki taraf, Y right, Z side/down.
  // Accelerometer pitch ko correct karta hai; gyro se roll/yaw integrate hote hain.
  const float accelPitch = asinf(clampFloat(ax / (magnitude > 0.1f ? magnitude : 9.81f), -1.0f, 1.0f)) * RAD_TO_DEG_F;
  const float gx = (gyroEvent.gyro.x - gyroBiasXRad) * RAD_TO_DEG_F;
  const float gy = (gyroEvent.gyro.y - gyroBiasYRad) * RAD_TO_DEG_F;
  const float gz = (gyroEvent.gyro.z - gyroBiasZRad) * RAD_TO_DEG_F;

  if (!mpuAttitudeReady) {
    pitchEstimateDeg = accelPitch;
    rollEstimateDeg = 0.0f;
    yawEstimateDeg = 0.0f;
    mpuAttitudeReady = true;
  } else {
    pitchEstimateDeg = MPU_COMPLEMENTARY_ALPHA * (pitchEstimateDeg + gy * dtSeconds) +
                       (1.0f - MPU_COMPLEMENTARY_ALPHA) * accelPitch;
    rollEstimateDeg = wrapSignedAngle(rollEstimateDeg + gx * dtSeconds);
    yawEstimateDeg = wrapHeading(yawEstimateDeg + gz * dtSeconds);
  }
  pitchDeg = pitchEstimateDeg;
  rollDeg = rollEstimateDeg;
  yawDeg = yawEstimateDeg;

#elif IMU_TYPE == IMU_BNO055
  // BNO gravity vector down-point karta hai; X-axis nose aligned ho to upright pitch ~90 deg.
  const imu::Vector<3> gravity = imuSensor.getVector(Adafruit_BNO055::VECTOR_GRAVITY);
  const float magnitude = sqrtf(gravity.x() * gravity.x() + gravity.y() * gravity.y() + gravity.z() * gravity.z());
  const float forwardUp = -gravity.x() / (magnitude > 0.1f ? magnitude : 9.81f);
  pitchDeg = asinf(clampFloat(forwardUp, -1.0f, 1.0f)) * RAD_TO_DEG_F;

  // BNO055 Euler: x heading, y roll. Magnetometer calibration se heading behtar hoti hai.
  sensors_event_t eulerEvent;
  imuSensor.getEvent(&eulerEvent, Adafruit_BNO055::VECTOR_EULER);
  yawDeg = wrapHeading(eulerEvent.orientation.x);
  rollDeg = eulerEvent.orientation.y;
#endif
}

void setup() {
  pinMode(LED_BUILTIN, OUTPUT);
  Serial.begin(115200);  // USB Serial; dashboard ka baud rate bhi 115200 rakho.
  Wire.begin(I2C_SDA_PIN, I2C_SCL_PIN);
  Wire.setClock(400000);

  analogReadResolution(12);
  analogSetPinAttenuation(BATTERY_ADC_PIN, ADC_11db);

  if (!beginBarometer()) fatalBlink(1);
  if (!beginImu()) fatalBlink(2);
  calibrateGround();
}

void loop() {
  const uint32_t now = millis();
  if (now - lastSampleMs < SAMPLE_PERIOD_MS) return;

  const float dtSeconds = (now - lastSampleMs) / 1000.0f;
  lastSampleMs = now;

  const float pressurePa = bmp.readPressure();
  if (!(pressurePa > 10000.0f && pressurePa < 120000.0f)) return;

  const float rawAltitudeM = pressureAltitudeMeters(pressurePa);
  if (!altitudeFilterReady) {
    filteredAltitudeM = rawAltitudeM;
    previousAltitudeM = rawAltitudeM;
    altitudeFilterReady = true;
  } else {
    filteredAltitudeM += 0.30f * (rawAltitudeM - filteredAltitudeM);
  }

  // App ka vel non-negative speed hai; yahan barometric altitude ka absolute vertical rate bhejte hain.
  const float verticalRate = fabsf((filteredAltitudeM - previousAltitudeM) / (dtSeconds > 0.001f ? dtSeconds : 0.1f));
  filteredVelocityMs += 0.25f * (verticalRate - filteredVelocityMs);
  previousAltitudeM = filteredAltitudeM;

  float pitchDeg = 0.0f, rollDeg = 0.0f, yawDeg = 0.0f;
  readAttitude(dtSeconds, pitchDeg, rollDeg, yawDeg);

  const float tSeconds = (now - flightStartMs) / 1000.0f;
  const float battPercent = readBatteryPercent();

  // Sirf data row print hoti hai—startup/debug text nahi—taaki parser ko clean CSV mile.
  Serial.printf("%.2f,%.2f,%.2f,%.2f,%.2f,%.2f,%.2f\n",
                tSeconds,
                filteredAltitudeM,
                filteredVelocityMs,
                pitchDeg,
                rollDeg,
                yawDeg,
                battPercent);
}
