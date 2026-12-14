export const baseUrlAliases: Readonly<Record<string,readonly string[]>> = {
  "google-places":["GOOGLE_PLACES_API_URL"],
  "connectivity-check":["VITE_CONNECTIVITY_CHECK_BASE_URL"],
  google:["VITE_GOOGLE_API_BASE_URL"],
  grocery:["INSTACART_BASE_URL"]
}

export function baseUrlNames({service,baseUrlEnv}: {service:string,baseUrlEnv:string}) {
  if (!/^[A-Z][A-Z0-9_]*_(URL|ORIGIN)$/.test(baseUrlEnv)) throw new Error("Invalid base URL variable")
  return [baseUrlEnv,...(baseUrlAliases[service] ?? [])]
}
