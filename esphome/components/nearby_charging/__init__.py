import esphome.codegen as cg
import esphome.config_validation as cv
from esphome.components import background_http
from esphome.const import CONF_ID
from esphome.core import CORE

DEPENDENCIES = ["background_http", "json"]
NearbyCharging = cg.esphome_ns.namespace("nearby_charging").class_("NearbyCharging", cg.Component)
CONFIG_SCHEMA = cv.Schema({
    cv.GenerateID(): cv.declare_id(NearbyCharging),
    cv.Required("transport"): cv.use_id(background_http.BackgroundHttp),
    cv.Required("latitude"): cv.float_range(min=-89, max=89),
    cv.Required("longitude"): cv.float_range(min=-180, max=180),
    cv.Required("fallback_vat"): cv.float_range(min=0),
    cv.Required("radius"): cv.int_range(min=25, max=1000),
}).extend(cv.COMPONENT_SCHEMA)


async def to_code(config):
    if CORE.is_esp32:
        from esphome.components.esp32 import add_idf_component
        add_idf_component(name="espressif/zlib", ref="1.3.2~2")
    else:
        cg.add_build_flag("-lz")
    transport = await cg.get_variable(config["transport"])
    var = cg.new_Pvariable(config[CONF_ID], transport, config["latitude"], config["longitude"], config["radius"], config["fallback_vat"])
    await cg.register_component(var, config)
