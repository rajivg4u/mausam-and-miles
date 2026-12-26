

import type { WeatherData, Place } from "./types";

export type Recommendation = {
  title: string;
  description: string;
  type: "outdoor" | "indoor" | "family";
};

export function getWeatherDescription(code: number): string {
  if (code === 0) return "Clear sky";
  if ([1, 2, 3].includes(code)) return "Partly cloudy";
  if ([45, 48].includes(code)) return "Foggy";
  if ([51, 53, 55, 61, 63, 65].includes(code)) return "Rainy";
  if ([71, 73, 75, 77].includes(code)) return "Snow";
  if ([80, 81, 82].includes(code)) return "Rain showers";
  if ([95, 96, 99].includes(code)) return "Thunderstorm";
  return "Variable weather";
}

export function getWeatherIcon(code: number): string {
  if (code === 0) return "☀️";
  if ([1, 2, 3].includes(code)) return "⛅";
  if ([45, 48].includes(code)) return "🌫️";
  if ([51, 53, 55, 61, 63, 65, 80, 81, 82].includes(code)) return "🌧️";
  if ([71, 73, 75, 77].includes(code)) return "❄️";
  if ([95, 96, 99].includes(code)) return "⛈️";
  return "🌤️";
}

export function getRecommendations(
  weather: WeatherData
): Recommendation[] {
  const { temperature, rainProbability } = weather.hourly[0] ?? {
    temperature: weather.current.temperature,
    rainProbability: null
  };

  const rainy = rainProbability !== null && rainProbability >= 50;
  const hot = temperature >= 35;
  const pleasant = temperature >= 20 && temperature <= 32;

  // Return recommendations in descending preference for the upcoming forecast.
  if (rainy) {
    return [
      {
        title: "Explore indoor attractions",
        description: "Consider museums, galleries, indoor experiences and shopping.",
        type: "indoor"
      },
      {
        title: "Plan a food trail",
        description: "Discover local restaurants and regional food experiences.",
        type: "family"
      },
      {
        title: "Keep outdoor travel flexible",
        description: "Check local rainfall and road conditions before leaving, and postpone outdoor trips if conditions are poor.",
        type: "outdoor"
      }
    ];
  }

  if (hot) {
    return [
      {
        title: "Choose indoor experiences",
        description: "Museums, indoor attractions and air-conditioned venues are preferable.",
        type: "indoor"
      },
      {
        title: "Plan a relaxed family outing",
        description: "Prefer shaded or indoor venues with refreshments.",
        type: "family"
      },
      {
        title: "Explore during cooler hours",
        description: "Save outdoor attractions for a cooler period, such as before 9 AM, when conditions permit.",
        type: "outdoor"
      }
    ];
  }

  if (pleasant && rainProbability !== null) {
    return [
      {
        title: "Explore nearby attractions",
        description: "Good conditions for sightseeing and outdoor exploration.",
        type: "outdoor"
      },
      {
        title: "Plan a family outing",
        description: "Consider parks, gardens and cultural attractions.",
        type: "family"
      },
      {
        title: "Discover local experiences",
        description: "Explore museums, cultural centres and covered local markets.",
        type: "indoor"
      }
    ];
  }

  return [
    {
      title: "Consider indoor activities",
      description: "Museums, galleries and cultural venues are flexible options.",
      type: "indoor"
    },
    {
      title: "Plan a family experience",
      description: "Choose attractions that suit the day's weather.",
      type: "family"
    },
    {
      title: "Explore local attractions",
      description: "Check the forecast for your chosen destination before travelling.",
      type: "outdoor"
    }
  ];
}

export function getPlaceCategory(place: Place): string {
  return place.category.toLowerCase();
}

export function estimateEntryCost(place: Place): number {
  const category = place.category.toLowerCase();

  if (category.includes("museum")) return 100;
  if (category.includes("theme")) return 700;
  if (category.includes("zoo")) return 150;
  if (category.includes("park")) return 30;
  if (category.includes("castle")) return 100;
  if (category.includes("monument")) return 50;

  return 0;
}

