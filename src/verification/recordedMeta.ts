/**
 * Small constants describing the recorded JPL Horizons reference, kept separate
 * from the (larger) recorded table so exports can cite it without bundling the
 * rows. tests/horizons-verification.test.ts asserts these match the JSON.
 */
export const RECORDED_HORIZONS = {
  recordedUtc: '2026-11-14',
  siteId: 'shackleton-rim',
  ephemeris: 'DE441',
  frame: 'MEAN_ME',
  firstUtc: '2026-12-01T00:00:00.000Z',
  lastUtc: '2026-12-21T12:00:00.000Z',
  samplesPerTarget: 42,
} as const;

/** Second recorded lunation: Malapert Massif, mid-2027.
 *
 * This lunation is a SITE/STRUCTURE placeholder only: no live NASA/JPL
 * Horizons numbers were captured (the sandbox cannot reach them), so its
 * targets table carries no rows and no fabricated ephemeris values. The site
 * block records the IAU site and its MEAN_ME conversion so tests can exercise
 * the site-conversion round trip without touching the network. Replace with a
 * live Horizons capture before using for verification.
 */
export const RECORDED_HORIZONS_MALAPERT = {
  siteId: 'malapert-massif',
  recordedUtc: null, // set when live data is captured
  ephemeris: 'DE441',
  frame: 'MEAN_ME',
  // IAU 2015 site from src/data/landingSites.ts (genuinely different from Shackleton).
  iauLatitudeDeg: -86.0,
  iauEastLongitudeDeg: 0.0,
  // MEAN_ME site = convertSiteInverse(IAU site, 'me'); the exact inverse of convertSite.
  latitudeDeg: -86.00081122388482,
  eastLongitudeDeg: 359.98748209572693,
  altitudeKm: 4.2,
  // Epoch inside the validated frame range (2020-2035), different from Dec 2026.
  firstUtc: '2027-07-15T00:00:00.000Z',
  lastUtc: '2027-07-17T00:00:00.000Z',
  stepMinutes: 1440,
  samplesPerTarget: 3,
  status: 'pending-live-capture',
} as const;
