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

function safeCacheList<T>(key: string, updated: T[], emit: boolean = true): void {
  try {
    localStorage.setItem(key, JSON.stringify(updated));
  } catch {
    // Live Postgres holds full payload even if browser cache quota is tight
  }
  if (emit) {
    window.dispatchEvent(new CustomEvent(DYNAMIC_DATA_EVENT, { detail: { key } }));
  }
}

let sharedFetchPromise: Promise<ClinicDataResponse | null> | null = null;
let hasLoadedFromServer = false;

export async function fetchClinicContentFromServer(force: boolean = false): Promise<ClinicDataResponse | null> {
  if (sharedFetchPromise && !force) return sharedFetchPromise;

  const task = (async () => {
    try {
      const payload = await apiJson<ClinicDataResponse>("/api/clinic-data");
      if (!payload || !payload.ok) return null;

      hasLoadedFromServer = true;
      if (Array.isArray(payload.doctors)) safeCacheList(DOCTORS_KEY, payload.doctors, false);
      if (Array.isArray(payload.services)) safeCacheList(SERVICES_KEY, payload.services, false);
      if (Array.isArray(payload.programs)) safeCacheList(PROGRAMS_KEY, payload.programs, false);
      if (Array.isArray(payload.videos)) safeCacheList(VIDEOS_KEY, payload.videos, false);
      if (Array.isArray(payload.blogs)) safeCacheList(BLOGS_KEY, payload.blogs, false);

      window.dispatchEvent(new CustomEvent(DYNAMIC_DATA_EVENT, { detail: { key: null } }));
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
  const [doctors, setDoctors] = useState<Doctor[]>(() =>
    loadFromStorage<Doctor>(DOCTORS_KEY, DOCTORS)
  );
  const [services, setServices] = useState<Service[]>(() =>
    loadFromStorage<Service>(SERVICES_KEY, SERVICES)
  );
  const [programs, setPrograms] = useState<CommunityProgram[]>(() =>
    loadFromStorage<CommunityProgram>(PROGRAMS_KEY, DEFAULT_COMMUNITY_PROGRAMS, true)
  );
  const [videos, setVideos] = useState<AwarenessVideo[]>(() =>
    loadFromStorage<AwarenessVideo>(VIDEOS_KEY, DEFAULT_AWARENESS_VIDEOS, true)
  );
  const [blogs, setBlogs] = useState<AwarenessBlog[]>(() =>
    loadFromStorage<AwarenessBlog>(BLOGS_KEY, DEFAULT_AWARENESS_BLOGS, true)
  );

  const syncByKey = useCallback((key: string | null) => {
    if (!key || key === DOCTORS_KEY) {
      setDoctors(loadFromStorage<Doctor>(DOCTORS_KEY, DOCTORS));
    }
    if (!key || key === SERVICES_KEY) {
      setServices(loadFromStorage<Service>(SERVICES_KEY, SERVICES));
    }
    if (!key || key === PROGRAMS_KEY) {
      setPrograms(
        loadFromStorage<CommunityProgram>(PROGRAMS_KEY, DEFAULT_COMMUNITY_PROGRAMS, true)
      );
    }
    if (!key || key === VIDEOS_KEY) {
      setVideos(loadFromStorage<AwarenessVideo>(VIDEOS_KEY, DEFAULT_AWARENESS_VIDEOS, true));
    }
    if (!key || key === BLOGS_KEY) {
      setBlogs(loadFromStorage<AwarenessBlog>(BLOGS_KEY, DEFAULT_AWARENESS_BLOGS, true));
    }
  }, []);

  useEffect(() => {
    if (!hasLoadedFromServer) {
      void fetchClinicContentFromServer();
    }

    const handleStorage = (e: StorageEvent) => syncByKey(e.key);
    const handleCustomSync = (e: Event) => {
      const custom = e as CustomEvent<{ key?: string | null }>;
      syncByKey(custom.detail?.key ?? null);
    };
    const handleFocusRefresh = () => {
      if (document.visibilityState !== "hidden") {
        void fetchClinicContentFromServer(true);
      }
    };

    window.addEventListener("storage", handleStorage);
    window.addEventListener(DYNAMIC_DATA_EVENT, handleCustomSync);
    window.addEventListener("focus", handleFocusRefresh);
    document.addEventListener("visibilitychange", handleFocusRefresh);

    return () => {
      window.removeEventListener("storage", handleStorage);
      window.removeEventListener(DYNAMIC_DATA_EVENT, handleCustomSync);
      window.removeEventListener("focus", handleFocusRefresh);
      document.removeEventListener("visibilitychange", handleFocusRefresh);
    };
  }, [syncByKey]);

  const persistSection = useCallback(
    async <T>(
      kind: "doctors" | "services" | "programs" | "videos" | "blogs",
      storageKey: string,
      updated: T[],
      setter: React.Dispatch<React.SetStateAction<T[]>>
    ): Promise<SaveResult> => {
      try {
        await apiJson<{ ok: boolean }>("/api/clinic-data", {
          method: "PUT",
          body: JSON.stringify({ kind, items: updated }),
        });
        safeCacheList(storageKey, updated, true);
        setter(updated);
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
    (updated: Doctor[]) => persistSection("doctors", DOCTORS_KEY, updated, setDoctors),
    [persistSection]
  );

  const saveServices = useCallback(
    (updated: Service[]) => persistSection("services", SERVICES_KEY, updated, setServices),
    [persistSection]
  );

  const savePrograms = useCallback(
    (updated: CommunityProgram[]) => persistSection("programs", PROGRAMS_KEY, updated, setPrograms),
    [persistSection]
  );

  const saveVideos = useCallback(
    (updated: AwarenessVideo[]) => persistSection("videos", VIDEOS_KEY, updated, setVideos),
    [persistSection]
  );

  const saveBlogs = useCallback(
    (updated: AwarenessBlog[]) => persistSection("blogs", BLOGS_KEY, updated, setBlogs),
    [persistSection]
  );

  const refreshContent = useCallback(async () => {
    await fetchClinicContentFromServer(true);
  }, []);

  return {
    doctors,
    services,
    programs,
    videos,
    blogs,
    saveDoctors,
    saveServices,
    savePrograms,
    saveVideos,
    saveBlogs,
    refreshContent,
  };
}
