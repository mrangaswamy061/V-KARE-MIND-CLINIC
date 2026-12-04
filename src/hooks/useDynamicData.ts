import { useState, useEffect, useCallback } from "react";
import {
  DOCTORS,
  SERVICES,
  DEFAULT_COMMUNITY_PROGRAMS,
  DEFAULT_AWARENESS_VIDEOS,
  DEFAULT_AWARENESS_BLOGS,
} from "../data/clinicData";
import { Doctor, Service, CommunityProgram, AwarenessVideo, AwarenessBlog } from "../types";
import { apiJson } from "../services/clinicApi";

const DOCTORS_KEY = "vkare_doctors";
const SERVICES_KEY = "vkare_services";
const PROGRAMS_KEY = "vkare_programs";
const VIDEOS_KEY = "vkare_videos";
const BLOGS_KEY = "vkare_blogs";
const VERSION_KEY = "vkare_data_version";
const CURRENT_VERSION = "v4_live_db_sync_1";
const DYNAMIC_DATA_EVENT = "vkare_dynamic_data_updated";

export interface SaveResult {
  ok: boolean;
  error?: string;
}

interface ClinicDataResponse {
  ok: boolean;
  doctors?: Doctor[];
  services?: Service[];
  programs?: CommunityProgram[];
  videos?: AwarenessVideo[];
  blogs?: AwarenessBlog[];
}

function checkAndMigrateDefaults() {
  try {
    const version = localStorage.getItem(VERSION_KEY);
    if (version !== CURRENT_VERSION) {
      localStorage.setItem(VERSION_KEY, CURRENT_VERSION);
      const rawVideos = localStorage.getItem(VIDEOS_KEY);
      if (rawVideos) {
        const parsedVideos = JSON.parse(rawVideos);
        if (Array.isArray(parsedVideos)) {
          const cleaned = parsedVideos.map((v: AwarenessVideo) =>
            typeof v.videoUrl === "string" && v.videoUrl.includes("?__pwa=1")
              ? { ...v, videoUrl: "https://www.instagram.com/mind_and_brain_clinic/" }
              : v
          );
          localStorage.setItem(VIDEOS_KEY, JSON.stringify(cleaned));
        }
      }
      const rawBlogs = localStorage.getItem(BLOGS_KEY);
      if (rawBlogs) {
        const parsedBlogs = JSON.parse(rawBlogs);
        if (Array.isArray(parsedBlogs)) {
          const updatedBlogs = parsedBlogs.map((b: AwarenessBlog) => {
            const match = DEFAULT_AWARENESS_BLOGS.find((db) => db.id === b.id);
            if (
              match &&
              (!b.content || b.articleUrl === "https://www.instagram.com/mind_and_brain_clinic/")
            ) {
              return {
                ...match,
                ...b,
                articleUrl:
                  b.articleUrl === "https://www.instagram.com/mind_and_brain_clinic/"
                    ? undefined
                    : b.articleUrl,
                content: b.content || match.content,
              };
            }
            return b;
          });
          localStorage.setItem(BLOGS_KEY, JSON.stringify(updatedBlogs));
        }
      }
    }
  } catch {
    // ignore storage errors
  }
}
checkAndMigrateDefaults();

function loadFromStorage<T>(key: string, fallback: T[], allowEmpty: boolean = false): T[] {
  try {
    const raw = localStorage.getItem(key);
    if (raw !== null) {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed) && (allowEmpty || parsed.length > 0)) {
        return parsed as T[];
      }
    }
  } catch {
    // ignore parse errors
  }
  return fallback;
}

let sharedFetchPromise: Promise<ClinicDataResponse | null> | null = null;
let hasLoadedFromServer = false;
let lastServerFetchAt = 0;
let focusListenersAttached = false;
const FOCUS_REFRESH_COOLDOWN_MS = 30_000;

interface DynamicStoreSnapshot {
  doctors: Doctor[];
  services: Service[];
  programs: CommunityProgram[];
  videos: AwarenessVideo[];
  blogs: AwarenessBlog[];
}

const initialSnapshot: DynamicStoreSnapshot = {
  doctors: loadFromStorage<Doctor>(DOCTORS_KEY, DOCTORS),
  services: loadFromStorage<Service>(SERVICES_KEY, SERVICES),
  programs: loadFromStorage<CommunityProgram>(PROGRAMS_KEY, DEFAULT_COMMUNITY_PROGRAMS, true),
  videos: loadFromStorage<AwarenessVideo>(VIDEOS_KEY, DEFAULT_AWARENESS_VIDEOS, true),
  blogs: loadFromStorage<AwarenessBlog>(BLOGS_KEY, DEFAULT_AWARENESS_BLOGS, true),
};

const serializedCache: Record<string, string> = {};
const storeSubscribers = new Set<() => void>();

function notifyStoreSubscribers() {
  storeSubscribers.forEach((cb) => cb());
}

function updateSectionCache<T>(key: string, items: T[], field: keyof DynamicStoreSnapshot, emit: boolean) {
  let serialized = "";
  try {
    serialized = JSON.stringify(items);
  } catch {
    serialized = "";
  }

  if (serialized && serializedCache[key] === serialized) {
    return false;
  }

  if (serialized) {
    serializedCache[key] = serialized;
    try {
      localStorage.setItem(key, serialized);
    } catch {
      // Live Postgres holds full payload even if browser cache quota is tight
    }
  }

  (initialSnapshot as any)[field] = items;

  if (emit) {
    notifyStoreSubscribers();
  }
  return true;
}

function ensureGlobalListeners() {
  if (focusListenersAttached || typeof window === "undefined") return;
  focusListenersAttached = true;

  const handleFocusRefresh = () => {
    if (document.visibilityState === "hidden") return;
    if (Date.now() - lastServerFetchAt < FOCUS_REFRESH_COOLDOWN_MS) return;
    void fetchClinicContentFromServer(false);
  };

  const handleStorage = (e: StorageEvent) => {
    let changed = false;
    if (!e.key || e.key === DOCTORS_KEY) {
      initialSnapshot.doctors = loadFromStorage<Doctor>(DOCTORS_KEY, DOCTORS);
      changed = true;
    }
    if (!e.key || e.key === SERVICES_KEY) {
      initialSnapshot.services = loadFromStorage<Service>(SERVICES_KEY, SERVICES);
      changed = true;
    }
    if (!e.key || e.key === PROGRAMS_KEY) {
      initialSnapshot.programs = loadFromStorage<CommunityProgram>(PROGRAMS_KEY, DEFAULT_COMMUNITY_PROGRAMS, true);
      changed = true;
    }
    if (!e.key || e.key === VIDEOS_KEY) {
      initialSnapshot.videos = loadFromStorage<AwarenessVideo>(VIDEOS_KEY, DEFAULT_AWARENESS_VIDEOS, true);
      changed = true;
    }
    if (!e.key || e.key === BLOGS_KEY) {
      initialSnapshot.blogs = loadFromStorage<AwarenessBlog>(BLOGS_KEY, DEFAULT_AWARENESS_BLOGS, true);
      changed = true;
    }
    if (changed) notifyStoreSubscribers();
  };

  window.addEventListener("storage", handleStorage);
  window.addEventListener("focus", handleFocusRefresh);
  document.addEventListener("visibilitychange", handleFocusRefresh);
}

export async function fetchClinicContentFromServer(force: boolean = false): Promise<ClinicDataResponse | null> {
  if (sharedFetchPromise) return sharedFetchPromise;
  if (!force && hasLoadedFromServer && Date.now() - lastServerFetchAt < FOCUS_REFRESH_COOLDOWN_MS) {
    return null;
  }

  const task = (async () => {
    try {
      const payload = await apiJson<ClinicDataResponse>("/api/clinic-data");
      if (!payload || !payload.ok) return null;

      hasLoadedFromServer = true;
      lastServerFetchAt = Date.now();
      let anyChanged = false;
      if (Array.isArray(payload.doctors)) {
        anyChanged = updateSectionCache(DOCTORS_KEY, payload.doctors, "doctors", false) || anyChanged;
      }
      if (Array.isArray(payload.services)) {
        anyChanged = updateSectionCache(SERVICES_KEY, payload.services, "services", false) || anyChanged;
      }
      if (Array.isArray(payload.programs)) {
        anyChanged = updateSectionCache(PROGRAMS_KEY, payload.programs, "programs", false) || anyChanged;
      }
      if (Array.isArray(payload.videos)) {
        anyChanged = updateSectionCache(VIDEOS_KEY, payload.videos, "videos", false) || anyChanged;
      }
      if (Array.isArray(payload.blogs)) {
        anyChanged = updateSectionCache(BLOGS_KEY, payload.blogs, "blogs", false) || anyChanged;
      }

      if (anyChanged) {
        notifyStoreSubscribers();
        window.dispatchEvent(new CustomEvent(DYNAMIC_DATA_EVENT, { detail: { key: null } }));
      }
      return payload;
    } catch {
      return null;
    } finally {
      sharedFetchPromise = null;
    }
  })();

  sharedFetchPromise = task;
  return task;
}

export function useDynamicData() {
  const [snapshot, setSnapshot] = useState<DynamicStoreSnapshot>(() => ({ ...initialSnapshot }));

  useEffect(() => {
    ensureGlobalListeners();
    const syncFromStore = () => setSnapshot({ ...initialSnapshot });
    storeSubscribers.add(syncFromStore);

    if (!hasLoadedFromServer) {
      void fetchClinicContentFromServer();
    }

    return () => {
      storeSubscribers.delete(syncFromStore);
    };
  }, []);

  const persistSection = useCallback(
    async <T>(
      kind: "doctors" | "services" | "programs" | "videos" | "blogs",
      storageKey: string,
      field: keyof DynamicStoreSnapshot,
      updated: T[]
    ): Promise<SaveResult> => {
      try {
        await apiJson<{ ok: boolean }>("/api/clinic-data", {
          method: "PUT",
          body: JSON.stringify({ kind, items: updated }),
        });
        updateSectionCache(storageKey, updated, field, true);
        return { ok: true };
      } catch (err: any) {
        return {
          ok: false,
          error: err?.message || "Failed to publish changes to live server.",
        };
      }
    },
    []
  );

  const saveDoctors = useCallback(
    (updated: Doctor[]) => persistSection("doctors", DOCTORS_KEY, "doctors", updated),
    [persistSection]
  );

  const saveServices = useCallback(
    (updated: Service[]) => persistSection("services", SERVICES_KEY, "services", updated),
    [persistSection]
  );

  const savePrograms = useCallback(
    (updated: CommunityProgram[]) => persistSection("programs", PROGRAMS_KEY, "programs", updated),
    [persistSection]
  );

  const saveVideos = useCallback(
    (updated: AwarenessVideo[]) => persistSection("videos", VIDEOS_KEY, "videos", updated),
    [persistSection]
  );

  const saveBlogs = useCallback(
    (updated: AwarenessBlog[]) => persistSection("blogs", BLOGS_KEY, "blogs", updated),
    [persistSection]
  );

  const refreshContent = useCallback(async () => {
    await fetchClinicContentFromServer(true);
  }, []);

  return {
    doctors: snapshot.doctors,
    services: snapshot.services,
    programs: snapshot.programs,
    videos: snapshot.videos,
    blogs: snapshot.blogs,
    saveDoctors,
    saveServices,
    savePrograms,
    saveVideos,
    saveBlogs,
    refreshContent,
  };
}
