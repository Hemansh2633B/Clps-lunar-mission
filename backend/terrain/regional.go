package terrain

import (
	"context"
	"math"

	"chandra/backend/frames"
)

// RegionalRequest samples one opened DEM along geodesic rays from a site.
// The observer height comes from the local DEM, whose frame and datum must match.
type RegionalRequest struct {
	Latitude, Longitude                float64
	ObserverElevationM, EyeHeightM     float64
	ObserverFrame                      string
	DatumRadiusM, ObserverLunarRadiusM float64
	StartM, EndM, StepM                float64
	AzimuthStepDeg                     int
}

type RegionalRay struct {
	AzimuthDeg          float64  `json:"azimuth_deg"`
	NominalElevationDeg *float64 `json:"nominal_elevation_deg"`
	MaxObstacleRangeM   *float64 `json:"max_obstacle_range_m"`
	ValidSamples        int      `json:"valid_samples"`
	TotalSamples        int      `json:"total_samples"`
}

type RegionalHorizon struct {
	Latitude           float64       `json:"latitude"`
	Longitude          float64       `json:"longitude"`
	ObserverElevationM float64       `json:"observer_elevation_m"`
	EyeHeightM         float64       `json:"eye_height_m"`
	StartM             float64       `json:"start_m"`
	EndM               float64       `json:"end_m"`
	StepM              float64       `json:"step_m"`
	AzimuthStepDeg     int           `json:"azimuth_step_deg"`
	Source             SourceInfo    `json:"source"`
	GroundResolutionM  [2]float64    `json:"ground_resolution_m_at_observer"`
	Rays               []RegionalRay `json:"rays"`
	Model              string        `json:"model"`
	CoverageNote       string        `json:"coverage_note"`
}

// regionalDestination follows a great circle using the local north/east basis.
func RegionalDestination(lat, lon, az, distance, radius float64) (float64, float64) {
	p, l, a, angle := lat*math.Pi/180, lon*math.Pi/180, az*math.Pi/180, distance/radius
	e, n := math.Sin(a), math.Cos(a)
	x := math.Cos(p)*math.Cos(l)*math.Cos(angle) + (-e*math.Sin(l)-n*math.Sin(p)*math.Cos(l))*math.Sin(angle)
	y := math.Cos(p)*math.Sin(l)*math.Cos(angle) + (e*math.Cos(l)-n*math.Sin(p)*math.Sin(l))*math.Sin(angle)
	z := math.Sin(p)*math.Cos(angle) + n*math.Cos(p)*math.Sin(angle)
	return math.Atan2(z, math.Hypot(x, y)) * 180 / math.Pi, math.Atan2(y, x) * 180 / math.Pi
}

// RegionalElevation is observer-tangent elevation for a spherical reference.
// Caller supplies validated positive radii and 0 < distance < pi*radius/2.
func RegionalElevation(lunarRadius, datumRadius, observerHeight, distance, height float64) float64 {
	theta := distance / lunarRadius
	radial := datumRadius + height
	return math.Atan2(radial*math.Cos(theta)-datumRadius-observerHeight, radial*math.Sin(theta)) * 180 / math.Pi
}

// regionalSample uses an entire bilinear stencil. NoData or out-of-footprint
// yields unavailable; raster I/O failures remain errors rather than gaps.
func (d *DEM) regionalSample(lat, lon float64) (float64, bool, error) {
	col, row, ok := d.PixelCoords(lon, lat)
	if !ok {
		return 0, false, nil
	}
	col -= .5
	row -= .5
	left, top := int(math.Floor(col)), int(math.Floor(row))
	u, v := col-float64(left), row-float64(top)
	weights := [4]float64{(1 - u) * (1 - v), u * (1 - v), (1 - u) * v, u * v}
	value := 0.0
	for i, w := range weights {
		if w <= 1e-10 {
			continue
		}
		raw, valid, err := d.sample(nil, left+i%2, top+i/2)
		if err != nil {
			return 0, false, readErr(err)
		}
		if !valid {
			return 0, false, nil
		}
		value += w * d.ToElevationM(raw)
	}
	if math.IsNaN(value) || math.IsInf(value, 0) {
		return 0, false, nil
	}
	return value, true, nil
}

// RegionalHorizonFromDEM is bounded by distance, angular and sample limits.
// It produces sampled nominal heights, never certified coverage or error bounds.
func RegionalHorizonFromDEM(ctx context.Context, d *DEM, q RegionalRequest) (*RegionalHorizon, error) {
	for _, x := range []float64{q.Latitude, q.Longitude, q.ObserverElevationM, q.EyeHeightM, q.DatumRadiusM, q.ObserverLunarRadiusM, q.StartM, q.EndM, q.StepM} {
		if math.IsNaN(x) || math.IsInf(x, 0) {
			return nil, Errorf("Regional inputs must be finite.")
		}
	}
	if q.Latitude < -90 || q.Latitude > 90 || q.Longitude < -180 || q.Longitude > 360 || q.EyeHeightM < 0 || q.EyeHeightM > 50 || q.ObserverElevationM < -20000 || q.ObserverElevationM > 20000 || q.StartM < 1 || q.EndM <= q.StartM || q.EndM > 200000 || q.StepM < 50 || q.StepM > 10000 || q.AzimuthStepDeg < 1 || q.AzimuthStepDeg > 30 || 360%q.AzimuthStepDeg != 0 {
		return nil, Errorf("Invalid regional sampling parameters.")
	}
	steps := int(math.Ceil((q.EndM - q.StartM) / q.StepM))
	if (steps+1)*(360/q.AzimuthStepDeg) > 100000 {
		return nil, Errorf("Regional sampling exceeds 100000 points; increase step or azimuth spacing.")
	}
	localFrame, sourceFrame := frames.Classify(q.ObserverFrame), frames.Classify(d.Info.LunarReferenceFrame)
	if d.Info.Synthetic || !localFrame.Recognized || !sourceFrame.Recognized || *localFrame.Transform != *sourceFrame.Transform || math.Abs(q.DatumRadiusM-d.Info.ElevationReferenceRadiusM) > 1e-6 || math.Abs(q.ObserverLunarRadiusM-d.Info.LunarRadiusM) > 1e-6 {
		return nil, Errorf("Regional and observer sources require compatible recognized frames and identical elevation datum; synthetic and unknown sources are blocked.")
	}
	if d.Info.LunarRadiusM <= 0 || q.EndM >= math.Pi*d.Info.LunarRadiusM/2 || q.DatumRadiusM+q.ObserverElevationM+q.EyeHeightM <= 0 {
		return nil, Errorf("Invalid lunar geometry.")
	}
	rx, ry := d.groundResolution(q.Longitude, q.Latitude)
	if math.IsNaN(rx) || math.IsInf(rx, 0) || math.IsNaN(ry) || math.IsInf(ry, 0) {
		return nil, Errorf("Regional source resolution is unavailable.")
	}
	out := &RegionalHorizon{Latitude: q.Latitude, Longitude: q.Longitude, ObserverElevationM: q.ObserverElevationM, EyeHeightM: q.EyeHeightM, StartM: q.StartM, EndM: q.EndM, StepM: q.StepM, AzimuthStepDeg: q.AzimuthStepDeg, Source: d.Info, GroundResolutionM: [2]float64{rx, ry}, Rays: make([]RegionalRay, 0, 360/q.AzimuthStepDeg), Model: "Native DEM bilinear samples along spherical great-circle rays; observer-tangent spherical geometry. Nominal only.", CoverageNote: "Counts describe sampled stencils only, not full coverage between rays or samples. No uncertainty bounds are established. Not a complete visibility assessment."}
	for az := 0; az < 360; az += q.AzimuthStepDeg {
		ray := RegionalRay{AzimuthDeg: float64(az), TotalSamples: steps + 1}
		best, bestRange := math.Inf(-1), 0.0
		for i := 0; i <= steps; i++ {
			if err := ctx.Err(); err != nil {
				return nil, err
			}
			distance := q.StartM + float64(i)*q.StepM
			if i == steps {
				distance = q.EndM
			}
			lat, lon := RegionalDestination(q.Latitude, q.Longitude, float64(az), distance, d.Info.LunarRadiusM)
			h, ok, err := d.regionalSample(lat, lon)
			if err != nil {
				return nil, err
			}
			if !ok {
				continue
			}
			radial := q.DatumRadiusM + h
			if radial <= 0 {
				return nil, Errorf("Invalid DEM elevation.")
			}
			elev := RegionalElevation(d.Info.LunarRadiusM, q.DatumRadiusM, q.ObserverElevationM+q.EyeHeightM, distance, h)
			ray.ValidSamples++
			if elev > best {
				best, bestRange = elev, distance
			}
		}
		if ray.ValidSamples > 0 {
			ray.NominalElevationDeg = &best
			ray.MaxObstacleRangeM = &bestRange
		}
		out.Rays = append(out.Rays, ray)
	}
	return out, nil
}
