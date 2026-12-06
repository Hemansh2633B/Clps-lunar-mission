package terrain

import (
	"bytes"
	"context"
	"math"
	"testing"

	"chandra/backend/geotiff"
	"chandra/backend/lunarcrs"
)

// Mathematical fixtures only: the test frame is supplied for exercising the
// validation boundary; this is not measured lunar terrain.
func regionalFixture(t *testing.T, missing bool) *DEM {
	t.Helper()
	data := make([]float64, 128*128)
	if missing {
		for row := 0; row < 128; row++ {
			for col := 64; col < 128; col++ {
				data[row*128+col] = -9999
			}
		}
	}
	crs := lunarcrs.Sphere(lunarcrs.PolarStereographic, 1737400, -90, 0, -90)
	var buf bytes.Buffer
	if err := geotiff.Write(&buf, geotiff.WriteOptions{Width: 128, Height: 128, BitsPerSample: 32, SampleFormat: geotiff.SampleFloat, Data: data, HasNoData: true, NoData: -9999, Geotransform: [6]float64{-64000, 1000, 0, 64000, 0, -1000}, GeoKeys: crs.GeoKeys()}); err != nil {
		t.Fatal(err)
	}
	f, err := geotiff.Open(bytes.NewReader(buf.Bytes()), int64(buf.Len()))
	if err != nil {
		t.Fatal(err)
	}
	d, err := Inspect(f, map[string]any{"vertical_unit": "m", "value_kind": "elevation", "elevation_reference": "mathematical test fixture", "elevation_reference_radius_m": 1737400.0, "lunar_reference_frame": "MOON_ME DE421"}, "synthetic-math-fixture.tif")
	if err != nil {
		t.Fatal(err)
	}
	return d
}
func regionalReq() RegionalRequest {
	return RegionalRequest{Latitude: -90, Longitude: 45, ObserverElevationM: 0, EyeHeightM: 0, ObserverFrame: "MOON_ME DE421", DatumRadiusM: 1737400, ObserverLunarRadiusM: 1737400, StartM: 1000, EndM: 10000, StepM: 1000, AzimuthStepDeg: 30}
}
func TestRegionalFlatSphereAndFootprint(t *testing.T) {
	d := regionalFixture(t, false)
	defer d.Close()
	q := regionalReq()
	got, err := RegionalHorizonFromDEM(context.Background(), d, q)
	if err != nil {
		t.Fatal(err)
	}
	for _, r := range got.Rays {
		if r.ValidSamples != 10 || r.NominalElevationDeg == nil {
			t.Fatalf("missing sampled coverage: %+v", r)
		}
		want := -q.StartM / (2 * d.Info.LunarRadiusM) * 180 / math.Pi
		if math.Abs(*r.NominalElevationDeg-want) > 1e-10 {
			t.Fatalf("flat sphere: got %.12f want %.12f", *r.NominalElevationDeg, want)
		}
	}
	q.StartM = 100000
	q.EndM = 101000
	outside, err := RegionalHorizonFromDEM(context.Background(), d, q)
	if err != nil {
		t.Fatal(err)
	}
	for _, r := range outside.Rays {
		if r.ValidSamples != 0 || r.NominalElevationDeg != nil {
			t.Fatalf("outside was filled: %+v", r)
		}
	}
}
func TestRegionalMissingAndInvalid(t *testing.T) {
	d := regionalFixture(t, true)
	defer d.Close()
	q := regionalReq()
	got, err := RegionalHorizonFromDEM(context.Background(), d, q)
	if err != nil {
		t.Fatal(err)
	}
	absent := 0
	for _, r := range got.Rays {
		if r.ValidSamples < r.TotalSamples {
			absent++
		}
	}
	if absent == 0 {
		t.Fatal("missing stencil not reported")
	}
	q.ObserverFrame = "unknown"
	if _, err := RegionalHorizonFromDEM(context.Background(), d, q); err == nil {
		t.Fatal("unknown frame accepted")
	}
	q = regionalReq()
	q.DatumRadiusM++
	if _, err := RegionalHorizonFromDEM(context.Background(), d, q); err == nil {
		t.Fatal("mismatched datum accepted")
	}
	q = regionalReq()
	q.StepM = 50
	q.EndM = 200000
	q.AzimuthStepDeg = 1
	if _, err := RegionalHorizonFromDEM(context.Background(), d, q); err == nil {
		t.Fatal("unbounded workload accepted")
	}
	q = regionalReq()
	ctx, cancel := context.WithCancel(context.Background())
	cancel()
	if _, err := RegionalHorizonFromDEM(ctx, d, q); err != context.Canceled {
		t.Fatalf("cancel: %v", err)
	}
}
func TestRegionalDestinationPoleMeridians(t *testing.T) {
	lat, lon := RegionalDestination(-90, 45, 90, 1000, 1737400)
	if math.Abs(lat-(-90+1000/1737400.0*180/math.Pi)) > 1e-9 || math.Abs(lon-135) > 1e-8 {
		t.Fatalf("destination %v %v", lat, lon)
	}
}

func TestRegionalRidgesBeyondLocalCrop(t *testing.T) {
	const R = 1737400.0
	crs := lunarcrs.Sphere(lunarcrs.PolarStereographic, R, -90, 0, -90)
	data := make([]float64, 128*128)
	// Two 3x3 synthetic ridges along azimuth 0; second is lower in angular elevation.
	for _, ridge := range []struct{ distance, height float64 }{{30000, 1500}, {45000, 500}} {
		lat, lon := RegionalDestination(-90, 45, 0, ridge.distance, R)
		x, y, ok := crs.Forward(lon, lat)
		if !ok {
			t.Fatal("projection failed")
		}
		col, row := int(math.Floor((x+64000)/1000)), int(math.Floor((64000-y)/1000))
		for dy := -1; dy <= 1; dy++ {
			for dx := -1; dx <= 1; dx++ {
				data[(row+dy)*128+col+dx] = ridge.height
			}
		}
	}
	var buf bytes.Buffer
	if err := geotiff.Write(&buf, geotiff.WriteOptions{Width: 128, Height: 128, BitsPerSample: 32, SampleFormat: geotiff.SampleFloat, Data: data, Geotransform: [6]float64{-64000, 1000, 0, 64000, 0, -1000}, GeoKeys: crs.GeoKeys()}); err != nil {
		t.Fatal(err)
	}
	f, err := geotiff.Open(bytes.NewReader(buf.Bytes()), int64(buf.Len()))
	if err != nil {
		t.Fatal(err)
	}
	d, err := Inspect(f, map[string]any{"vertical_unit": "m", "value_kind": "elevation", "elevation_reference": "synthetic mathematical fixture", "elevation_reference_radius_m": R, "lunar_reference_frame": "MOON_ME DE421"}, "synthetic-ridges.tif")
	if err != nil {
		t.Fatal(err)
	}
	defer d.Close()
	q := regionalReq()
	q.StartM = 20000
	q.EndM = 50000
	q.StepM = 500
	got, err := RegionalHorizonFromDEM(context.Background(), d, q)
	if err != nil {
		t.Fatal(err)
	}
	ray := got.Rays[0]
	if ray.NominalElevationDeg == nil || *ray.NominalElevationDeg < 2 || ray.MaxObstacleRangeM == nil || *ray.MaxObstacleRangeM < 28000 || *ray.MaxObstacleRangeM > 32000 {
		t.Fatalf("distant ridge not found: %+v", ray)
	}
}
