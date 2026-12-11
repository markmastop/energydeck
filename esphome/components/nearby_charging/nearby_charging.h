#pragma once

#include "esphome/components/background_http/background_http.h"
#include "esphome/core/preferences.h"
#include <array>
#include <cmath>

namespace esphome::nearby_charging {

class NearbyCharging : public Component {
 public:
  enum class Status { UNKNOWN, FREE, OCCUPIED };
  struct Offer {
    float rate{NAN};
    int free{0};
    bool regular{false};
    bool confirmed{false};
    float energy_cost{NAN};
  };
  struct ConnectorGroup {
    std::vector<std::string> tariffs;
    int free{};
  };
  struct Station {
    std::string name;
    double distance{};
    Status status{};
    std::vector<ConnectorGroup> groups;
  };

  NearbyCharging(background_http::BackgroundHttp *http, double lat, double lon, int radius, float fallback_vat)
      : http_(http), lat_(lat), lon_(lon), radius_(radius), fallback_vat_(fallback_vat) {}
  void setup() override;
  std::string locations_url() const;
  bool load_locations(const std::string &body, time_t now);
  void refresh_tariffs(time_t now, std::function<void()> done);
  Offer offer(const Station &station, time_t now, float kwh, bool confirmed_only = false) const;
  bool tariff_loading() const { return tariff_loading_; }
  bool tariff_failed() const { return tariff_failed_; }
  void report_locations(const char *state) const;
  const std::vector<Station> &stations() const { return stations_; }

 private:
  struct Tariff {
    char key[80]{};
    float rate{NAN};
    int starts{0}, ends{0}, energy_step_wh{1};
    time_t starts_at{0};
    bool regular{false}, confirmed{false};
  };
  struct Cache {
    std::array<Tariff, 32> tariffs;
    uint32_t attempted{0}, updated{0};
  };
  class TariffReader;
  background_http::BackgroundHttp *http_;
  double lat_, lon_;
  int radius_;
  float fallback_vat_;
  bool tariff_loading_{false}, tariff_failed_{false};
  ESPPreferenceObject preference_;
  Cache cache_;
  std::vector<Station> stations_;
};

}  // namespace esphome::nearby_charging
