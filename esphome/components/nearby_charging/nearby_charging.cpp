#include "nearby_charging.h"
#include "esphome/components/json/json_util.h"
#include "esphome/core/time.h"
#include "esphome/core/log.h"
#include <zlib.h>
#if defined(USE_ESP32) && defined(USE_MDNS)
#include <mdns.h>
#endif
#ifdef USE_ESP32
#include "esp_heap_caps.h"
#include "freertos/FreeRTOS.h"
#include "freertos/task.h"
#endif

namespace esphome::nearby_charging {
namespace {
constexpr double RAD = 0.017453292519943295;
constexpr double EARTH_METRES = 6371000;
constexpr uint32_t DAY = 86400;

// LAN-only diagnostics contain states and counts, never coordinates or tariff IDs.
void publish_status(const char *key, const char *value) {
#if defined(USE_ESP32) && defined(USE_MDNS) && !defined(USE_API)
  mdns_service_txt_item_set("_http", "_tcp", key, value);
#endif
}

int date_number(const char *text) {
  if (!text || strlen(text) < 10 || text[4] != '-' || text[7] != '-') return 0;
  int date = 0;
  for (int i = 0; i < 10; ++i) {
    if (i == 4 || i == 7) continue;
    if (text[i] < '0' || text[i] > '9') return 0;
    date = date * 10 + text[i] - '0';
  }
  return date;
}

time_t utc_timestamp(const char *text) {
  if (!text || strlen(text) < 20 || text[strlen(text) - 1] != 'Z') return 0;
  char timestamp[20]{};
  memcpy(timestamp, text, 19);
  if (timestamp[10] != 'T') return 0;
  timestamp[10] = ' ';
  ESPTime stamp{};
  if (!ESPTime::strptime(timestamp, 19, stamp)) return 0;
  stamp.recalc_timestamp_utc(false);
  return stamp.timestamp;
}

bool recent(const char *text, time_t now) {
  const auto stamp = utc_timestamp(text);
  return stamp > 0 && stamp <= now && now - stamp < DAY;
}

std::string key(const char *party, const char *id) {
  return std::string(party) + ":" + id;
}
}  // namespace

// Read one JSON object at a time from the gzip stream. Only matching records
// are parsed as JSON, and the gzip checksum is verified before publishing.
class NearbyCharging::TariffReader {
 public:
  TariffReader(Cache &cache, float fallback_vat) : cache_(cache), fallback_vat_(fallback_vat) {
#ifdef USE_ESP32
    stream_.zalloc = [](void *, unsigned count, unsigned size) -> void * {
      return heap_caps_calloc(count, size, MALLOC_CAP_SPIRAM | MALLOC_CAP_8BIT);
    };
    stream_.zfree = [](void *, void *memory) { heap_caps_free(memory); };
#endif
    initialized_ = inflateInit2(&stream_, 15 + 16) == Z_OK;
  }
  ~TariffReader() { if (initialized_) inflateEnd(&stream_); }
  bool complete() const { return ended_ && closed_ && depth_ == 0; }
  bool consume(const char *data, size_t size) {
    if (!initialized_ || ended_) return false;
    stream_.next_in = reinterpret_cast<Bytef *>(const_cast<char *>(data));
    stream_.avail_in = size;
    do {
      stream_.next_out = output_.data();
      stream_.avail_out = output_.size();
      const int result = inflate(&stream_, Z_NO_FLUSH);
      if (result != Z_OK && result != Z_STREAM_END && result != Z_BUF_ERROR) return false;
      const size_t written = output_.size() - stream_.avail_out;
      if ((expanded_ += written) > 192 * 1024 * 1024) return false;
      for (size_t i = 0; i < written; ++i)
        if (!character_(output_[i])) return false;
      if (result == Z_STREAM_END) {
        ended_ = true;
        return stream_.avail_in == 0;
      }
      if (result == Z_BUF_ERROR) return stream_.avail_in == 0;
#ifdef USE_ESP32
      // Yield between chunks so the idle task and Wi-Fi continue to run.
      if (++chunks_ % 32 == 0) vTaskDelay(1);
#endif
    } while (stream_.avail_in || stream_.avail_out == 0);
    return true;
  }

 private:
  bool character_(char ch) {
    if (!depth_) {
      if (ch == '[' && !opened_) { opened_ = true; return true; }
      if (ch == ']' && opened_ && !closed_) { closed_ = true; return true; }
      if (ch == ',' && opened_ && !closed_) return true;
      if (ch != '{') return ch == ' ' || ch == '\n' || ch == '\r' || ch == '\t';
      if (!opened_ || closed_) return false;
      depth_ = 1;
      oversized_ = false;
      object_.assign(1, ch);
      return true;
    }
    // Large tariff objects are complex tariffs we cannot display. Still scan
    // their structure so one unrelated record cannot discard the whole feed.
    if (object_.size() < 8192) object_.push_back(ch);
    else oversized_ = true;
    if (quoted_) {
      if (escaped_) escaped_ = false;
      else if (ch == '\\') escaped_ = true;
      else if (ch == '"') quoted_ = false;
    } else if (ch == '"') quoted_ = true;
    else if (ch == '{') ++depth_;
    else if (ch == '}' && --depth_ == 0) return oversized_ || record_();
    return true;
  }

  bool record_() {
    for (auto &tariff : cache_.tariffs) {
      if (!tariff.key[0] || object_.find(strchr(tariff.key, ':') + 1) == std::string::npos) continue;
      if (!json::parse_json(object_, [&](JsonObject root) {
        if (key(root["party_id"] | "", root["id"] | "") != tariff.key) return true;
        const std::string type = root["type"] | "";
        auto elements = root["elements"].as<JsonArray>();
        if ((!type.empty() && type != "REGULAR" && type != "AD_HOC_PAYMENT") ||
            strcmp(root["currency"] | "", "EUR") || elements.size() != 1 ||
            !root["min_price"].isNull() || !root["max_price"].isNull() ||
            !root["end_date_time"].isNull()) return true;
        const auto starts_at = utc_timestamp(root["start_date_time"].as<const char *>());
        if (!root["start_date_time"].isNull() && starts_at <= 0) return true;
        bool confirmed = !type.empty();
        const auto restrictions = elements[0]["restrictions"].as<JsonObject>();
        for (auto pair : restrictions) {
          const std::string field = pair.key().c_str();
          if (!pair.value().isNull() && field != "start_date" && field != "end_date") return true;
        }
        float rate = NAN;
        const auto components = elements[0]["price_components"].as<JsonArray>();
        for (const auto part : components) {
          const float price = part["price"] | NAN;
          if (!std::isfinite(price) || price < 0) return true;
          const char *component = part["type"] | "";
          if (!strcmp(component, "FLAT")) continue;  // The driver uses a fixed session fee.
          if (strcmp(component, "ENERGY")) {
            if (price != 0) return true;  // Only fixed per-kWh tariffs are comparable on the ESP.
            continue;
          }
          const bool has_vat = !part["vat"].isNull();
          const float vat = has_vat ? part["vat"] | NAN : fallback_vat_;
          if (!has_vat && price > 0) confirmed = false;
          const int step = part["step_size"] | 0;
          if (!std::isfinite(vat) || vat < 0 || step <= 0 || std::isfinite(rate)) return true;
          rate = price * (1 + vat / 100);
          tariff.energy_step_wh = step;
        }
        const auto *start = restrictions["start_date"].as<const char *>();
        const auto *end = restrictions["end_date"].as<const char *>();
        if ((start && !date_number(start)) || (end && !date_number(end))) return true;
        tariff.rate = rate;
        tariff.regular = type == "REGULAR";
        tariff.confirmed = confirmed;
        tariff.starts_at = starts_at;
        tariff.starts = date_number(start);
        tariff.ends = date_number(end);
        return true;
      })) return false;
    }
    return true;
  }

  Cache &cache_;
  float fallback_vat_;
  z_stream stream_{};
  std::array<unsigned char, 4096> output_;
  std::string object_;
  size_t expanded_{0}, chunks_{0};
  int depth_{0};
  bool oversized_{false};
  bool initialized_{false}, opened_{false}, closed_{false}, ended_{false}, quoted_{false}, escaped_{false};
};

void NearbyCharging::setup() {
  // A different search centre or radius starts with its own tariff set.
  char location[64];
  snprintf(location, sizeof(location), "ndw-v4:%.6f:%.6f:%d:%.2f", lat_, lon_, radius_, fallback_vat_);
  preference_ = global_preferences->make_preference<Cache>(fnv1_hash(location), true);
  preference_.load(&cache_);
  if (!cache_.updated) cache_.attempted = 0;
}

std::string NearbyCharging::locations_url() const {
  const double dy = radius_ / EARTH_METRES / RAD;
  const double dx = dy / cos(lat_ * RAD);
  char bbox[96];
  snprintf(bbox, sizeof(bbox), "%.7f,%.7f,%.7f,%.7f", lon_ - dx, lat_ - dy, lon_ + dx, lat_ + dy);
  return std::string("https://dotnl.ndw.nu/api/rest/geojson/dynamic-road-status/charge-point-data/v1/features?bbox=") + bbox;
}

bool NearbyCharging::load_locations(const std::string &body, time_t now) {
  std::vector<Station> stations;
  std::vector<std::string> keys;
  if (!json::parse_json(body, [&](JsonObject root) {
    auto features = root["features"].as<JsonArray>();
    if (features.isNull() || features.size() >= 1000) return false;
    for (const auto feature : features) {
      auto coords = feature["geometry"]["coordinates"].as<JsonArray>();
      const double lat = coords[1] | NAN, lon = coords[0] | NAN;
      if (!std::isfinite(lat) || !std::isfinite(lon)) continue;
      const double dy = sin((lat - lat_) * RAD / 2), dx = sin((lon - lon_) * RAD / 2);
      const double a = dy * dy + cos(lat * RAD) * cos(lat_ * RAD) * dx * dx;
      const double distance = 2 * EARTH_METRES * asin(sqrt(std::clamp(a, 0.0, 1.0)));
      if (distance > radius_) continue;
      const auto props = feature["properties"].as<JsonObject>();
      const auto groups = props["availabilities"].as<JsonArray>();
      Station station;
      station.name = props["address"] | (feature["id"] | "");
      station.distance = distance;
      const bool fresh = recent(props["last_updated"] | "", now);
      bool all_occupied = groups.size() > 0;
      for (const auto group : groups) {
        const int free = group["available"] | -1;
        all_occupied &= free == 0;
        if (fresh && free > 0) station.status = Status::FREE;
        if (strcmp(group["connector_type"] | "", "IEC_62196_T2") ||
            strncmp(group["power_type"] | "", "AC", 2)) continue;
        ConnectorGroup compatible;
        compatible.free = fresh ? std::max(0, free) : 0;
        const auto tariffs = group["tariff_ids"].as<JsonArray>();
        for (const auto tariff : tariffs) {
          const auto *id = tariff.as<const char *>();
          if (!id || !*id) continue;
          auto match = key(props["cpo_id"] | "", id);
          if (match.size() >= sizeof(Tariff::key)) continue;
          compatible.tariffs.push_back(match);
          keys.push_back(std::move(match));
        }
        if (!compatible.tariffs.empty()) station.groups.push_back(std::move(compatible));
      }
      if (fresh && all_occupied) station.status = Status::OCCUPIED;
      stations.push_back(std::move(station));
    }
    return true;
  })) return false;

  std::sort(stations.begin(), stations.end(), [](const Station &a, const Station &b) { return a.distance < b.distance; });
  stations_ = std::move(stations);
  bool changed = false;
  for (const auto &match : keys) {
    if (std::any_of(cache_.tariffs.begin(), cache_.tariffs.end(), [&](const Tariff &t) { return match == t.key; })) continue;
    auto slot = std::find_if(cache_.tariffs.begin(), cache_.tariffs.end(), [](const Tariff &t) { return !t.key[0]; });
    if (slot == cache_.tariffs.end()) break;
    memcpy(slot->key, match.c_str(), match.size() + 1);
    changed = true;
  }
  if (changed) preference_.save(&cache_);
  return true;
}

void NearbyCharging::report_locations(const char *state) const {
  publish_status("ndw_locations", state);
}

NearbyCharging::Offer NearbyCharging::offer(const Station &station, time_t now, float kwh, bool confirmed_only) const {
  Offer best;
  if (!cache_.updated || now < cache_.updated || now - cache_.updated >= 7 * DAY) return best;
  const auto local = ESPTime::from_epoch_local(now);
  const int date = local.year * 10000 + local.month * 100 + local.day_of_month;
  const auto wh = std::lround(kwh * 1000);
  for (const auto &group : station.groups) {
    Offer cheapest;
    for (const auto &match : group.tariffs) {
      for (const auto &tariff : cache_.tariffs) {
        if (match != tariff.key || !std::isfinite(tariff.rate) || (confirmed_only && !tariff.confirmed) ||
            (tariff.starts_at && now < tariff.starts_at) ||
            (tariff.starts && date < tariff.starts) || (tariff.ends && date >= tariff.ends)) continue;
        // OCPI rounds the session energy up to a whole billing increment in Wh.
        const auto step = tariff.energy_step_wh;
        const float cost = tariff.rate * std::ceil(static_cast<double>(wh) / step) * step / 1000;
        if (!std::isfinite(cheapest.energy_cost) || (tariff.confirmed && !cheapest.confirmed) ||
            (tariff.confirmed == cheapest.confirmed && cost < cheapest.energy_cost))
          cheapest = {tariff.rate, group.free, tariff.regular, tariff.confirmed, cost};
      }
    }
    if (!std::isfinite(cheapest.energy_cost)) continue;
    const bool same_availability = (group.free > 0) == (best.free > 0);
    if (!std::isfinite(best.energy_cost) || (group.free > 0 && best.free == 0) ||
        (same_availability && ((cheapest.confirmed && !best.confirmed) ||
         (cheapest.confirmed == best.confirmed && cheapest.energy_cost < best.energy_cost))))
      best = cheapest;
    else if (same_availability && cheapest.energy_cost == best.energy_cost && cheapest.rate == best.rate &&
             cheapest.regular == best.regular && cheapest.confirmed == best.confirmed)
      best.free += group.free;
  }
  return best;
}

void NearbyCharging::refresh_tariffs(time_t now, std::function<void()> done) {
  // A transient transport failure should not hide prices for the rest of the day.
  constexpr uint32_t RETRY_SECONDS = 300;
  const auto interval = cache_.attempted == cache_.updated ? DAY : RETRY_SECONDS;
  if (tariff_loading_ || !cache_.tariffs[0].key[0] ||
      now < cache_.attempted || now - cache_.attempted < interval) return;
  auto snapshot = std::make_shared<Cache>(cache_);
  for (auto &tariff : snapshot->tariffs) tariff.rate = NAN;
  struct Download {
    size_t bytes{};
    bool invalid_gzip{};
  };
  auto download = std::make_shared<Download>();
  if (!http_->enqueue([snapshot, download, fallback_vat = fallback_vat_] {
    TariffReader reader(*snapshot, fallback_vat);
    background_http::Request request;
    request.url = "https://opendata.ndw.nu/charging_point_tariffs_ocpi.json.gz";
    request.max_bytes = 16 * 1024 * 1024;
    // The full NDW feed takes over a minute on the 5-inch device.
    request.timeout_ms = 110000;
    auto reply = background_http::perform_http(request, [&](const char *bytes, size_t size) {
      download->bytes += size;
      const bool valid = reader.consume(bytes, size);
      download->invalid_gzip = !valid;
      return valid;
    });
    if (!reader.complete()) reply.status_code = 0;
    return reply;
  }, [this, snapshot, download, now, done = std::move(done)](background_http::Reply reply) {
    tariff_loading_ = false;
    tariff_failed_ = reply.status_code != 200;
    char diagnostic[48];
    if (tariff_failed_) {
      snprintf(diagnostic, sizeof(diagnostic), "%s:%lu:%lu",
               download->invalid_gzip ? "gzip" : "http",
               static_cast<unsigned long>(download->bytes), static_cast<unsigned long>(reply.duration_ms));
      publish_status("ndw_tariffs", diagnostic);
      ESP_LOGW("nearby_charging", "NDW tariff refresh failed after %u ms; retry in five minutes",
               static_cast<unsigned>(reply.duration_ms));
      done();
      return;
    }
    // A tap can discover new IDs while the download is in flight.
    for (size_t i = 0; i < cache_.tariffs.size(); ++i)
      if (strcmp(cache_.tariffs[i].key, snapshot->tariffs[i].key) == 0)
        cache_.tariffs[i] = snapshot->tariffs[i];
    cache_.updated = now;
    preference_.save(&cache_);
    const auto count = std::count_if(cache_.tariffs.begin(), cache_.tariffs.end(),
                                     [](const Tariff &t) { return std::isfinite(t.rate); });
    snprintf(diagnostic, sizeof(diagnostic), "matched:%u:%lu", static_cast<unsigned>(count),
             static_cast<unsigned long>(reply.duration_ms));
    publish_status("ndw_tariffs", diagnostic);
    ESP_LOGI("nearby_charging", "Stored %u NDW tariffs", static_cast<unsigned>(count));
    done();
  }, 2)) return;
  tariff_loading_ = true;
  publish_status("ndw_tariffs", "loading");
  cache_.attempted = now;
  preference_.save(&cache_);
}

}  // namespace esphome::nearby_charging
