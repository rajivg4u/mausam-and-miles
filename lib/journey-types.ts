import type { City } from "./types";
export type StopPurpose = "break" | "food" | "sightseeing" | "overnight" | "fuel" | "charging";
export type JourneyStop = { id: number; location: City | null; purpose: StopPurpose; durationMinutes: number };
export type JourneyDraft = { origin: City; destination: City; departure: string; transport: "car" | "motorcycle"; returnDeparture: string | null; travellers: number; stops: JourneyStop[]; forecast: "smart" | "standard" | "detailed"; budget: number | null; maxDrivingHours: number; avoidNight: boolean; avoidTolls: boolean; interests: string[]; fuel: string };
