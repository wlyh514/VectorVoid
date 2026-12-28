fn main() -> Result<(), Box<dyn std::error::Error>> {
    println!("cargo:rerun-if-changed=wire.proto");

    let mut config = prost_build::Config::new();
    config
        .protoc_executable(protoc_bin_vendored::protoc_bin_path()?)
        .type_attribute(".", "#[derive(serde::Serialize)]")
        .bytes([".vv.Snapshot.recording"])
        .field_attribute(".vv.Snapshot.recording", "#[serde(skip)]");

    // The benchmark's JSON patch should omit unchanged fields, but preserve
    // present default values, empty events, and a present (even empty) order.
    let skip_none = "#[serde(skip_serializing_if = \"Option::is_none\")]";
    for field in [
        "tick", "time", "time_years", "years_per_second", "map_half_size", "match_state", "walls",
        "self_ship", "stars", "planets", "gates", "contacts", "entities", "torpedoes", "tracers",
        "debris", "route_preview", "events", "civs", "blackholes", "special_projects",
        "dust_clouds", "wormholes",
    ] {
        config.field_attribute(format!(".vv.ViewPatch.{field}"), skip_none);
    }
    for message in [
        "StarsPatch", "PlanetsPatch", "GatesPatch", "ContactsPatch", "NonCivEntitiesPatch",
        "TorpedoesPatch", "TracersPatch", "DebrisPatch", "CivsPatch", "BlackholesPatch",
        "SpecialProjectsPatch", "DustCloudsPatch", "WormholesPatch",
    ] {
        config.field_attribute(format!(".vv.{message}.order"), skip_none);
        for field in ["upserts", "removals"] {
            config.field_attribute(
                format!(".vv.{message}.{field}"),
                "#[serde(skip_serializing_if = \"Vec::is_empty\")]",
            );
        }
    }
    for (message, fields) in [
        ("OwnShipPatch", concat!(
            "id name color pos vel thrust heading engine_power gravity drive_penalty net_accel ",
            "alive extracted death_reason hp max_hp taking_wall_damage sensor_range resources caps ",
            "population max_population active_ratio biomass_depleted slots weapon_cooldowns ",
            "inventory auto_equip factory_queue factory_progress rates completed_tech_mask tech_progress ",
            "active_projects max_research_projects nav_mode cruise_speed route orbit_captured ",
            "target_ship target_entity auto_engage drone_jamming sensor_range_lv2 active_special_project",
        )),
        ("PlanetUpdate", "star_id name kind pos radius orbit_range seed currently_visible"),
        ("ContactUpdate", "name color pos vel heading engine_power hp max_hp drone_jamming exposed_by_pulsar"),
        ("NonCivEntityUpdate", "kind name color pos vel heading engine_power hp max_hp drone_jamming exposed_by_pulsar anchor_gate_id"),
    ] {
        for field in fields.split_ascii_whitespace() {
            config.field_attribute(format!(".vv.{message}.{field}"), skip_none);
        }
    }
    for message in ["PlanetsPatch", "ContactsPatch", "NonCivEntitiesPatch"] {
        config.field_attribute(
            format!(".vv.{message}.updates"),
            "#[serde(skip_serializing_if = \"Vec::is_empty\")]",
        );
    }

    config.compile_protos(&["wire.proto"], &["."])?;
    Ok(())
}
