// Until a location is known, the timezone offset is a fair offline guess at longitude.
// Clamped, not wrapped: UTC+13 would otherwise become 195, or -165 on yesterday's date.
export function defaultObserver(tzOffsetMin = new Date().getTimezoneOffset()) {
  return { lat: 40, lon: Math.max(-180, Math.min(180, -tzOffsetMin / 4)) };
}
