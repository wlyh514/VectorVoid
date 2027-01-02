# vector void

This is a multiplayer pvpve extraction game set on a 2d galaxy. Each player plays a civilization based on a spaceship. 4 walls of death pushes towards the center of the map, where some warp gates are scattered and acts as extraction points. 

## A prototype

`gravity` (~/Documents/projects/gravity/) is a prototype that can be used as a rough reference on game ui, physics, map generation, engine and autopilot. 

## Ships

The is the player's character in the game, representing a civilization, modeled as a shapeless point with velocity and acceleration vectors in the game world, displayed as the small spaceship icon in the gravity prototype, with different theme colors assigned to each player in the game. During the game, the player will spend time navigating the ship across the map between stars, plan their route, engage autopilot, plan resources, research tech, dock on orbit around stars or planets for supplies, and avoid or engage combat with other civilizations. 

## Resource Management

A core component of the game. Be flexible when coding this part as more resources might be added later. 

- Fuel: Engine manuvor costs fuel, and staying near a star slowly refuels, just like in the gravity prototype. Additionally, other facilities on ship like research stations and artileries also consume fuel. 
- Biomass: Consumption ~ on board active population. Depletion deactivates all population on board. Can be extracted when orbiting an inhabitable (a planet type, players can't actually send population there)  planet. 
- Mineral: For building modules, firing Artillery, and running Repair Bays. Can be extracted when orbiting a rock planet. 
- Items: Non fungible resources, like facility modules

## Facilities

Each ship has 6 facility slots. Storage capacity (200 fuel / 200 biomass / 220 mineral), onboard fabrication rate (1.8 work/yr while powered), population cap (60), and population growth (0.28 pop/yr whenever biomass > 1) are constant hull baselines rather than separate facilities.

Each ship starts with a Research Station and Defense Drones installed, plus two different modules in cargo drawn from the blueprints unlocked by its starting technologies. The match seed determines the draw.

Researching a higher tier replaces lower-tier facilities of that kind in slots, cargo, factory orders and production options. Orders keep their accumulated work and original payment. Equipping timers and operational modes stay unchanged.

Auto-equip is on by default. When a module finishes in the factory queue, it starts equipping in the first empty slot. If all slots are occupied or auto-equip is off, the module goes into cargo. Equipping takes the same time whether started automatically or manually. Unequipping an installed module takes 75% of its equip time before freeing the slot and returning the module to cargo. Changing the auto-equip setting leaves existing cargo and slots alone.

Unequipped modules in cargo can be dismantled in the ship's built-in fabricator to recover 1/3 of their build cost. Dismantling consumes fabrication work (blocking the factory queue until completed or cancelled).

- Research Station: Each lab supports up to seven researchers. Add labs to use a larger crew, or upgrade a lab to increase output per researcher.
- Repair Bay: Research Gravitic Theory → Core Drills → Composite Hull to unlock. Each enabled, powered bay draws 0.12 fuel per year and restores 0.35 hull HP per worker per year (up to five workers, 1.75 HP/yr), consuming 0.40 mineral per HP repaired. Repairs stop at maximum HP or when minerals run out.
- Weapon: see the combat section (Artilleries also consume mineral per shot).
- Empty: Does not hold population, does nothing. 

Active crew limit can be adjusted with a slider; as total population changes, the slider knob shifts along the `0..population` track to keep the chosen active crew headcount constant. Active crew beyond open facility workstations remain awake on standby without a job (consuming biomass and ready to staff facilities quickly). Each installed facility has three states: **Off** (target workers = 0, no fuel upkeep), **Normal** (implicit, shares remaining crew evenly after prioritized facilities are filled), and **Prioritized** (filled first up to workstation capacity). Waking crew from hibernation is slow (1.0 pop/yr), while moving active crew between jobs/standby or entering hibernation is fast (2.0 pop/yr). 

## Tech Tree

The match's research progress multiplier scales base lab output (default 1×, range 0.1×–10×). The pulsar bonus applies separately. All labs pool their output into one project at a time. Switching technologies preserves progress. A research special project occupies that same slot until paused or completed.

Theoretical Physics forms the inner tree. Each theory adds 1% to research output. Applied branches provide the larger bonuses, facility blueprints and extraction capability.

- Gravitic Theory opens Ion Injectors and Core Drills. These lead to propulsion, weapon, hull and fabrication upgrades.
- Entropy Control builds on Gravitic Theory and opens Solar Collectors and Closed-Loop Biosphere.
- Field Manipulation also builds on Gravitic Theory. Wideband Sensors lead to Swarm Guidance and Deep Scan Array (which also grants cross-wormhole vision at 80% remaining sensor distance). Combine the sensors with Ion Injectors for Phase Folding, then Singularity Forge.
- Quantum Superposition follows Field Manipulation. Combine it with Deep Scan Array for Quantum Optics, or branch into Wormhole Stabilization to unlock wormhole transit and autopilot wormhole routing.

Extraction: Elder Cipher is an independent technology available immediately (sensor & research bonus). Warp Gate Activation cannot be researched directly — it is awarded exclusively by completing cyan-coded Gate Activation Cipher special projects, which spawn across the map in count `floor(num_civs / 2)` (minimum 1).

All civilizations share the same technology graph. Drag to pan between branches. Hover or focus a technology to inspect its requirements, progress and benefits, or click or tap to select it.

## The Map 

The galaxy would look somewhat like in the gravity prototype. Some additions

- On maps with closing walls, the final arena contains a warp gate and a resupply system. Its habitable planet hosts one of the match's Gate Activation Ciphers. Once the walls stop, if every gate is dormant and no surviving, unextracted civilization knows Warp Gate Activation, that cipher becomes available to research again from scratch.
- Rare pulse star, staying near it grants bonus research multiplier, ~ 1/r^2 with cap. Does not grant fuel, and exposes all ships, planets within the system. These stars will be more noticible on player maps. 
- Warp gates: To activate a dormant gate, unlock Warp Gate Activation (via a Gate Activation Cipher special project) and keep at least one crew member active while docked. Two formidable autonomous Guardian Drones (non-civilization entities) patrol the region around each gate and engage any civilization ship entering; they respawn whenever an active gate closes and returns to dormant. Once the Death Walls finish closing in, surviving and newly respawned guardians gain full vision across the final remaining arena, regroup into a coordinated pack, patrol the remaining area together when no ships are inside, and focus-fire surviving ships down. The current operator keeps control while eligible. If the channel is abandoned, progress decays; a different operator starts over. For 30 game years after activation, any number of civilizations can escape, even without the tech. Extraction does not extend the window. Once the gate closes, a qualified crew must clear the respawned guardians and activate it again from scratch. Gate locations are public; status and time remaining require visibility.
- Wormholes: Generate randomly across the map in well-separated pairs connected by thin dotted lines. Locations are public to all civilizations like stars; double-clicking a wormhole moves the camera to its pair. Civilizations with Wormhole Stabilization can traverse between paired wormholes while preserving velocity, and autopilot automatically considers wormhole shortcuts. Deep Scan Array grants vision across wormholes at 80% remaining sensor distance.

## Navigating the galaxy

Players can steer manually or plan an autopilot route on the map, set cruise speed, follow targets and review estimated fuel costs. Right-click replaces the route. Shift + right-click or a stationary long press on touch appends a waypoint. Coordinates are flybys without arrival braking; the ship coasts after the last one. A star or planet is a flyby with collision clearance unless it ends the route, in which case the ship enters orbit. Appending while already in orbit departs immediately. 

Navigation plots projected fuel against elapsed years, including stellar refueling. The line and shaded area distinguish turning, acceleration, cruising and deceleration. Numbered markers on the time axis match orders to estimated arrivals. Orders beyond the forecast remain in the list without an invented arrival time.

## Combat and Information

All players have information on star layout, but number and type of planets (memoized), other civ's ships are hidden behind fog of war. Researching survaliance projects help with this. 

Combats are mostly automatic, players can only control whether to attack a target, and what weapons to use against it (by activating different weapon facilities), plus manuvor strategies. 
Types of weapons: 
- Artilery: long distance, mid accuracy. high atk, long cd
- Drones: short distance, high accuracy, mid atk, reduces opponent artilery accuracy on self  
- Torpedo: research Proximity Torpedoes after Core Drills and equip a Torpedo Launcher. Press M or select the launcher, then click or tap the chart. Aim direction and distance set the initial world velocity (1 km per km/year, up to 240 km/year), independent of the ship’s motion. Gravity bends the flight path. The torpedo detonates on contact with a planet, star or mini black hole, or within 78 km of an enemy ship or guardian. The blast deals 68 damage within 118 km, including to the launching ship. Each shot costs 2 fuel, recharges in 9 years and expires after 140 years.
- Phase Blink: instantly travel up to 1,350 km for 14 fuel, with a 12-year cooldown.
- Mini black hole: deflects ships on impact, dealing 3 damage plus 0.04 per unit of impact speed.

When a ship is down (hp <=0), it becomes a floating debris field without power containing resources, intact modules, and salvageable technology databanks from the destroyed civilization. Ships near it scavenge items (resources, modules, and technologies) sequentially over time. Clicking a debris field opens its scavenging panel where each player can drag or move items to set their own independent scavenging order; already-unlocked technologies are hidden from that player's list and skipped automatically.

An observer has no ship controls. From session setup, or after their civilization dies or extracts, a player may observe the whole galaxy without fog or switch to one civilization's sensor view and inspect its ship systems. An individual result does not end the simulation: the match finishes when every civilization has died or extracted. Its recording can be replayed locally from any viewpoint, including after the multiplayer server releases the match.

## Player AI

AI civilizations use the same ships, sensors and commands as human pilots. Navigation, targeting and abilities follow one mission. A ship can infer competition from recent sightings near a known cipher, but cannot see a rival’s research progress. Warlords can intercept researchers, Archivists favor finishing their own work, and Nomads avoid starting contested races.

Combat-ready ships can scout gates before earning a key. Nearby pilots can cooperate against guardians, focus fire on a target they have seen a rival hit and hold back area weapons. This is temporary, not a formal alliance: a hit can provoke retaliation, and a strong Warlord with a key may turn on a weakened rival after the guardians fall. Once someone starts opening a gate, other pilots can protect the operator and race through without their own key.

## Techinical Requirements

Present the game as a web app, with core game logic in rust, front end with typescript + appopriate libraries and frameworks. The player should be able to start a single player game from a staticly hosted site, by maybe allowing the front end harness to interact with both a remote hosted kernel and a wasm kernel. 

Make the game ui responsive and supports from wide screen to narrow screen. 

Structure code in clear layers so business logic is easy to inspect and update. Use a data oriented design approach. Write type safe typescript code, make invalid states unrepresentable. Do not spam .clone on rust's side. 

Make the game i18n ready. 
