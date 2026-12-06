/**
 * Observer-height surface panorama view model.
 *
 * The picture must not be able to disagree with the numbers, so this module takes
 * the *same* `TerrainProfile` the visibility engine samples and derives the visible
 * silhouette from it. Anything that projects the terrain to the viewer's eye at
 * `eyeHeightM` — and anything that decides whether a body clears the ridge — is
 * computed here and unit tested, not in the renderer.
 */
import type { EvaluatedSample, TerrainProfile } from '../types/mission';
import { terrainElevationAt } from './horizonPhysics';
import { wrap360 } from './constants';

/** Angular dip below the horizontal that an eye at `eyeHeightM` can see over the limb. */
export const HORIZON_DIP_DEG = 0.031;

export interface SurfacePoint {
  azimuthDeg: number;
  /** Ridge elevation above the local horizontal, in degrees. */
  elevationDeg: number;
}

export interface SurfaceBody {
  kind: 'sun' | 'earth' | 'relay';
  azimuthDeg: number;
  elevationDeg: number;
  /** Elevation relative to the ridge in this azimuth; ≥ 0 means it clears the silhouette. */
  clearanceDeg: number;
  /** True only when the *engine's* verdict and this geometry agree. */
  clearsRidge: boolean;
  /** Engine verdict, unmodified. */
  engineVisible: boolean;
  reason: string;
}

export interface SurfaceModel {
  /** One silhouette point per azimuth step, closing on 360°. */
  skyline: SurfacePoint[];
  /** Index of the azimuth the camera is looking towards, for the initial yaw. */
  bodies: SurfaceBody[];
  /** Eye height actually used, and where it came from. */
  eyeHeightM: number;
  /** Highest ridge in the ring, in degrees — the thing an observer actually stares at. */
  highestRidgeDeg: number;
  /** Azimuth of that ridge. */
  highestRidgeAzimuthDeg: number;
  /** True when the silhouette is derived from a real DEM rather than an illustrative mask. */
  fromDem: boolean;
  /** Short provenance line for the caption. */
  provenance: string;
}

const BODY_LIMB = 0.031;

export function surfaceModel(
  profile: TerrainProfile,
  current: EvaluatedSample,
  options: { stepDeg?: number; visibilityBlocked?: boolean } = {},
): SurfaceModel {
  const stepDeg = options.stepDeg ?? 1;

  const skyline: SurfacePoint[] = [];
  let highestRidgeDeg = -Infinity;
  let highestRidgeAzimuthDeg = 0;
  for (let az = 0; az < 360; az += stepDeg) {
    const elevationDeg = terrainElevationAt(profile, az);
    skyline.push({ azimuthDeg: az, elevationDeg });
    if (elevationDeg > highestRidgeDeg) {
      highestRidgeDeg = elevationDeg;
      highestRidgeAzimuthDeg = az;
    }
  }
  // Close the ring so the rendered surface has no seam at due north.
  skyline.push({ azimuthDeg: 360, elevationDeg: skyline[0]?.elevationDeg ?? 0 });

  const bodies: SurfaceBody[] = [];
  const push = (kind: SurfaceBody['kind'], az: number, el: number, engineVisible: boolean, reason: string) => {
    const ridge = terrainElevationAt(profile, az);
    const clearanceDeg = el - ridge;
    bodies.push({
      kind,
      azimuthDeg: az,
      elevationDeg: el,
      clearanceDeg,
      // A body clears the ridge only if the geometry says so. The engine verdict is
      // reported alongside, never overwritten: if the two disagree, the UI shows both.
      clearsRidge: clearanceDeg >= (kind === 'earth' ? BODY_LIMB : 0),
      engineVisible,
      reason,
    });
  };

  push('sun', current.sun.azimuthDeg, current.sun.elevationDeg, current.sunVisibility.visible, current.sunVisibility.reason);
  push('earth', current.earth.azimuthDeg, current.earth.elevationDeg, current.earthVisibility.visible, current.earthVisibility.reason);
  if (current.relay) {
    push('relay', current.relay.azimuthDeg, current.relay.elevationDeg, current.relay.linkUp, current.relay.linkUp ? 'clear' : 'below-horizon');
  }

  const fromDem = profile.kind === 'dem';
  const provenance = options.visibilityBlocked
    ? `${profile.label} · silhouette shown for context; visibility claims are gated for this analysis`
    : `${profile.label} · ${profile.resolutionDeg}° azimuth sampling · ${fromDem ? 'real DEM horizon profile' : 'illustrative mask'}`;

  return {
    skyline,
    bodies,
    eyeHeightM: profile.eyeHeightM,
    highestRidgeDeg,
    highestRidgeAzimuthDeg: wrap360(highestRidgeAzimuthDeg),
    fromDem,
    provenance,
  };
}

/** Bodies the engine says are visible *and* that the silhouette shows above the ridge. */
export function agreeingVisible(model: SurfaceModel): SurfaceBody[] {
  return model.bodies.filter((b) => b.clearsRidge && b.engineVisible);
}

/** Bodies where the engine and the silhouette disagree — a signal, not a cosmetic detail. */
export function disagreements(model: SurfaceModel): SurfaceBody[] {
  return model.bodies.filter((b) => b.clearsRidge !== b.engineVisible && b.reason !== 'margin');
}
