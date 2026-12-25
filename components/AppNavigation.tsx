"use client";

import { Compass, Route, Heart } from "lucide-react";

export type AppTab = "discover" | "journey" | "saved";

const items = [
  { id: "discover", label: "Discover", icon: Compass },
  { id: "journey", label: "Plan a Journey", icon: Route },
  { id: "saved", label: "Saved Places", icon: Heart }
] as const;

export default function AppNavigation({ active, onNavigate, layout }: {
  active: AppTab;
  onNavigate: (tab: AppTab) => void;
  layout: "desktop" | "mobile";
}) {
  return (
    <nav className={`${layout}-nav app-navigation`} aria-label={layout === "desktop" ? "Main navigation" : "Mobile navigation"}>
      {items.map(({ id, label, icon: Icon }) => (
        <button
          key={id}
          type="button"
          className={active === id ? "nav-active" : ""}
          aria-current={active === id ? "page" : undefined}
          onClick={() => onNavigate(id)}
        >
          <Icon size={18} aria-hidden="true" />
          <span>{label}</span>
        </button>
      ))}
    </nav>
  );
}
