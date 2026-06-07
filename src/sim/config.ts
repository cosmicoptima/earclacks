// World units are arena-space; the renderer scales them to pixels. Tune feel here.
export const WORLD = 1000; // square arena edge length, in world units
export const DT = 1 / 120; // fixed sim timestep (seconds). Sim is framerate-independent.

export const BALL_RADIUS = 56;
export const BALL_SPEED = 420; // initial launch speed; gravity takes over from there
export const GRAVITY = 2400; // downward acceleration (world units / s^2)
export const RESTITUTION = 1.0; // 1 = energy-preserving bounces, so the arena stays lively
export const MIN_FLOOR_BOUNCE = 1400; // floor always kicks back at least this fast — never settles into a pile
export const START_HP = 100;
export const CONTACT_DAMAGE = 3.5; // placeholder: bodies bite on contact so a winner emerges
