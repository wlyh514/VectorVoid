fn main() -> Result<(), Box<dyn std::error::Error>> {
    println!("cargo:rerun-if-changed=wire.proto");

    let mut config = prost_build::Config::new();
    config
        .protoc_executable(protoc_bin_vendored::protoc_bin_path()?)
        .type_attribute(".", "#[derive(serde::Serialize)]");

    // The benchmark's JSON patch should omit unchanged fields, but preserve
    // present default values, empty events, and a present (even empty) order.
    let skip_none = "#[serde(skip_serializing_if = \"Option::is_none\")]";
    for field in [
        "tick", "time", "time_years", "years_per_second", "map_half_size", "match_state", "walls",
        "self_ship", "stars", "planets", "gates", "contacts", "mines", "tracers", "debris",
        "route_preview", "events", "civs",
    ] {
        config.field_attribute(format!(".vv.ViewPatch.{field}"), skip_none);
    }
    for message in [
        "StarsPatch", "PlanetsPatch", "GatesPatch", "ContactsPatch", "MinesPatch", "TracersPatch",
        "DebrisPatch", "CivsPatch",
    ] {
        config.field_attribute(format!(".vv.{message}.order"), skip_none);
        for field in ["upserts", "removals"] {
            config.field_attribute(
                format!(".vv.{message}.{field}"),
                "#[serde(skip_serializing_if = \"Vec::is_empty\")]",
            );
        }
    }

    config.compile_protos(&["wire.proto"], &["."])?;
    Ok(())
}
