"use client";

import dynamic from "next/dynamic";
import { Flag, MapPin as JourneyPin, Coffee as JourneyCoffee, Utensils as JourneyMeal, Armchair, BedDouble, Camera, Fuel, CircleArrowRight } from "lucide-react";
import { journeyEvents } from "@/lib/journey-events";
import { DEFAULT_STOP_PREFERENCES, recommendStops } from "@/lib/stop-recommendations";
import { condition, sampleKey, loadJourneyWeather, sampledRoute, type WeatherResponse, type WeatherSample } from "@/lib/journey-weather";
import type { JourneyResult } from "@/lib/journey-types";
import { attractionScore, qualityReview, rankAttractions, type AttractionSort } from "@/lib/attraction-ranking";
import JourneyPlanner from "@/components/JourneyPlanner";
import JourneyMetrics from "@/components/JourneyMetrics";
import HourlyConditions from "@/components/HourlyConditions";
import { forecastLocalHour, isForecastHourStale } from "@/lib/hourly-weather";
import AppNavigation, { type AppTab } from "@/components/AppNavigation";
import AttractionDiscoveryStatus from "@/components/AttractionDiscoveryStatus";
import StopRecommendations from "@/components/StopRecommendations";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { createClient } from "@/lib/supabase/client";
import { useExploreCitySearch } from "@/lib/use-explore-city-search";
import { clearCitySearchCache } from "@/lib/city-search-cache";
import { useExploreLocation } from "@/lib/use-explore-location";
import { locationMessage } from "@/lib/explore-location";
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
  Heart,
  RefreshCw,
  Thermometer,
  Wind,
  Droplets,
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

function journeyDuration(minutes:number){const m=Math.round(minutes);return `${Math.floor(m/60)}h ${m%60}m`;}
function journeyDate(value:string){return new Date(value).toLocaleDateString("en-GB",{timeZone:"Asia/Kolkata",day:"2-digit",month:"short",year:"numeric"});}
function journeyTime(value:string){return new Date(value).toLocaleTimeString("en-GB",{timeZone:"Asia/Kolkata",hour:"numeric",minute:"2-digit",hour12:true}).toUpperCase()+" IST";}
export default function Home() {
  const router = useRouter();
  const [weather, setWeather] = useState<WeatherData | null>(null);
  const [weatherLocation, setWeatherLocation] = useState<string | null>(null);
  const weatherRequestId = useRef(0);
  const hourlyRefreshAttempt = useRef<string | null>(null);
  const [hourlyClock, setHourlyClock] = useState<number | null>(null);
  const [places, setPlaces] = useState<Place[]>([]);
  const [radius, setRadius] = useState(10);
  const [tab, setTab] = useState<AppTab>("discover");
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

  const [userName, setUserName] = useState<string | null>(null);
  const [isAuthenticated, setIsAuthenticated] = useState(false);
  const [accountId,setAccountId]=useState<string|null>(null);
  const previousAccountId=useRef<string|null>(null);
  const [authReady, setAuthReady] = useState(false);
  const [loggingOut, setLoggingOut] = useState(false);
  const citySearch = useExploreCitySearch(authReady && isAuthenticated && tab === "discover");
  const { results: searchResults, reset: resetCitySearch } = citySearch;
  const citySearchInput = useRef<HTMLInputElement>(null);
  const searchingCities = citySearch.status === "loading";
  const exploreLocation = useExploreLocation(
    authReady && isAuthenticated ? accountId : null,
    tab === "discover"
  );
  const { city, status: locationStatus } = exploreLocation;


  useEffect(() => {
    const supabase = createClient();
    let mounted = true;

    const updateUser = (user: { id: string; email?: string; user_metadata?: { first_name?: string; travel_preferences?: unknown } } | null) => {
      if (!mounted) return;
      setIsAuthenticated(Boolean(user));
      const nextAccountId=user?.id??null;
      if(previousAccountId.current&&previousAccountId.current!==nextAccountId){
        setJourneyResult(null);
        setTab("discover");
        weatherRequestId.current += 1;
        setWeatherLocation(null);
        setWeather(null);
        setPlaces([]);
        setLoadingWeather(false);
        setLoadingPlaces(false);
        setError("");
      }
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

  const openTab = (next: AppTab) => {
    if (!requireLogin() || tab === next) return;
    resetCitySearch();
    // Leave a journey just as before: unmount its form and abort obsolete weather.
    setJourneyResult(null);
    setTab(next);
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
    if (!authReady || !isAuthenticated || !city) return;
    void loadWeather(city);
    return () => { weatherRequestId.current += 1; };
  }, [city, loadWeather, authReady, isAuthenticated]);

  useEffect(() => {
    if (!authReady || !isAuthenticated || !city) return;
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
    exploreLocation.select(selected);
    setTab("discover");
  };

  const useMyLocation = () => {
    if (!requireLogin()) return;
    resetCitySearch();
    setTab("discover");
    setError("");
    exploreLocation.request();
  };

  // Never label a previous location's weather as the newly selected city.
  const rankingWeather = city && weatherLocation === `${city.latitude}:${city.longitude}` ? weather : null;
  // Keep the rolling view current while Discover is open. At most one
  // automatic request per destination/hour; do not poll hidden tabs.
  useEffect(() => {
    if (tab !== "discover" || !city || !rankingWeather || !authReady || !isAuthenticated) return;
    const check = () => {
      if (document.hidden) return;
      const now = Date.now();
      setHourlyClock(previous => previous !== null && Math.floor(previous / 60000) === Math.floor(now / 60000) ? previous : now);
      if (loadingWeather || !isForecastHourStale(rankingWeather.hourlyStart, rankingWeather.utcOffsetSeconds, now)) return;
      const hour = forecastLocalHour(now, rankingWeather.utcOffsetSeconds);
      const key = `${city.latitude}:${city.longitude}:${hour}`;
      if (hourlyRefreshAttempt.current === key) return;
      hourlyRefreshAttempt.current = key;
      void loadWeather(city);
    };
    check();
    let timer: ReturnType<typeof setTimeout>;
    const tick = () => {
      check();
      timer = setTimeout(tick, 60000 - Date.now() % 60000);
    };
    timer = setTimeout(tick, 60000 - Date.now() % 60000);
    document.addEventListener("visibilitychange", check);
    window.addEventListener("focus", check);
    return () => {
      clearTimeout(timer);
      document.removeEventListener("visibilitychange", check);
      window.removeEventListener("focus", check);
    };
  }, [tab,city,rankingWeather,authReady,isAuthenticated,loadingWeather,loadWeather]);
  const forecastNow = hourlyClock ?? Date.now();
  const currentForecastHour = rankingWeather
    ? forecastLocalHour(forecastNow, rankingWeather.utcOffsetSeconds) : null;
  const recommendations = useMemo(
    () => rankingWeather ? getRecommendations({...rankingWeather,hourly:rankingWeather.hourly.filter(hour=>!currentForecastHour||hour.time>currentForecastHour)}) : [],
    [rankingWeather,currentForecastHour]
  );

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

  const openDirections = (place: Place) => {
    const url = `https://www.google.com/maps/dir/?api=1&destination=${place.latitude},${place.longitude}`;
    window.open(url, "_blank", "noopener,noreferrer");
  };

  const changeRadius = (value: number) => {
    setRadius(value);
  };

  const weatherCard = city && rankingWeather && (
    <section className="weather-card">
      <div className="weather-main">
        <div>
          <div className="eyebrow">CURRENT WEATHER</div>
          <h2>{city.name}</h2>
          <p className="muted">{city.country}</p>
          <div className="temperature">
            {getWeatherIcon(rankingWeather.current.code)}
            {temperature(rankingWeather.current.temperature)}°
            <button
              className="unit-button"
              onClick={() => setUnit(unit === "C" ? "F" : "C")}
              aria-label="Change temperature unit"
            >
              °{unit === "C" ? "F" : "C"}
            </button>
          </div>
          <p>{getWeatherDescription(rankingWeather.current.code)}</p>
          <p className="muted">
            Feels like {temperature(rankingWeather.current.feelsLike)}°{unit}
          </p>
        </div>

        <div className="weather-stats">
          <div>
            <Thermometer size={18} />
            <span>Feels like</span>
            <strong>{temperature(rankingWeather.current.feelsLike)}°</strong>
          </div>
          <div>
            <Droplets size={18} />
            <span>Humidity</span>
            <strong>{rankingWeather.current.humidity}%</strong>
          </div>
          <div>
            <Wind size={18} />
            <span>Wind</span>
            <strong>{rankingWeather.current.windSpeed} km/h</strong>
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

        <AppNavigation active={tab} onNavigate={openTab} layout="desktop" />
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

      {(!isAuthenticated || tab !== "saved") && <section className={`hero${isAuthenticated && tab === "journey" ? " journey-hero" : ""}${isAuthenticated && tab === "journey" && journeyResult ? " journey-planned" : ""}`}>
        <div className="hero-content">
          {(!isAuthenticated || tab === "discover") && <>
            <div className="eyebrow">YOUR NEXT EXPERIENCE STARTS HERE</div>
            <h1>Find the right place. At the right time.</h1>
            <p>
              Discover nearby attractions, understand the weather and plan
              your next getaway.
            </p>
          </>}
          {tab === "journey" && isAuthenticated ? <JourneyPlanner key={accountId ?? "journey"} initialOrigin={city} onResult={result=>{setJourneyResult(result);setJourneyDirection("outbound");setDismissed([]);setSelectedEvent(null);setPreferences(DEFAULT_STOP_PREFERENCES);}} /> : <div className="search-area">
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
                    exploreLocation.preferManual();
                    citySearch.edit(event.target.value);
                  }}
                  onKeyDown={(event) => {
                    if (event.key === "Enter" && !event.nativeEvent.isComposing) {
                      event.preventDefault();
                      if (requireLogin()) { exploreLocation.preferManual(); void citySearch.submit(selectCity); }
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
                <button type="button" onClick={() => { if (requireLogin()) { exploreLocation.preferManual(); void citySearch.submit(selectCity); } }}>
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
                      onClick={() => { exploreLocation.preferManual(); citySearch.choose(result); citySearchInput.current?.focus(); }}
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

            <button className="location-button" onClick={useMyLocation} disabled={locationStatus === "locating"}>
              <Navigation size={16} /> {locationStatus === "locating" ? "Finding your location…" : "Use my current location"}
            </button>
          </div>

          }
          {authReady && isAuthenticated && tab === "discover" && city && locationMessage(locationStatus, true) && (
            <p className="city-search-feedback" role="status">{locationMessage(locationStatus, true)}</p>
          )}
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
                <p>Plan your journey with weather insights.</p>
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
      </section>}

      <div className="content">
        {authReady && isAuthenticated && tab === "journey" && <section id="journey-result" className="journey-output">
          {activeJourney && journeyResult ? <>
          <h2>Your journey</h2>
          <JourneyMetrics routes={selectedRoutes} fullJourney={fullJourney}/>
          {journeyResult.inbound && <div className="journey-direction" role="group" aria-label="Journey direction"><button onClick={()=>setJourneyDirection("outbound")} aria-pressed={journeyDirection==="outbound"}>Outbound</button><button onClick={()=>setJourneyDirection("inbound")} aria-pressed={journeyDirection==="inbound"}>Return</button><button onClick={()=>setJourneyDirection("full")} aria-pressed={journeyDirection==="full"}>Full Journey</button></div>}
          <StopRecommendations journey={journeyResult} accountId={accountId??""} groups={groups} events={events} preferences={preferences} setPreferences={setPreferences} dismissed={dismissed} setDismissed={setDismissed}/>
          <div className="journey-weather-controls"><label><input type="checkbox" checked={showJourneyWeather} onChange={e=>setShowJourneyWeather(e.target.checked)}/> Show weather on route</label><button className="journey-secondary" type="button" disabled={weatherLoading} onClick={()=>setWeatherRetry(n=>n+1)}>{weatherLoading?"Refreshing weather…":"Refresh weather"}</button><span role="status">{weatherData?`${selectedSamples.filter(s=>s.forecast).length}/${selectedSamples.length} selected journey · ${weatherData.samples.filter(s=>s.forecast).length}/${weatherData.samples.length} trip forecasts available${weatherLoading?" · Checking remaining forecasts…":""}`:weatherError?"Weather unavailable":"Loading journey weather…"}</span></div>
          {weatherData&&selectedRoutes.some(r=>r.adaptiveCandidates!==undefined)&&<>
            <p className="journey-notice journey-forecast-desktop">Smart Forecast · {baselineCount} baseline + {adaptiveCount} adaptive checkpoints (selected journey)</p>
            <details className="journey-forecast-mobile"><summary>Forecast details</summary><p className="journey-notice">Smart Forecast · {baselineCount} baseline + {adaptiveCount} adaptive checkpoints (selected journey)</p></details>
          </>}
          {weatherData&&<p className="journey-notice">Forecast last checked: {new Date(journeyWeather!.updated).toLocaleString("en-IN",{timeZone:"Asia/Kolkata"})} IST · Provider cache may be up to 15 minutes old.</p>}
          {outside>0&&<p className="journey-advisory" role="status">⚠ {outside} selected journey checkpoints are outside the forecast window. Refresh closer to travel.</p>}
          {(weatherError||weatherData?.partial)&&<p className="journey-advisory" role="status">{weatherLoading?"Some forecasts are unavailable. Checking remaining forecast data…":weatherData?.issue==="rate_limited"?"Weather service request limit reached. Try refreshing later.":weatherData?.issue==="unavailable"?"Weather service temporarily unavailable. Try refreshing later.":"Some weather forecasts are unavailable. Try refreshing weather."} Previously available forecasts for the same checkpoint time are retained where possible and may be older than the provider cache.</p>}
          <div className="place-layout journey-layout">
            <div className="map-panel"><MapView latitude={activeJourney.geometry[0][0]} longitude={activeJourney.geometry[0][1]} places={[]} journey={activeJourney} returnJourney={fullJourney ? journeyResult.inbound ?? undefined : undefined} dashedJourney={journeyDirection==="inbound"} weatherSamples={showJourneyWeather?(weatherData?.samples??EMPTY_JOURNEY_WEATHER):undefined} events={events} selectedEvent={selectedEvent} onSelectEvent={id=>{setSelectedEvent(id);requestAnimationFrame(()=>document.getElementById(`journey-event-${id}`)?.scrollIntoView({block:"nearest",inline:"nearest"}));}}/></div>
            <div className="journey-map-legends">
          <div className="journey-marker-legend"><span>🟢 Start</span><span>🔵 Destination</span><span>◯ Suggested break</span><span>🟣 Overnight</span></div>
          {fullJourney&&<p><span style={{color:"#176b64"}}>━ Outbound</span> · <span style={{color:"#5579ba"}}>┄ Return</span></p>}
          {showJourneyWeather&&<div className="journey-weather-legend">{[0,3,61,65,95,45,null].map(code=>{const c=condition(code===null?null:{code,temperature:null,rain:null,precipitation:null,wind:null,visibility:null,isDay:true});return <span key={String(code)}><i style={{background:c.color}}/>{c.label}</span>;})}<p>Hourly forecasts at estimated arrival times; route colours approximate conditions between samples. Forecasts beyond 16 days are unavailable. Not a road safety or traffic assessment. Weather: <a href="https://open-meteo.com/">Open-Meteo</a>.</p></div>}
            </div>
            <div className="place-list" key={journeyDirection}>{groups.map((g,i)=>{const extra=g.suggestions.reduce((n,x)=>n+(x.beforeDeparture?0:x.durationMinutes),0);return <section key={g.label} className="journey-events"><h3>{g.label} journey</h3>{i>0&&<p>Destination stay · {journeyDuration((Date.parse(g.route.departure)-Date.parse(groups[i-1].route.arrival))/60000)} (original plan)</p>}{groupEvents[i].map(e=>{const Icon=e.kind==='start'?Flag:e.kind==='destination'?JourneyPin:e.kind==='overnight'?BedDouble:e.kind==='attraction'?Camera:e.kind==='fuel'?Fuel:e.kind==='break'?(e.title==='Rest break'?Armchair:e.title==='Breakfast'||e.title==='Tea / coffee'?JourneyCoffee:JourneyMeal):CircleArrowRight;return <button type="button" key={e.id} id={`journey-event-${e.id}`} className={`journey-event ${e.kind}`} aria-pressed={selectedEvent===e.id} onClick={()=>setSelectedEvent(e.id)}><span className="journey-timeline-icon"><Icon size={19}/></span><span className="journey-timeline-copy"><strong>{e.title}</strong><small>{journeyDate(e.arrival)} · {journeyTime(e.arrival)}{e.end?` – ${journeyDate(e.end)!==journeyDate(e.arrival)?journeyDate(e.end)+' ':''}${journeyTime(e.end)}`:''}</small><small>{e.kind==='destination'?'Estimated arrival':e.detail}</small></span></button>;})}<div className="journey-schedule-summary"><small>Driving time: {journeyDuration(g.route.drivingSeconds/60)} · En-route breaks: {journeyDuration(extra)}</small><small>Original arrival: {journeyDate(g.route.arrival)} {journeyTime(g.route.arrival)}</small><p>Estimated arrival with suggested breaks: <strong>{journeyDate(new Date(Date.parse(g.route.arrival)+extra*60000).toISOString())} {journeyTime(new Date(Date.parse(g.route.arrival)+extra*60000).toISOString())}</strong></p></div><small>Estimated times include suggested breaks; weather uses the original schedule. Overnight resume times are shifted by accumulated delays; return departure remains unchanged. Estimates exclude detours.</small></section>;})}</div>
          </div>
          {journeyResult.notices.map(n=><p key={n} className="journey-notice">{n}</p>)}<p>Routing: <a href="https://openrouteservice.org/">openrouteservice by HeiGIT</a> · © <a href="https://www.openstreetmap.org/copyright">OpenStreetMap contributors</a> · <a href="https://creativecommons.org/licenses/by-sa/4.0/">CC BY-SA 4.0 route data</a> · Adapted for journey scheduling.</p></>:<p>Enter your journey details above to calculate your route.</p>}
        </section>}
        {authReady && isAuthenticated && tab === "discover" && !city && (
          <section className="loading-card explore-location-card" role="status">
            <MapPin size={26} aria-hidden="true" />
            <h2>{locationStatus === "locating" ? "Finding your location" : "Choose a place to explore"}</h2>
            <p>{locationMessage(locationStatus, false)}</p>
          </section>
        )}
        {authReady && isAuthenticated && tab === "discover" && city && (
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

            {loadingWeather && !rankingWeather ? (
              <div className="loading-card">Loading weather...</div>
            ) : weatherCard}

            {rankingWeather && (
              <>
                <section className="section-block">
                  <div className="section-heading">
                    <div>
                      <div className="eyebrow">PLAN AHEAD</div>
                      <h2>7-day forecast</h2>
                    </div>
                  </div>

                  <div className="forecast-grid">
                    {rankingWeather.daily.map((day) => (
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

                <HourlyConditions weather={rankingWeather} temperature={temperature} now={forecastNow}/>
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

        {authReady && isAuthenticated && tab === "saved" && (
          <section className="section-block">
            {error && <p className="error-message" role="alert">{error}</p>}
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

      <AppNavigation active={tab} onNavigate={openTab} layout="mobile" />
    </main>
  );
}
