const STAFF_PASS_KEY = "vkare_staff_pass";

export function getStaffPass(): string {
  try {
    return (sessionStorage.getItem(STAFF_PASS_KEY) || "").trim();
  } catch {
    return "";
  }
}

export function setStaffPass(pass: string): void {
  try {
    sessionStorage.setItem(STAFF_PASS_KEY, pass.trim().toUpperCase());
  } catch {
    // ignore sessionStorage restrictions
  }
}

export function clearStaffPass(): void {
  try {
    sessionStorage.removeItem(STAFF_PASS_KEY);
  } catch {
    // ignore
  }
}

export class ApiError extends Error {
  status: number;
  constructor(message: string, status: number) {
    super(message);
    this.name = "ApiError";
    this.status = status;
  }
}

export async function apiJson<T>(
  url: string,
  options: RequestInit = {}
): Promise<T> {
  const headers = new Headers(options.headers || {});
  if (!headers.has("Content-Type") && options.body) {
    headers.set("Content-Type", "application/json");
  }
  const staffPass = getStaffPass();
  if (staffPass && !headers.has("x-vkare-staff-pass")) {
    headers.set("x-vkare-staff-pass", staffPass);
  }

  const res = await fetch(url, {
    ...options,
    headers,
    cache: "no-store",
  });

  const text = await res.text();
  let data: any = null;
  if (text) {
    try {
      data = JSON.parse(text);
    } catch {
      throw new ApiError(`Unexpected non-JSON response (${res.status})`, res.status);
    }
  }

  if (!res.ok) {
    throw new ApiError(data?.error || `Request failed (${res.status})`, res.status);
  }

  if (data === null) {
    throw new ApiError(`Empty response (${res.status})`, res.status);
  }

  return data as T;
}
