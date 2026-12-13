import type { City } from "./types";
export type StopPurpose = "break" | "food" | "sightseeing" | "overnight" | "fuel" | "charging";
export type JourneyStop = { id: number; location: City | null; purpose: StopPurpose; durationMinutes: number; nights: number; resumeTime: string };
export type ReturnMode = "direct" | "reverse" | "custom";
export type JourneyDraft = { origin: City; destination: City; departure: string; transport: "car" | "motorcycle"; returnDeparture: string | null; returnMode: ReturnMode | null; returnStops: JourneyStop[]; travellers: number; stops: JourneyStop[]; forecast: "smart" | "standard" | "detailed"; budget: number | null; maxDrivingHours: number; avoidNight: boolean; avoidTolls: boolean; interests: string[]; fuel: string };
export type RoutePoint = [number, number]; // latitude, longitude
export type JourneyCheckpoint = { point: RoutePoint; distanceKm: number; arrival: string };
export type ScheduledStop = { name: string; point: RoutePoint; arrival: string; departure: string; distanceKm: number; nights?: number; purpose?: StopPurpose };
export type JourneyRoute = { originName?: string; geometry: RoutePoint[]; distanceKm: number; drivingSeconds: number; departure: string; arrival: string; stops: ScheduledStop[]; checkpoints: JourneyCheckpoint[]; adaptiveCandidates?: JourneyCheckpoint[] };
export type JourneyResult = { outbound: JourneyRoute; inbound: JourneyRoute | null; notices: string[] };
