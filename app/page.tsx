"use client";

import dynamic from "next/dynamic";
import { Flag, MapPin as JourneyPin, Coffee as JourneyCoffee, Utensils as JourneyMeal, Armchair, BedDouble, Camera, Fuel, CircleArrowRight } from "lucide-react";
import { journeyEvents } from "@/lib/journey-events";
import { DEFAULT_STOP_PREFERENCES, recommendStops } from "@/lib/stop-recommendations";
import { condition, sampleKey, loadJourneyWeather, sampledRoute, type WeatherResponse, type WeatherSample } from "@/lib/journey-weather";
import type { JourneyResult } from "@/lib/journey-types";
import { attractionScore, qualityReview, rankAttractions, type AttractionSort } from "@/lib/attraction-ranking";
import JourneyPlanner from "@/components/JourneyPlanner";
import AttractionDiscoveryStatus from "@/components/AttractionDiscoveryStatus";
import StopRecommendations from "@/components/StopRecommendations";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { createClient } from "@/lib/supabase/client";
import { useExploreCitySearch } from "@/lib/use-explore-city-search";
import { clearCitySearchCache } from "@/lib/city-search-cache";
import { toDisplayCity } from "@/lib/city-display";
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState
} from "react";
import {
  CloudSun,
  MapPin,
  Search,
  Navigation,
  CalendarDays,
  Wallet,
  Heart,
  RefreshCw,
  Compass,
  Thermometer,
  Wind,
  Droplets,
  Sun,
  ExternalLink
} from "lucide-react";

import {
  getRecommendations,
  getWeatherDescription,
  getWeatherIcon
} from "@/lib/recommendations";

import type {
  City,
  Place,
  WeatherData
} from "@/lib/types";

const EMPTY_JOURNEY_WEATHER:WeatherSample[]=[];
const MapView = dynamic(() => import("@/components/MapView"), {
  ssr: false,
  loading: () => <div className="map-loading">Loading map…</div>
});

type Tab = "discover" | "planner" | "saved";

const DEFAULT_CITY: City = {
  name: "Chennai",
  country: "India",
  latitude: 13.0827,
  longitude: 80.2707
};

function journeyDuration(minutes:number){const m=Math.round(minutes);return `${Math.floor(m/60)}h ${m%60}m`;}
function journeyDate(value:string){return new Date(value).toLocaleDateString("en-GB",{timeZone:"Asia/Kolkata",day:"2-digit",month:"short",year:"numeric"});}
function journeyTime(value:string){return new Date(value).toLocaleTimeString("en-GB",{timeZone:"Asia/Kolkata",hour:"numeric",minute:"2-digit",hour12:true}).toUpperCase()+" IST";}
export default function Home() {
  const router = useRouter();
  const [city, setCity] = useState<City>(DEFAULT_CITY);
  const [weather, setWeather] = useState<WeatherData | null>(null);
  const [weatherLocation, setWeatherLocation] = useState<string | null>(null);
  const weatherRequestId = useRef(0);
  const [places, setPlaces] = useState<Place[]>([]);
  const [radius, setRadius] = useState(10);
  const [tab, setTab] = useState<Tab>("discover");
  const [journeyResult,setJourneyResult]=useState<JourneyResult|null>(null);
  const [journeyDirection,setJourneyDirection]=useState<"full"|"outbound"|"inbound">("outbound");
  const fullJourney = journeyDirection === "full" && !!journeyResult?.inbound;
  const activeJourney=journeyDirection === "inbound" ? journeyResult?.inbound ?? journeyResult?.outbound : journeyResult?.outbound;
  const [showJourneyWeather,setShowJourneyWeather]=useState(true);
  const [journeyWeather,setJourneyWeather]=useState<{result:JourneyResult;data:WeatherResponse;updated:number}|null>(null);
  const [weatherError,setWeatherError]=useState(false);
  const [weatherRetry,setWeatherRetry]=useState(0);
  const [weatherLoading,setWeatherLoading]=useState(false);
  useEffect(()=>{
    setWeatherError(false);
    if(!journeyResult){setJourneyWeather(null);setWeatherLoading(false);return;}
    setWeatherLoading(true);
    const controller=new AbortController();
    const routes=[journeyResult.outbound,...(journeyResult.inbound?[journeyResult.inbound]:[])];
    const apply=(data:WeatherResponse)=>{if(!controller.signal.aborted)setJourneyWeather(old=>{
      const previous=new Map(old?.result===journeyResult?old.data.samples.map(s=>[sampleKey(s),s.forecast] as const):[]);
      return {result:journeyResult,data:{...data,samples:data.samples.map(s=>({...s,forecast:s.forecast??(s.reason==="provider"?previous.get(sampleKey(s))??null:null)}))},updated:Date.now()};
    });};
    loadJourneyWeather(routes,controller.signal,apply).then(apply).catch(()=>{if(!controller.signal.aborted)setWeatherError(true);}).finally(()=>{if(!controller.signal.aborted)setWeatherLoading(false);});
    return ()=>controller.abort();
  },[journeyResult,weatherRetry]);
  const weatherData=journeyWeather?.result===journeyResult?journeyWeather?.data:undefined;
  const selectedRoutes=useMemo(()=>fullJourney&&journeyResult?.inbound?[journeyResult.outbound,journeyResult.inbound]:activeJourney?[activeJourney]:[],[fullJourney,journeyResult,activeJourney]);
  const [preferences,setPreferences]=useState(DEFAULT_STOP_PREFERENCES);
  const [dismissed,setDismissed]=useState<string[]>([]);
  const [selectedEvent,setSelectedEvent]=useState<string|null>(null);
  const groups=useMemo(()=>selectedRoutes.map((route,i)=>{const label=fullJourney?(i===0?'Outbound':'Return'):journeyDirection==='inbound'?'Return':'Outbound';return {route,label,suggestions:recommendStops(route,preferences).filter(s=>!dismissed.includes(`${label}:${s.id}`))};}),[selectedRoutes,fullJourney,journeyDirection,preferences,dismissed]);
  const groupEvents=useMemo(()=>groups.map(journeyEvents),[groups]);
  const events=useMemo(()=>groupEvents.flat(),[groupEvents]);
  const selectedKeys=new Set(selectedRoutes.flatMap(r=>sampledRoute(r,weatherData?.samples??[]).checkpoints).map(sampleKey));
  const selectedSamples=weatherData?.samples.filter(s=>selectedKeys.has(sampleKey(s)))??[];
  const baselineKeys=new Set(selectedRoutes.flatMap(r=>r.checkpoints).map(sampleKey));
  const adaptiveCount=selectedSamples.filter(s=>!baselineKeys.has(sampleKey(s))).length;
  const baselineCount=selectedSamples.length-adaptiveCount;
  const outside=selectedSamples.filter(s=>s.reason==="horizon").length;
  const [heroMode, setHeroMode] = useState<"explore" | "journey">("explore");
  const [unit, setUnit] = useState<"C" | "F">("C");
  const [loadingWeather, setLoadingWeather] = useState(false);
  const [loadingPlaces, setLoadingPlaces] = useState(false);
  const [placeDiscovery, setPlaceDiscovery] = useState("pending");
  const [placeDiscoveryProgress, setPlaceDiscoveryProgress] = useState<number | null>(null);
  const [showPlaceDiscoveryComplete, setShowPlaceDiscoveryComplete] = useState(false);
  const placeDiscoveryKey = useRef<string | null>(null);
  const placeDiscoveryAwaiting = useRef<string | null>(null);
  const [placesRefresh, setPlacesRefresh] = useState(0);
  const [error, setError] = useState("");
  const [category, setCategory] = useState("all");
  const [attractionSort, setAttractionSort] = useState<AttractionSort>("recommended");
  const [travelInterests, setTravelInterests] = useState<string[]>([]);
  const [saved, setSaved] = useState<number[]>([]);
  const [tripDays, setTripDays] = useState(1);
  const [travellers, setTravellers] = useState(2);
  const [transport, setTransport] = useState("car");
  const [foodBudget, setFoodBudget] = useState(500);
  const [entryBudget, setEntryBudget] = useState(0);

  const [userName, setUserName] = useState<string | null>(null);
  const [isAuthenticated, setIsAuthenticated] = useState(false);
  const [accountId,setAccountId]=useState<string|null>(null);
  const previousAccountId=useRef<string|null>(null);
  const [authReady, setAuthReady] = useState(false);
  const [loggingOut, setLoggingOut] = useState(false);
  const citySearch = useExploreCitySearch(authReady && isAuthenticated && heroMode === "explore");
  const { results: searchResults, reset: resetCitySearch } = citySearch;
  const citySearchInput = useRef<HTMLInputElement>(null);
  const searchingCities = citySearch.status === "loading";

  useEffect(() => {
    const supabase = createClient();
    let mounted = true;

    const updateUser = (user: { id: string; email?: string; user_metadata?: { first_name?: string; travel_preferences?: unknown } } | null) => {
      if (!mounted) return;
      setIsAuthenticated(Boolean(user));
      const nextAccountId=user?.id??null;
      if(previousAccountId.current&&previousAccountId.current!==nextAccountId)setJourneyResult(null);
      previousAccountId.current=nextAccountId;
      setAccountId(nextAccountId);
      const interests = user?.user_metadata?.travel_preferences;
      setTravelInterests(Array.isArray(interests) ? interests.filter((v): v is string => typeof v === "string") : []);
      setUserName(user ? (user.user_metadata?.first_name?.trim() || user.email?.split("@")[0] || "Traveller") : null);
      setAuthReady(true);
    };

    const { data: { subscription } } = supabase.auth.onAuthStateChange((_event, session) => {
      updateUser(session?.user ?? null);
    });

    void supabase.auth.getUser().then(({ data: { user }, error }) => {
      if (!mounted) return;
      if (!error) updateUser(user);
      else updateUser(null);
    }).catch(() => updateUser(null));

    return () => {
      mounted = false;
      subscription.unsubscribe();
    };
  }, []);

  const requireLogin = () => {
    if (!authReady) return false;
    if (!isAuthenticated) { router.push("/login?next=%2F"); return false; }
    return true;
  };

  async function logOut() {
    setLoggingOut(true);
    try {
      const supabase = createClient();
      const { error } = await supabase.auth.signOut();
      if (error) throw error;
      setIsAuthenticated(false);
      setAccountId(null);
      setJourneyResult(null);
      setHeroMode("explore");
      setUserName(null);
      setTravelInterests([]);
      weatherRequestId.current += 1;
      setWeatherLocation(null);
      setWeather(null);
      setPlaces([]);
      resetCitySearch();
      clearCitySearchCache();
      setTab("discover");
      router.refresh();
    } catch {
      setError("Unable to log out. Please try again.");
    } finally {
      setLoggingOut(false);
    }
  }


  const temperature = useCallback(
    (value: number) =>
      unit === "C" ? Math.round(value) : Math.round(value * 9 / 5 + 32),
    [unit]
  );

  const loadWeather = useCallback(async (selectedCity: City) => {
    const requestId = ++weatherRequestId.current;
    const locationKey = `${selectedCity.latitude}:${selectedCity.longitude}`;
    setLoadingWeather(true);
    setError("");

    try {
      const response = await fetch(
        `/api/weather?lat=${selectedCity.latitude}&lon=${selectedCity.longitude}`
      );

      if (!response.ok) throw new Error("Weather unavailable");

      const data: WeatherData = await response.json();
      if (requestId !== weatherRequestId.current) return;
      setWeather(data);
      setWeatherLocation(locationKey);
    } catch {
      if (requestId === weatherRequestId.current) {
        setWeatherLocation(null);
        setError("Could not load weather. Please try again.");
      }
    } finally {
      if (requestId === weatherRequestId.current) setLoadingWeather(false);
    }
  }, []);

  // Read cached attractions immediately, then check the background queue
  // a bounded number of times. Cancel on a new location, refresh or logout.
  useEffect(() => {
    if (!authReady || !isAuthenticated) return;
    void loadWeather(city);
    return () => { weatherRequestId.current += 1; };
  }, [city, loadWeather, authReady, isAuthenticated]);

  useEffect(() => {
    if (!authReady || !isAuthenticated) return;
    const controller = new AbortController();
    let poll: ReturnType<typeof setTimeout> | undefined;
    let hideComplete: ReturnType<typeof setTimeout> | undefined;
    let attempts = 0;
    const searchKey = `${city.latitude}:${city.longitude}:${radius}`;
    if (placeDiscoveryKey.current !== searchKey) {
      placeDiscoveryKey.current = searchKey;
      placeDiscoveryAwaiting.current = null;
      setPlaceDiscoveryProgress(null);
    } else {
      setPlaceDiscoveryProgress(previous => previous === 100 ? null : previous);
    }
    setShowPlaceDiscoveryComplete(false);
    setPlaces([]);
    setLoadingPlaces(true);
    setPlaceDiscovery("pending");

    const run = async () => {
      try {
        const response = await fetch(
          `/api/places?lat=${city.latitude}&lon=${city.longitude}&radius=${radius}`,
          { signal: controller.signal, cache: "no-store" }
        );
        if (!response.ok) throw new Error("Attractions unavailable");
        const data: Place[] = await response.json();
        if (!Array.isArray(data)) throw new Error("Invalid attractions response");
        if (controller.signal.aborted) return;
        const discovery = response.headers.get("X-Attractions-Discovery") ?? "complete";
        const progressHeader = response.headers.get("X-Attractions-Progress");
        const progress = progressHeader === "0" || progressHeader === "33" ||
          progressHeader === "67" || progressHeader === "100" ? Number(progressHeader) : null;
        if (discovery === "pending" || discovery === "delayed") {
          placeDiscoveryAwaiting.current = searchKey;
          setPlaceDiscoveryProgress(previous => progress !== null && progress < 100 ? progress :
            previous === 100 ? null : previous);
        } else if (discovery === "complete") {
          setPlaceDiscoveryProgress(100);
          if (placeDiscoveryAwaiting.current === searchKey) {
            placeDiscoveryAwaiting.current = null;
            setShowPlaceDiscoveryComplete(true);
            hideComplete = setTimeout(() => setShowPlaceDiscoveryComplete(false), 2200);
          }
        } else {
          placeDiscoveryAwaiting.current = null;
          setPlaceDiscoveryProgress(null);
        }
        setPlaces(data);
        setPlaceDiscovery(discovery);
        setLoadingPlaces(false);
        if (discovery === "pending" && ++attempts < 9) {
          poll = setTimeout(run, 30000);
        } else if (discovery === "pending") {
          setPlaceDiscovery("waiting");
        }
      } catch {
        if (!controller.signal.aborted) {
          setPlaceDiscovery("delayed");
          setLoadingPlaces(false);
        }
      }
    };
    void run();
    return () => {
      controller.abort();
      if (poll) clearTimeout(poll);
      if (hideComplete) clearTimeout(hideComplete);
    };
  }, [city, radius, authReady, isAuthenticated, placesRefresh]);

  useEffect(() => {
    try {
      const stored = localStorage.getItem("mausam-saved");
      if (stored) setSaved(JSON.parse(stored));
    } catch {
      setSaved([]);
    }
  }, []);

  const updateSaved = (id: number) => {
    setSaved((previous) => {
      const next = previous.includes(id)
        ? previous.filter((item) => item !== id)
        : [...previous, id];

      localStorage.setItem("mausam-saved", JSON.stringify(next));
      return next;
    });
  };

  const selectCity = (selected: City) => {
    setCity({ ...selected });
    setTab("discover");
  };

  
const useMyLocation = () => {
  if (!requireLogin()) return;
  resetCitySearch();
  if (!navigator.geolocation) {
    setError("Location is not supported by this browser.");
    return;
  }

  setError("");

  navigator.geolocation.getCurrentPosition(
    async (position) => {
      const latitude = position.coords.latitude;
      const longitude = position.coords.longitude;

      try {
        const response = await fetch(
          `/api/reverse-geocode?lat=${latitude}&lon=${longitude}`
        );

        if (!response.ok) {
          throw new Error("Unable to identify location");
        }

        const location = toDisplayCity(await response.json() as City);

        setCity({
          ...(location.sourceName ? { sourceName: location.sourceName } : {}),
          ...(location.sourceState ? { sourceState: location.sourceState } : {}),
          name: location.state
            ? `${location.name}, ${location.state}`
            : location.name,
          country: location.country || "India",
          latitude,
          longitude,
        });
      } catch {
        setCity({
          name: `${latitude.toFixed(4)}, ${longitude.toFixed(4)}`,
          country: "GPS coordinates",
          latitude,
          longitude,
        });
      }

      resetCitySearch();
      setTab("discover");
    },
    () => {
      setError("Location access was denied or unavailable.");
    },
    {
      enableHighAccuracy: true,
      timeout: 15000,
      maximumAge: 60000,
    }
  );
};


  const recommendations = useMemo(
    () => weather ? getRecommendations(weather) : [],
    [weather]
  );

  const rankingWeather = weatherLocation === `${city.latitude}:${city.longitude}` ? weather : null;
  const rankingContext = useMemo(() => ({ preferences: travelInterests, weather: rankingWeather }), [travelInterests, rankingWeather]);
  const filteredPlaces = useMemo(() => {
    let result = [...places];

    if (category !== "all") {
      result = result.filter((place) => {
        const kind = place.category.toLowerCase();
        if (category === "attraction") return ["attraction", "historic", "temple", "religious", "landmark", "beach", "nature", "zoo", "theme_park", "sports"].some(value => kind.includes(value));
        if (category === "monument") return kind.includes("monument") || kind.includes("historic");
        if (category === "park") return kind.includes("park");
        return kind.includes(category);
      });
    }

    return rankAttractions(result, attractionSort, rankingContext);
  }, [places, category, attractionSort, rankingContext]);

  const savedPlaces = places.filter((place) => saved.includes(place.id));

  const totalBudget = useMemo(() => {
    const travelCost =
      transport === "car" ? 1200 :
      transport === "bike" ? 500 :
      transport === "train" ? 300 :
      200;

    return (
      travelCost +
      foodBudget * travellers * tripDays +
      entryBudget * travellers
    );
  }, [transport, foodBudget, travellers, tripDays, entryBudget]);

  const openDirections = (place: Place) => {
    const url = `https://www.google.com/maps/dir/?api=1&destination=${place.latitude},${place.longitude}`;
    window.open(url, "_blank", "noopener,noreferrer");
  };

  const changeRadius = (value: number) => {
    setRadius(value);
  };

  const weatherCard = weather && (
    <section className="weather-card">
      <div className="weather-main">
        <div>
          <div className="eyebrow">CURRENT WEATHER</div>
          <h2>{city.name}</h2>
          <p className="muted">{city.country}</p>
          <div className="temperature">
            {getWeatherIcon(weather.current.code)}
            {temperature(weather.current.temperature)}°
            <button
              className="unit-button"
              onClick={() => setUnit(unit === "C" ? "F" : "C")}
              aria-label="Change temperature unit"
            >
              °{unit === "C" ? "F" : "C"}
            </button>
          </div>
          <p>{getWeatherDescription(weather.current.code)}</p>
          <p className="muted">
            Feels like {temperature(weather.current.feelsLike)}°{unit}
          </p>
        </div>

        <div className="weather-stats">
          <div>
            <Thermometer size={18} />
            <span>Feels like</span>
            <strong>{temperature(weather.current.feelsLike)}°</strong>
          </div>
          <div>
            <Droplets size={18} />
            <span>Humidity</span>
            <strong>{weather.current.humidity}%</strong>
          </div>
          <div>
            <Wind size={18} />
            <span>Wind</span>
            <strong>{weather.current.windSpeed} km/h</strong>
          </div>
        </div>
      </div>
    </section>
  );

  return (
    <main className={`app-shell${!isAuthenticated ? " guest-shell" : ""}`}>
      <header className="topbar">
        <Link className="brand" href="/">
          <span className="brand-icon"><CloudSun size={25} /></span>
          <span>
            <strong>Mausam & Miles</strong>
            <small>Weather meets discovery</small>
          </span>
        </Link>

        <nav className="desktop-nav">
          <button
            className={tab === "discover" ? "nav-active" : ""}
            onClick={() => { if (requireLogin()) {setHeroMode("explore");setJourneyResult(null);setTab("discover");} }}
          >
            Discover
          </button>
          <button
            className={tab === "planner" ? "nav-active" : ""}
            onClick={() => { if (requireLogin()) {setHeroMode("explore");setJourneyResult(null);setTab("planner");} }}
          >
            Trip planner
          </button>
          <button
            className={tab === "saved" ? "nav-active" : ""}
            onClick={() => { if (requireLogin()) {setHeroMode("explore");setJourneyResult(null);setTab("saved");} }}
          >
            Saved places
          </button>
        </nav>
        <div className="auth-nav">
          {authReady && (isAuthenticated ? (
            <>
              <span className="auth-user-name">Hi, {userName}</span>
              <button
                type="button"
                className="auth-login-btn"
                onClick={() => void logOut()}
                disabled={loggingOut}
              >
                {loggingOut ? "Logging out…" : "Log Out"}
              </button>
            </>
          ) : (
            <>
              <Link href="/login" className="auth-login-btn">Log In</Link>
              <Link href="/signup" className="auth-signup-btn">Sign Up</Link>
            </>
          ))}
        </div>
      </header>

      <section className="hero">
        <div className="hero-content">
          <div className="eyebrow">YOUR NEXT EXPERIENCE STARTS HERE</div>
          <h1>Find the right place. At the right time.</h1>
          <p>
            Discover nearby attractions, understand the weather and plan
            your next getaway.
          </p>

          <div className="journey-mode" aria-label="Search mode">
            <button type="button" aria-pressed={heroMode === "explore"} onClick={() => {setHeroMode("explore");setJourneyResult(null);}}>Explore Places</button>
            <button type="button" aria-pressed={heroMode === "journey" && isAuthenticated} onClick={() => { if (requireLogin()) {resetCitySearch();setHeroMode("journey");setTab("discover");} }}>Plan a Journey</button>
          </div>
          {heroMode === "journey" && isAuthenticated ? <JourneyPlanner initialOrigin={city} onResult={result=>{setJourneyResult(result);setJourneyDirection("outbound");setDismissed([]);setSelectedEvent(null);setPreferences(DEFAULT_STOP_PREFERENCES);}} /> : <div className="search-area">
            <div className="search-autocomplete">
              <div className="search-box">
                <Search size={20} />
                <input
                  ref={citySearchInput}
                  value={isAuthenticated ? citySearch.query : ""}
                  readOnly={!authReady || !isAuthenticated}
                  onFocus={() => { if (authReady && !isAuthenticated) router.push("/login?next=%2F"); }}
                  onClick={() => { if (authReady && !isAuthenticated) router.push("/login?next=%2F"); }}
                  onChange={(event) => {
                    citySearch.edit(event.target.value);
                  }}
                  onKeyDown={(event) => {
                    if (event.key === "Enter" && !event.nativeEvent.isComposing) {
                      event.preventDefault();
                      if (requireLogin()) void citySearch.submit(selectCity);
                    }
                    if (event.key === "Escape") {
                      citySearch.dismiss();
                    }
                  }}
                  placeholder="Search a City, Town or Place..."
                  aria-label="Search for a city"
                  aria-autocomplete="list"
                  aria-controls="city-search-suggestions"
                  aria-expanded={searchResults.length > 0}
                  role="combobox"
                  autoComplete="off"
                />
                <button type="button" onClick={() => { if (requireLogin()) void citySearch.submit(selectCity); }}>
                  Search
                </button>
              </div>

              {isAuthenticated && searchResults.length > 0 && (
                <div className="search-results" id="city-search-suggestions" role="listbox">
                  {searchResults.map((result, index) => (
                    <button
                      type="button"
                      role="option"
                      aria-selected={false}
                      key={`${result.name}-${result.latitude}-${index}`}
                      onClick={() => { citySearch.choose(result); citySearchInput.current?.focus(); }}
                    >
                      <MapPin size={16} />
                      {result.name}, {result.state ? `${result.state}, ` : ""}
                      {result.country}
                    </button>
                  ))}
                </div>
              )}
              {isAuthenticated && citySearch.feedback && (
                <div className="city-search-feedback" role="status">{citySearch.feedback}</div>
              )}
              {searchingCities && searchResults.length === 0 && (
                <span className="sr-only" role="status">Searching cities…</span>
              )}
            </div>

            <button className="location-button" onClick={useMyLocation}>
              <Navigation size={16} /> Use my current location
            </button>
          </div>

          }
          {error && <p className="error-message">{error}</p>}
          {!isAuthenticated && (
            <section className="guest-features" aria-label="What you can do with Mausam & Miles">
              <article className="guest-feature">
                <CloudSun size={28} aria-hidden="true" />
                <h2>Travel smarter</h2>
                <p>Know the weather before you go.</p>
              </article>
              <article className="guest-feature">
                <MapPin size={28} aria-hidden="true" />
                <h2>Discover more</h2>
                <p>Explore nearby attractions and hidden gems.</p>
              </article>
              <article className="guest-feature">
                <CalendarDays size={28} aria-hidden="true" />
                <h2>Plan with ease</h2>
                <p>Plan your next getaway and estimate costs.</p>
              </article>
            </section>
          )}
          {authReady && !isAuthenticated && (
            <p className="guest-registration">
              <Link href="/login">Log in</Link> or{" "}
              <Link href="/signup">create a free account</Link> to start exploring.
            </p>
          )}
        </div>
        {!isAuthenticated && (
          <footer className="guest-footer">
            <div className="guest-footer-brand"><CloudSun size={18} aria-hidden="true" /> Mausam &amp; Miles</div>
            <p>Weather data: Open-Meteo. Map data: OpenStreetMap contributors. Attraction data: Wikipedia and OpenStreetMap contributors.</p>
            <p>Explore responsibly. Check local conditions before travelling.</p>
          </footer>
        )}
      </section>

      <div className="content">
        {authReady && isAuthenticated && heroMode === "journey" && <section id="journey-result" className="journey-output">
          {activeJourney && journeyResult ? <><h2>Your journey</h2>{journeyResult.inbound&&<div className="journey-metrics"><strong>{(journeyResult.outbound.distanceKm+journeyResult.inbound.distanceKm).toFixed(1)} km round trip</strong><strong>{journeyDuration((journeyResult.outbound.drivingSeconds+journeyResult.inbound.drivingSeconds)/60)} total driving</strong><strong>{journeyDate(journeyResult.outbound.departure)} – {journeyDate(journeyResult.inbound.arrival)}</strong></div>}{journeyResult.inbound && <div className="journey-direction"><button onClick={()=>setJourneyDirection("outbound")} aria-pressed={journeyDirection==="outbound"}>Outbound</button><button onClick={()=>setJourneyDirection("inbound")} aria-pressed={journeyDirection==="inbound"}>Return</button><button onClick={()=>setJourneyDirection("full")} aria-pressed={journeyDirection==="full"}>Full Journey</button></div>}
          {fullJourney && journeyResult.inbound ? <div className="journey-metrics"><strong>{journeyDuration((Date.parse(journeyResult.inbound.arrival)-Date.parse(journeyResult.outbound.departure))/60000)} total trip including destination stay</strong></div> : <div className="journey-metrics"><strong>{activeJourney.distanceKm.toFixed(1)} km</strong><strong>{journeyDuration(activeJourney.drivingSeconds/60)} driving</strong><strong>{journeyDuration((Date.parse(activeJourney.arrival)-Date.parse(activeJourney.departure))/60000)} total journey</strong></div>}
          <StopRecommendations journey={journeyResult} accountId={accountId??""} groups={groups} events={events} preferences={preferences} setPreferences={setPreferences} dismissed={dismissed} setDismissed={setDismissed}/>
          <div className="journey-weather-controls"><label><input type="checkbox" checked={showJourneyWeather} onChange={e=>setShowJourneyWeather(e.target.checked)}/> Show weather on route</label><button className="journey-secondary" type="button" disabled={weatherLoading} onClick={()=>setWeatherRetry(n=>n+1)}>{weatherLoading?"Refreshing weather…":"Refresh weather"}</button><span role="status">{weatherData?`${selectedSamples.filter(s=>s.forecast).length}/${selectedSamples.length} selected journey · ${weatherData.samples.filter(s=>s.forecast).length}/${weatherData.samples.length} trip forecasts available${weatherLoading?" · Checking remaining forecasts…":""}`:weatherError?"Weather unavailable":"Loading journey weather…"}</span></div>
          {weatherData&&selectedRoutes.some(r=>r.adaptiveCandidates!==undefined)&&<p className="journey-notice">Smart Forecast · {baselineCount} baseline + {adaptiveCount} adaptive checkpoints (selected journey)</p>}
          {weatherData&&<p className="journey-notice">Forecast last checked: {new Date(journeyWeather!.updated).toLocaleString("en-IN",{timeZone:"Asia/Kolkata"})} IST · Provider cache may be up to 15 minutes old.</p>}
          {outside>0&&<p className="journey-advisory" role="status">⚠ {outside} selected journey checkpoints are outside the forecast window. Refresh closer to travel.</p>}
          {(weatherError||weatherData?.partial)&&<p className="journey-advisory" role="status">{weatherLoading?"Some forecasts are unavailable. Checking remaining forecast data…":weatherData?.issue==="rate_limited"?"Weather service request limit reached. Try refreshing later.":weatherData?.issue==="unavailable"?"Weather service temporarily unavailable. Try refreshing later.":"Some weather forecasts are unavailable. Try refreshing weather."} Previously available forecasts for the same checkpoint time are retained where possible and may be older than the provider cache.</p>}
          <div className="place-layout"><div className="place-list" key={journeyDirection}>{groups.map((g,i)=>{const extra=g.suggestions.reduce((n,x)=>n+(x.beforeDeparture?0:x.durationMinutes),0);return <section key={g.label} className="journey-events"><h3>{g.label} journey</h3>{i>0&&<p>Destination stay · {journeyDuration((Date.parse(g.route.departure)-Date.parse(groups[i-1].route.arrival))/60000)} (original plan)</p>}{groupEvents[i].map(e=>{const Icon=e.kind==='start'?Flag:e.kind==='destination'?JourneyPin:e.kind==='overnight'?BedDouble:e.kind==='attraction'?Camera:e.kind==='fuel'?Fuel:e.kind==='break'?(e.title==='Rest break'?Armchair:e.title==='Breakfast'||e.title==='Tea / coffee'?JourneyCoffee:JourneyMeal):CircleArrowRight;return <button type="button" key={e.id} id={`journey-event-${e.id}`} className={`journey-event ${e.kind}`} aria-pressed={selectedEvent===e.id} onClick={()=>setSelectedEvent(e.id)}><span className="journey-timeline-icon"><Icon size={19}/></span><span className="journey-timeline-copy"><strong>{e.title}</strong><small>{journeyDate(e.arrival)} · {journeyTime(e.arrival)}{e.end?` – ${journeyDate(e.end)!==journeyDate(e.arrival)?journeyDate(e.end)+' ':''}${journeyTime(e.end)}`:''}</small><small>{e.kind==='destination'?'Estimated arrival':e.detail}</small></span></button>;})}<div className="journey-schedule-summary"><small>Driving time: {journeyDuration(g.route.drivingSeconds/60)} · En-route breaks: {journeyDuration(extra)}</small><small>Original arrival: {journeyDate(g.route.arrival)} {journeyTime(g.route.arrival)}</small><p>Estimated arrival with suggested breaks: <strong>{journeyDate(new Date(Date.parse(g.route.arrival)+extra*60000).toISOString())} {journeyTime(new Date(Date.parse(g.route.arrival)+extra*60000).toISOString())}</strong></p></div><small>Estimated times include suggested breaks; weather uses the original schedule. Overnight resume times are shifted by accumulated delays; return departure remains unchanged. Estimates exclude detours.</small></section>;})}</div><div className="map-panel"><MapView latitude={activeJourney.geometry[0][0]} longitude={activeJourney.geometry[0][1]} places={[]} journey={activeJourney} returnJourney={fullJourney ? journeyResult.inbound ?? undefined : undefined} dashedJourney={journeyDirection==="inbound"} weatherSamples={showJourneyWeather?(weatherData?.samples??EMPTY_JOURNEY_WEATHER):undefined} events={events} selectedEvent={selectedEvent} onSelectEvent={id=>{setSelectedEvent(id);requestAnimationFrame(()=>document.getElementById(`journey-event-${id}`)?.scrollIntoView({block:"nearest",inline:"nearest"}));}}/></div></div>
          <div className="journey-marker-legend"><span>🟢 Start</span><span>🔵 Destination</span><span>◯ Suggested break</span><span>🟣 Overnight</span></div>
          {fullJourney&&<p><span style={{color:"#176b64"}}>━ Outbound</span> · <span style={{color:"#5579ba"}}>┄ Return</span></p>}
          {showJourneyWeather&&<div className="journey-weather-legend">{[0,3,61,65,95,45,null].map(code=>{const c=condition(code===null?null:{code,temperature:null,rain:null,precipitation:null,wind:null,visibility:null,isDay:true});return <span key={String(code)}><i style={{background:c.color}}/>{c.label}</span>;})}<p>Hourly forecasts at estimated arrival times; route colours approximate conditions between samples. Forecasts beyond 16 days are unavailable. Not a road safety or traffic assessment. Weather: <a href="https://open-meteo.com/">Open-Meteo</a>.</p></div>}{journeyResult.notices.map(n=><p key={n} className="journey-notice">{n}</p>)}<p>Routing: <a href="https://openrouteservice.org/">openrouteservice by HeiGIT</a> · © <a href="https://www.openstreetmap.org/copyright">OpenStreetMap contributors</a> · <a href="https://creativecommons.org/licenses/by-sa/4.0/">CC BY-SA 4.0 route data</a> · Adapted for journey scheduling.</p></>:<p>Enter your journey details above to calculate your route.</p>}
        </section>}
        {authReady && isAuthenticated && heroMode === "explore" && tab === "discover" && (
          <>
            <div className="section-heading">
              <div>
                <div className="eyebrow">TODAY IN YOUR DESTINATION</div>
                <h2>Weather overview</h2>
              </div>
              <button
                className="refresh-button"
                onClick={() => {
                  void loadWeather(city);
                  setPlacesRefresh(n => n + 1);
                }}
              >
                <RefreshCw size={16} /> Refresh
              </button>
            </div>

            {loadingWeather && !weather ? (
              <div className="loading-card">Loading weather...</div>
            ) : weatherCard}

            {weather && (
              <>
                <section className="section-block">
                  <div className="section-heading">
                    <div>
                      <div className="eyebrow">PLAN AHEAD</div>
                      <h2>7-day forecast</h2>
                    </div>
                  </div>

                  <div className="forecast-grid">
                    {weather.daily.map((day) => (
                      <div className="forecast-card" key={day.date}>
                        <strong>
                          {new Date(day.date + "T12:00:00").toLocaleDateString(
                            "en-IN",
                            { weekday: "short" }
                          )}
                        </strong>
                        <span className="forecast-icon">
                          {getWeatherIcon(day.code)}
                        </span>
                        <strong>{temperature(day.max)}°</strong>
                        <span className="muted">{temperature(day.min)}°</span>
                        <small>Rain {day.rain}%</small>
                      </div>
                    ))}
                  </div>
                </section>

                <section className="section-block">
                  <div className="section-heading">
                    <div>
                      <div className="eyebrow">NEXT 12 HOURS</div>
                      <h2>Hourly conditions</h2>
                    </div>
                  </div>

                  <div className="hourly-list">
                    {weather.hourly.map((hour) => (
                      <div className="hour-card" key={hour.time}>
                        <span>
                          {new Date(hour.time).toLocaleTimeString("en-IN", {
                            hour: "numeric"
                          })}
                        </span>
                        <Sun size={19} />
                        <strong>{temperature(hour.temperature)}°</strong>
                        <small>{hour.rainProbability}% rain</small>
                      </div>
                    ))}
                  </div>
                </section>
              </>
            )}

            <section className="section-block">
              <div className="section-heading">
                <div>
                  <div className="eyebrow">MAKE THE MOST OF TODAY</div>
                  <h2>What should you do today?</h2>
                </div>
              </div>

              <div className="recommendation-grid">
                {recommendations.map((item) => (
                  <article className="recommendation-card" key={item.title}>
                    <span className="recommendation-icon">
                      {item.type === "outdoor" ? "🌳" :
                       item.type === "indoor" ? "🏛️" : "👨‍👩‍👧"}
                    </span>
                    <span className="recommendation-type">
                      {item.type.toUpperCase()}
                    </span>
                    <h3>{item.title}</h3>
                    <p>{item.description}</p>
                    <strong>{item.suitability}</strong>
                  </article>
                ))}
              </div>
            </section>

            <section className="section-block">
              <div className="section-heading">
                <div>
                  <div className="eyebrow">EXPLORE AROUND YOU</div>
                  <h2>Nearby attractions</h2>
                  <p className="muted">
                    Showing nearby places around {city.name}.
                  </p>
                </div>
                <div className="radius-control">
                  {[5, 10, 20, 30].map((value) => (
                    <button
                      key={value}
                      className={radius === value ? "selected" : ""}
                      onClick={() => changeRadius(value)}
                    >
                      {value} km
                    </button>
                  ))}
                </div>
              </div>

              <AttractionDiscoveryStatus
                loading={loadingPlaces}
                discovery={placeDiscovery}
                count={places.length}
                progress={placeDiscoveryProgress}
                showComplete={showPlaceDiscoveryComplete}
                onRefresh={() => setPlacesRefresh(n => n + 1)}
              />

              <div className="attraction-toolbar">
              <div className="filter-row">
                {[
                  ["all", "All places"],
                  ["museum", "Museums"],
                  ["park", "Parks"],
                  ["attraction", "Attractions"],
                  ["viewpoint", "Viewpoints"],
                  ["monument", "Monuments"]
                ].map(([value, label]) => (
                  <button
                    key={value}
                    className={category === value ? "filter-active" : ""}
                    onClick={() => setCategory(value)}
                  >
                    {label}
                  </button>
                ))}
              </div>
              <label className="attraction-sort">
                <span>Sort by</span>
                <select value={attractionSort} onChange={e => setAttractionSort(e.target.value === "nearest" ? "nearest" : "recommended")}>
                  <option value="recommended">Recommended</option>
                  <option value="nearest">Nearest first</option>
                </select>
              </label>
              </div>

              <div className="place-layout">
                  <div className="place-list" key={`${city.latitude}:${city.longitude}:${radius}:${category}:${attractionSort}`} tabIndex={0} role="region" aria-label="Nearby attractions, scroll for more results">
                    {!loadingPlaces && filteredPlaces.length === 0 && (places.length > 0 || placeDiscovery !== "pending") && (
                      <p className="muted">
                        {places.length ? "No places match this category. Try another filter." :
                          placeDiscovery === "delayed" || placeDiscovery === "waiting" ? "No cached attractions available yet." :
                          "No named attractions found in this radius. Try a larger radius."}
                      </p>
                    )}

                    {!loadingPlaces && filteredPlaces.map((place) => {
                      const reason = attractionSort === "recommended" ? attractionScore(place, rankingContext).reason :
                        qualityReview(place) ? "Check place details" : null;
                      return (
                      <article className="place-card" key={place.id}>
                        <div className="place-icon">📍</div>
                        <div className="place-info">
                          <h3>{place.name}</h3>
                          <p>{place.category.replaceAll("_", " ")}</p>
                          <small>{place.distance} km away</small>
                          {reason && <small className="attraction-reason">{reason}</small>}
                          <div className="place-actions">
                            <button onClick={() => openDirections(place)}>
                              <Navigation size={14} /> Directions
                            </button>
                            <button
                              onClick={() => updateSaved(place.id)}
                              className={saved.includes(place.id) ? "saved" : ""}
                            >
                              <Heart size={14} />
                              {saved.includes(place.id) ? "Saved" : "Save"}
                            </button>
                            {place.website && (
                              <a
                                href={place.website}
                                target="_blank"
                                rel="noreferrer"
                              >
                                <ExternalLink size={14} /> Website
                              </a>
                            )}
                          </div>
                        </div>
                      </article>
                      );
                    })}
                  </div>

                  <div className="map-panel">
                    <MapView
                      latitude={city.latitude}
                      longitude={city.longitude}
                      places={loadingPlaces ? [] : filteredPlaces}
                    />
                  </div>
                </div>
            </section>
          </>
        )}

        {authReady && isAuthenticated && tab === "planner" && (
          <section className="section-block planner-section">
            <div className="eyebrow">YOUR NEXT GETAWAY</div>
            <h2>Plan your trip</h2>
            <p className="muted">
              Create a simple trip budget for a day out or a weekend.
            </p>

            <div className="planner-grid">
              <div className="planner-card">
                <CalendarDays size={23} />
                <label htmlFor="days">Trip duration</label>
                <select
                  id="days"
                  value={tripDays}
                  onChange={(event) => setTripDays(Number(event.target.value))}
                >
                  <option value={1}>One day</option>
                  <option value={2}>Two days</option>
                  <option value={3}>Three days</option>
                  <option value={4}>Four days</option>
                  <option value={5}>Five days</option>
                  <option value={7}>One week</option>
                </select>
              </div>

              <div className="planner-card">
                <span className="planner-emoji">👥</span>
                <label htmlFor="travellers">Travellers</label>
                <input
                  id="travellers"
                  type="number"
                  min="1"
                  max="20"
                  value={travellers}
                  onChange={(event) =>
                    setTravellers(Math.max(1, Math.min(20, Number(event.target.value))))
                  }
                />
              </div>

              <div className="planner-card">
                <Navigation size={23} />
                <label htmlFor="transport">Transport</label>
                <select
                  id="transport"
                  value={transport}
                  onChange={(event) => setTransport(event.target.value)}
                >
                  <option value="car">Car — estimate ₹1,200</option>
                  <option value="bike">Bike — estimate ₹500</option>
                  <option value="train">Train — estimate ₹300</option>
                  <option value="bus">Bus — estimate ₹200</option>
                </select>
              </div>

              <div className="planner-card">
                <Wallet size={23} />
                <label htmlFor="food">Food budget per person / day</label>
                <input
                  id="food"
                  type="number"
                  min="0"
                  step="100"
                  value={foodBudget}
                  onChange={(event) =>
                    setFoodBudget(Math.max(0, Number(event.target.value)))
                  }
                />
              </div>

              <div className="planner-card">
                <MapPin size={23} />
                <label htmlFor="entry">Entry fees per person</label>
                <input
                  id="entry"
                  type="number"
                  min="0"
                  step="50"
                  value={entryBudget}
                  onChange={(event) =>
                    setEntryBudget(Math.max(0, Number(event.target.value)))
                  }
                />
              </div>
            </div>

            <div className="budget-result">
              <div>
                <div className="eyebrow">ESTIMATED TRIP BUDGET</div>
                <h2>₹{totalBudget.toLocaleString("en-IN")}</h2>
                <p>
                  Approximate total for {travellers} traveller(s) over {tripDays} day(s).
                </p>
              </div>
              <div className="budget-breakdown">
                <div>
                  <span>Transport estimate</span>
                  <strong>
                    ₹{(transport === "car" ? 1200 :
                      transport === "bike" ? 500 :
                      transport === "train" ? 300 : 200).toLocaleString("en-IN")}
                  </strong>
                </div>
                <div>
                  <span>Food estimate</span>
                  <strong>
                    ₹{(foodBudget * travellers * tripDays).toLocaleString("en-IN")}
                  </strong>
                </div>
                <div>
                  <span>Entry fees estimate</span>
                  <strong>
                    ₹{(entryBudget * travellers).toLocaleString("en-IN")}
                  </strong>
                </div>
              </div>
            </div>

            <p className="disclaimer">
              These are illustrative planning estimates, not live quotes.
              Actual fares, fuel costs, tolls, food prices and entry fees may vary.
              The transport estimate is a simple allowance, not a route-based calculation.
            </p>
          </section>
        )}

        {authReady && isAuthenticated && tab === "saved" && (
          <section className="section-block">
            <div className="eyebrow">YOUR PERSONAL COLLECTION</div>
            <h2>Saved places</h2>
            <p className="muted">
              Your saved attractions are stored in this browser.
            </p>

            {savedPlaces.length === 0 ? (
              <div className="loading-card">
                No saved places are currently available. Save attractions
                from the Discover page.
              </div>
            ) : (
              <div className="place-list saved-list">
                {savedPlaces.map((place) => (
                  <article className="place-card" key={place.id}>
                    <div className="place-icon">❤️</div>
                    <div className="place-info">
                      <h3>{place.name}</h3>
                      <p>{place.distance} km away</p>
                      <div className="place-actions">
                        <button onClick={() => openDirections(place)}>
                          <Navigation size={14} /> Directions
                        </button>
                        <button onClick={() => updateSaved(place.id)}>
                          Remove
                        </button>
                      </div>
                    </div>
                  </article>
                ))}
              </div>
            )}
          </section>
        )}

        <footer className="footer">
          <div className="brand">
            <CloudSun size={22} />
            <strong>Mausam & Miles</strong>
          </div>
          <p>
            Weather data: Open-Meteo. Attraction discovery: <a href="https://www.geoapify.com/" target="_blank" rel="noopener noreferrer">Geoapify</a> and <a href="https://en.wikipedia.org/" target="_blank" rel="noopener noreferrer">Wikipedia</a>. Map data © <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener noreferrer">OpenStreetMap contributors</a>.
          </p>
          <p>Explore responsibly. Check local conditions before travelling.</p>
        </footer>
      </div>

      <nav className="mobile-nav">
        <button
          className={tab === "discover" ? "nav-active" : ""}
          onClick={() => { if (requireLogin()) {setHeroMode("explore");setJourneyResult(null);setTab("discover");} }}
        >
          <Compass size={19} /> Discover
        </button>
        <button
          className={tab === "planner" ? "nav-active" : ""}
          onClick={() => { if (requireLogin()) {setHeroMode("explore");setJourneyResult(null);setTab("planner");} }}
        >
          <CalendarDays size={19} /> Plan
        </button>
        <button
          className={tab === "saved" ? "nav-active" : ""}
          onClick={() => { if (requireLogin()) {setHeroMode("explore");setJourneyResult(null);setTab("saved");} }}
        >
          <Heart size={19} /> Saved
        </button>
      </nav>
    </main>
  );
}
