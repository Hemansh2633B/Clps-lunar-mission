package lola

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"math"
	"net/http"
	"net/http/httptest"
	"os"
	"strings"
	"sync"
	"testing"
	"time"

	"chandra/backend/geotiff"
	"chandra/backend/lunarcrs"
	"chandra/backend/terrain"
)

const roughDEM = "../../tests/golden/dem/extract_rough_spstere_20m.tif"

func synthOptions() map[string]any {
	return map[string]any{"vertical_unit": "m", "value_kind": "elevation", "elevation_reference": "Synthetic fixture, no scientific datum",
		"lunar_reference_frame": "Synthetic test frame", "elevation_reference_radius_m": 1737400.0}
}

type goldenWindow struct {
	Latitude  float64     `json:"latitude"`
	Longitude float64     `json:"longitude"`
	RadiusKm  float64     `json:"radius_km"`
	Window    []int       `json:"source_pixel_window"`
	Landing   float64     `json:"native_landing_elevation_m"`
	Shape     []int       `json:"subset_shape"`
	Transform []float64   `json:"subset_transform"`
	First     [][]float64 `json:"first_pixels"`
	Error     string      `json:"error"`
}

func loadWindows(t *testing.T) []goldenWindow {
	raw, err := os.ReadFile("../../tests/golden/python/downloader_windows.json")
	if err != nil {
		t.Fatal(err)
	}
	var out []goldenWindow
	if err := json.Unmarshal(raw, &out); err != nil {
		t.Fatal(err)
	}
	return out
}

// rangeServer serves a local raster like a COG host: Range supported, requests logged.
type rangeServer struct {
	mu       sync.Mutex
	requests []*http.Request
	ignore   bool // ignore Range (always 200 with the full body)
	*httptest.Server
}

func newRangeServer(t *testing.T, path string) *rangeServer {
	data, err := os.ReadFile(path)
	if err != nil {
		t.Fatal(err)
	}
	s := &rangeServer{}
	s.Server = httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		s.mu.Lock()
		s.requests = append(s.requests, r.Clone(context.Background()))
		ignore := s.ignore
		s.mu.Unlock()
		if ignore {
			r.Header.Del("Range")
		}
		w.Header().Set("ETag", `"fixture-v1"`)
		http.ServeContent(w, r, "dem.tif", time.Date(2026, 1, 2, 3, 4, 5, 0, time.UTC), bytes.NewReader(data))
	}))
	t.Cleanup(s.Close)
	return s
}

func (s *rangeServer) product() Product {
	return Product{ID: "test-synthetic", URL: s.URL + "/data/LDEM_TEST.TIF", ProductPage: "https://example.invalid/product", Assumptions: synthOptions()}
}

func TestPlanMatchesPythonDownloader(t *testing.T) {
	d, err := terrain.OpenDEM(&terrain.Settings{DEMPath: roughDEM, Options: synthOptions()})
	if err != nil {
		t.Fatal(err)
	}
	defer d.Close()
	cases := loadWindows(t)
	if len(cases) != 5 {
		t.Fatalf("golden set changed: %d", len(cases))
	}
	for _, c := range cases {
		plan, err := PlanSubset(d, c.Latitude, c.Longitude, c.RadiusKm)
		if c.Error != "" {
			if err == nil || err.Error() != c.Error {
				t.Fatalf("%v: error %v, Python %q", c, err, c.Error)
			}
			continue
		}
		if err != nil {
			t.Fatalf("%+v: %v", c, err)
		}
		for i := range c.Window {
			if plan.Window[i] != c.Window[i] {
				t.Fatalf("window %v, Python %v", plan.Window, c.Window)
			}
		}
	}
}

func TestSubsetPreservesRealPixelsAndRecordsProvenance(t *testing.T) {
	srv := newRangeServer(t, roughDEM)
	fixed := time.Date(2026, 11, 14, 12, 0, 0, 0, time.UTC)
	for _, c := range loadWindows(t) {
		if c.Error != "" {
			_, err := Acquire(context.Background(), Options{Product: srv.product(), AllowLoopback: true}, c.Latitude, c.Longitude, c.RadiusKm, false)
			if err == nil || err.Error() != c.Error {
				t.Fatalf("expected %q, got %v", c.Error, err)
			}
			continue
		}
		srv.mu.Lock()
		srv.requests = nil
		srv.mu.Unlock()
		sub, err := Acquire(context.Background(), Options{Product: srv.product(), AllowLoopback: true, Now: func() time.Time { return fixed }}, c.Latitude, c.Longitude, c.RadiusKm, false)
		if err != nil {
			t.Fatalf("%+v: %v", c, err)
		}
		prov := sub.Config["subset_provenance"].(map[string]any)
		if prov["sha256"] != sub.SHA256 || prov["downloaded_utc"] != "2026-11-14T12:00:00Z" || prov["source_etag"] != `"fixture-v1"` ||
			sub.Config["source_url"] != srv.product().URL || sub.Config["product_id"] != "test-synthetic" {
			t.Fatalf("provenance incomplete: %v", prov)
		}
		if got := prov["native_landing_elevation_m"].(float64); got-c.Landing > 1e-9 || c.Landing-got > 1e-9 {
			t.Fatalf("landing %v, Python %v", got, c.Landing)
		}
		// The probe must be isolated from the raster URL and never read the source.
		probe := srv.requests[0]
		if probe.URL.RawQuery != "lunar_terrain_range_probe=1" || probe.Header.Get("Range") != "bytes=0-15" {
			t.Fatalf("probe was %s Range=%q", probe.URL, probe.Header.Get("Range"))
		}
		for _, r := range srv.requests[1:] {
			if r.URL.RawQuery != "" || !strings.HasPrefix(r.Header.Get("Range"), "bytes=") {
				t.Fatalf("unbounded request issued: %s %q", r.URL, r.Header.Get("Range"))
			}
		}
		// Pixel-for-pixel identity with the source window, same georeferencing.
		f, err := geotiff.Open(bytes.NewReader(sub.TIFF), int64(len(sub.TIFF)))
		if err != nil {
			t.Fatal(err)
		}
		if f.Width != c.Shape[0] || f.Height != c.Shape[1] {
			t.Fatalf("subset %dx%d, Python %v", f.Width, f.Height, c.Shape)
		}
		gt, _ := f.Geotransform()
		if gt[1] != c.Transform[0] || gt[0] != c.Transform[2] || gt[5] != c.Transform[4] || gt[3] != c.Transform[5] {
			t.Fatalf("subset transform %v, Python %v", gt, c.Transform)
		}
		src, _ := terrain.OpenDEM(&terrain.Settings{DEMPath: roughDEM, Options: synthOptions()})
		want, _ := src.File.ReadWindow(c.Window[0], c.Window[1], c.Window[2], c.Window[3])
		got, _ := f.ReadWindow(0, 0, f.Width, f.Height)
		src.Close()
		for i := range want {
			if want[i] != got[i] {
				t.Fatalf("pixel %d changed: %v -> %v", i, want[i], got[i])
			}
		}
		for r, row := range c.First {
			for col, v := range row {
				if got[r*f.Width+col] != v {
					t.Fatalf("first pixels differ from the Python subset")
				}
			}
		}
		if f.Tags["LUNAR_SIM_SOURCE"] != "SYNTHETIC" || f.Tags["SOURCE_URL"] == "" || !f.HasScale || f.Scale != 0.5 || !f.HasNoData || f.NoData != -32768 {
			t.Fatalf("subset lost source metadata: %v", f.Tags)
		}
		// The subset + config drive the terrain engine exactly like the source did.
		path := t.TempDir() + "/SYNTHETIC_SUBSET.tif"
		os.WriteFile(path, sub.TIFF, 0o600)
		res, err := terrain.ExtractTerrain(&terrain.Settings{DEMPath: path, Options: sub.Config}, c.Latitude, c.Longitude, c.RadiusKm, "low")
		if err != nil {
			t.Fatal(err)
		}
		full, _ := terrain.ExtractTerrain(&terrain.Settings{DEMPath: roughDEM, Options: synthOptions()}, c.Latitude, c.Longitude, c.RadiusKm, "low")
		if res.LandingElevation != full.LandingElevation || !res.Synthetic || res.Statistics != full.Statistics {
			t.Fatalf("subset terrain differs from the source: %+v vs %+v", res.Statistics, full.Statistics)
		}
		if info := res.Source.(*terrain.SourceInfo); info.Provenance["subset_provenance"] == nil || info.Provenance["source_url"] == nil {
			t.Fatal("provenance did not reach the terrain response")
		}
	}
}

func TestDryRunPlansWithoutReadingPixels(t *testing.T) {
	srv := newRangeServer(t, roughDEM)
	sub, err := Acquire(context.Background(), Options{Product: srv.product(), AllowLoopback: true}, -89.5, 45.0, 2.0, true)
	if err != nil {
		t.Fatal(err)
	}
	if sub.TIFF != nil || sub.Plan.Pixels != sub.Plan.Window[2]*sub.Plan.Window[3] || sub.Plan.EncodedBytes == 0 || sub.Plan.Blocks == 0 || sub.Plan.SourceWidth != 512 {
		t.Fatalf("plan incomplete: %+v", sub.Plan)
	}
	fetched := 0
	for _, r := range srv.requests[1:] {
		var a, b int
		if n, _ := fmtSscanf(r.Header.Get("Range"), &a, &b); n == 2 {
			fetched += b - a + 1
		}
	}
	info, _ := os.Stat(roughDEM)
	if fetched == 0 || int64(fetched) > info.Size() {
		t.Fatalf("dry run fetched %d bytes", fetched)
	}
}

func TestNoRangeSupportRefusesFullDownload(t *testing.T) {
	srv := newRangeServer(t, roughDEM)
	srv.ignore = true
	_, err := Acquire(context.Background(), Options{Product: srv.product(), AllowLoopback: true}, -89.5, 45.0, 2.0, false)
	if err == nil || !strings.Contains(err.Error(), "full-raster fallback is disabled") {
		t.Fatalf("expected refusal, got %v", err)
	}
	if len(srv.requests) != 1 {
		t.Fatalf("%d requests after a failed probe; the source must not be read", len(srv.requests))
	}
}

func TestOnlyAllowlistedHostsAreContacted(t *testing.T) {
	for raw, want := range map[string]bool{
		LDEM80S20M.URL: true, "http://pgda.gsfc.nasa.gov/data/x.tif": false, "https://pgda.gsfc.nasa.gov.evil.example/x.tif": false,
		"https://evil.example/LDEM_80S_20MPP_ADJ.TIF": false, "https://user:pw@pgda.gsfc.nasa.gov/x.tif": false,
		"http://127.0.0.1:8000/x.tif": false, "file:///etc/passwd": false, "http://169.254.169.254/latest/meta-data": false, "": false,
	} {
		if AllowedURL(raw, false) != want {
			t.Fatalf("AllowedURL(%q) != %v", raw, want)
		}
	}
	srv := newRangeServer(t, roughDEM)
	// Loopback is refused unless a test explicitly opts in.
	if _, err := Acquire(context.Background(), Options{Product: srv.product()}, -89.5, 45.0, 2.0, false); err == nil || !strings.Contains(err.Error(), "allowlist") {
		t.Fatalf("loopback source accepted without opt-in: %v", err)
	}
	// A redirect away from the allowlist must not be followed.
	redirect := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		http.Redirect(w, r, "http://example.invalid/steal", http.StatusFound)
	}))
	defer redirect.Close()
	p := srv.product()
	p.URL = redirect.URL + "/x.tif"
	if _, err := Acquire(context.Background(), Options{Product: p, AllowLoopback: true}, -89.5, 45.0, 2.0, false); err == nil {
		t.Fatal("redirect outside the allowlist was followed")
	}
}

func TestReadBudgetIsEnforced(t *testing.T) {
	srv := newRangeServer(t, roughDEM)
	_, err := Acquire(context.Background(), Options{Product: srv.product(), AllowLoopback: true, MaxBytes: 300 << 10}, -89.5, 45.0, 2.0, false)
	if err == nil {
		t.Fatal("byte budget was not enforced")
	}
	if _, ok := err.(*terrain.Error); !ok {
		t.Fatalf("budget error must be user-facing, got %T %v", err, err)
	}
}

// A source object that is replaced while it is being read must never yield a
// subset stitched from two versions. Whatever the request at which the server
// starts answering from a different object (new ETag, or new size), the
// acquisition has to fail, and say why.
func TestSourceChangingMidDownloadIsRejected(t *testing.T) {
	data, err := os.ReadFile(roughDEM)
	if err != nil {
		t.Fatal(err)
	}
	type outcome struct {
		requests int
		err      error
	}
	run := func(mode string, flipAfter int) outcome {
		var mu sync.Mutex
		served := 0
		srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			mu.Lock()
			served++
			flipped := served > flipAfter
			mu.Unlock()
			body, tag := data, `"v1"`
			if flipped && mode == "etag" {
				tag = `"v2"`
			}
			if flipped && mode == "size" {
				body = append(append([]byte{}, data...), 0, 0, 0, 0)
			}
			w.Header().Set("ETag", tag)
			http.ServeContent(w, r, "dem.tif", time.Date(2026, 1, 2, 3, 4, 5, 0, time.UTC), bytes.NewReader(body))
		}))
		defer srv.Close()
		product := Product{ID: "test-synthetic", URL: srv.URL + "/data/LDEM_TEST.TIF", ProductPage: "https://example.invalid/product", Assumptions: synthOptions()}
		_, err := Acquire(context.Background(), Options{Product: product, AllowLoopback: true}, -89.5, 45.0, 2.0, false)
		mu.Lock()
		defer mu.Unlock()
		return outcome{served, err}
	}
	clean := run("etag", 1<<30)
	if clean.err != nil || clean.requests < 3 {
		t.Fatalf("an unchanged source must download in at least three requests: %d requests, %v", clean.requests, clean.err)
	}
	for _, mode := range []string{"etag", "size"} {
		for flipAfter := 1; flipAfter < clean.requests; flipAfter++ {
			got := run(mode, flipAfter)
			if got.err == nil {
				t.Fatalf("%s changed after request %d of %d and the subset was still accepted", mode, flipAfter, clean.requests)
			}
			if _, ok := got.err.(*terrain.Error); !ok || !strings.Contains(got.err.Error(), "changed") {
				t.Fatalf("%s changed after request %d: want a user-facing \"changed\" error, got %T %v", mode, flipAfter, got.err, got.err)
			}
			if strings.Contains(got.err.Error(), "127.0.0.1") {
				t.Fatalf("error names the source address: %v", got.err)
			}
		}
		if got := run(mode, clean.requests); got.err != nil {
			t.Fatalf("%s changing only after the download finished must not fail it: %v", mode, got.err)
		}
	}
}

func TestInvalidRequestsFailBeforeAnyNetworkUse(t *testing.T) {
	srv := newRangeServer(t, roughDEM)
	for _, c := range [][3]any{{-91.0, 45.0, 2.0}, {-89.5, 400.0, 2.0}, {-89.5, 45.0, 50.0}, {"x", 45.0, 2.0}, {true, 45.0, 2.0}} {
		if _, err := Acquire(context.Background(), Options{Product: srv.product(), AllowLoopback: true}, c[0], c[1], c[2], false); err == nil {
			t.Fatalf("%v accepted", c)
		}
	}
	if len(srv.requests) != 0 {
		t.Fatal("invalid input reached the network")
	}
}

// TestLiveLOLA is opt-in: CHANDRA_LIVE_TESTS=1 go test ./backend/lola -run Live
func TestLiveLOLA(t *testing.T) {
	if os.Getenv("CHANDRA_LIVE_TESTS") != "1" {
		t.Skip("live NASA PGDA range-read test; set CHANDRA_LIVE_TESTS=1 to run")
	}
	ctx, cancel := context.WithTimeout(context.Background(), 120*time.Second)
	defer cancel()
	sub, err := Acquire(ctx, Options{Product: LDEM80S20M}, -89.5, 45.0, 1.0, false)
	if err != nil {
		t.Fatal(err)
	}
	t.Logf("live subset: window %v, %d bytes, sha256 %s", sub.Plan.Window, len(sub.TIFF), sub.SHA256)
}

// TestLiveLOLACompanion inspects a small number of genuine NASA COG samples.
// It checks registration, not whether RMS error is a guaranteed bound.
func TestLiveLOLACompanion(t *testing.T) {
	if os.Getenv("CHANDRA_LIVE_TESTS") != "1" {
		t.Skip("live NASA companion check; set CHANDRA_LIVE_TESTS=1")
	}
	ctx, cancel := context.WithTimeout(context.Background(), 150*time.Second)
	defer cancel()
	mainProduct := LDEM80S20M
	mainProduct.ErrURL = ""
	dem, _, err := OpenRemote(ctx, Options{Product: mainProduct})
	if err != nil {
		t.Fatalf("DEM open: %v", err)
	}
	defer dem.Close()
	errProduct := mainProduct
	errProduct.ID = "lola-live-err-diagnostic"
	errProduct.URL = LDEM80S20M.ErrURL
	companion, _, err := OpenRemote(ctx, Options{Product: errProduct})
	if err != nil {
		t.Fatalf("ERR open: %v", err)
	}
	defer companion.Close()
	t.Logf("DEM dimensions=%dx%d transform=%v no_data=%t:%v scale=%v offset=%v", dem.File.Width, dem.File.Height, dem.GT, dem.File.HasNoData, dem.File.NoData, dem.File.Scale, dem.File.Offset)
	t.Logf("ERR dimensions=%dx%d transform=%v no_data=%t:%v scale=%v offset=%v", companion.File.Width, companion.File.Height, companion.GT, companion.File.HasNoData, companion.File.NoData, companion.File.Scale, companion.File.Offset)
	if dem.File.Width != companion.File.Width || dem.File.Height != companion.File.Height {
		t.Fatal("companion dimensions differ")
	}
	for i := range dem.GT {
		if math.Abs(dem.GT[i]-companion.GT[i]) > 1e-9 {
			t.Fatalf("companion transform differs: component %d", i)
		}
	}
	plan, err := PlanSubset(dem, -89.5, 45, 1)
	if err != nil {
		t.Fatal(err)
	}
	left, top, width, height := plan.Window[0], plan.Window[1], plan.Window[2], plan.Window[3]
	valid := 0
	for _, frac := range [][2]int{{1, 1}, {1, 2}, {2, 1}, {2, 2}} {
		x, y := left+width*frac[0]/3, top+height*frac[1]/3
		z, zok, err := dem.File.Pixel(x, y)
		if err != nil {
			t.Fatalf("DEM pixel: %v", err)
		}
		e, eok, err := companion.File.Pixel(x, y)
		if err != nil {
			t.Fatalf("ERR pixel: %v", err)
		}
		if zok && eok {
			z, e = dem.ToElevationM(z), companion.ToElevationM(e)
			if math.IsNaN(z) || math.IsInf(z, 0) || math.IsNaN(e) || math.IsInf(e, 0) || e < 0 {
				t.Fatal("non-finite or negative ERR sample")
			}
			valid++
			t.Logf("pixel (%d,%d): DEM_m=%g ERR_m=%g (RMS estimate, not hard bound)", x, y, z, e)
		} else {
			t.Logf("pixel (%d,%d): unavailable DEM=%t ERR=%t", x, y, zok, eok)
		}
	}
	if valid == 0 {
		t.Fatal("no valid paired samples")
	}
	t.Log("Matching grids and sampled values do not certify uncertainty or continuous terrain coverage.")
}

func fmtSscanf(s string, a, b *int) (int, error) {
	var x, y int
	n := 0
	rest := strings.TrimPrefix(s, "bytes=")
	parts := strings.SplitN(rest, "-", 2)
	if len(parts) == 2 {
		for _, ch := range parts[0] {
			x = x*10 + int(ch-'0')
		}
		for _, ch := range parts[1] {
			y = y*10 + int(ch-'0')
		}
		*a, *b, n = x, y, 2
	}
	return n, nil
}

// Transport failures must not echo the request URL or host/resolver details.
func TestTransportErrorsAreNotLeaked(t *testing.T) {
	product := Product{ID: "test-synthetic", URL: "http://127.0.0.1:1/data/LDEM_TEST.TIF", ProductPage: "https://example.invalid/product", Assumptions: synthOptions()}
	_, err := Acquire(context.Background(), Options{Product: product, AllowLoopback: true}, -89.5, 45.0, 2.0, true)
	if err == nil {
		t.Fatal("expected an error for an unreachable source")
	}
	msg := err.Error()
	for _, leak := range []string{"127.0.0.1", "http://", "dial", "LDEM_TEST", "connect:"} {
		if strings.Contains(msg, leak) {
			t.Fatalf("error leaks %q: %s", leak, msg)
		}
	}
	if msg != "NASA DEM server is unreachable (network error). Nothing was downloaded." {
		t.Fatalf("unexpected message: %s", msg)
	}
}

// syntheticLolaGeoTiff builds a small south-polar stereographic GeoTIFF whose
// CRS and geotransform match the given reference radius and pixel scale. The
// raster is never read for pixels; only its georeferencing metadata matters.
func syntheticLolaGeoTiff(t *testing.T, radiusM, scaleM float64) []byte {
	t.Helper()
	crs := lunarcrs.Sphere(lunarcrs.PolarStereographic, radiusM, -90, 0, -90)
	data := make([]float64, 32*32)
	for i := range data {
		data[i] = -387.0
	}
	var buf bytes.Buffer
	if err := geotiff.Write(&buf, geotiff.WriteOptions{
		Width: 32, Height: 32, BitsPerSample: 32, SampleFormat: geotiff.SampleFloat,
		Data:         data,
		Geotransform: [6]float64{-304000, scaleM, 0, 304000, 0, -scaleM},
		GeoKeys:      crs.GeoKeys(),
	}); err != nil {
		t.Fatal(err)
	}
	return buf.Bytes()
}

func inspectSynthetic(t *testing.T, radiusM, scaleM float64) *terrain.DEM {
	t.Helper()
	f, err := geotiff.Open(bytes.NewReader(syntheticLolaGeoTiff(t, radiusM, scaleM)), -1)
	if err != nil {
		t.Fatal(err)
	}
	d, err := terrain.Inspect(f, map[string]any{
		"vertical_unit": "m", "value_kind": "elevation",
		"elevation_reference":          "LOLA surface height relative to the 1737.4 km reference sphere",
		"elevation_reference_radius_m": radiusM,
		"lunar_reference_frame":        "MOON_ME (JPL DE421)",
	}, "synthetic.tif")
	if err != nil {
		t.Fatal(err)
	}
	return d
}

func lolaAssumptions() map[string]any {
	return map[string]any{
		"vertical_unit": "m", "value_kind": "elevation",
		"elevation_reference":          "LOLA surface height relative to the 1737.4 km reference sphere",
		"elevation_reference_radius_m": 1_737_400.0,
		"lunar_reference_frame":        "MOON_ME (JPL DE421)",
	}
}

func checkByField(t *testing.T, checks []AssumptionCheck) map[string]AssumptionCheck {
	t.Helper()
	out := map[string]AssumptionCheck{}
	for _, c := range checks {
		out[c.Field] = c
	}
	return out
}

func TestValidateAssumptionsConfirmsMatchingMetadata(t *testing.T) {
	d := inspectSynthetic(t, 1_737_400.0, 20)
	defer d.Close()
	p := Product{NominalResolutionM: 20, Assumptions: lolaAssumptions()}
	checks := ValidateAssumptions(p, d)
	byField := checkByField(t, checks)

	// Config-supplied fields are not raster-verifiable; they stay assumptions.
	for _, field := range []string{"vertical_unit", "value_kind", "elevation_reference", "lunar_reference_frame"} {
		c, ok := byField[field]
		if !ok {
			t.Fatalf("missing assumption check for %s", field)
		}
		if c.Confirmed {
			t.Fatalf("%s should not be confirmed from the raster alone: %+v", field, c)
		}
	}

	// Raster-verifiable checks confirm when the metadata matches.
	if c, ok := byField["elevation_reference_radius_m"]; !ok || !c.Confirmed {
		t.Fatalf("reference radius should confirm, got %+v", byField["elevation_reference_radius_m"])
	}
	if c, ok := byField["nominal_resolution_m"]; !ok || !c.Confirmed {
		t.Fatalf("nominal resolution should confirm, got %+v", byField["nominal_resolution_m"])
	}
	if c, ok := byField["crs_lunar_projected"]; !ok || !c.Confirmed {
		t.Fatalf("lunar projected CRS should confirm, got %+v", byField["crs_lunar_projected"])
	}
}

func TestValidateAssumptionsFlagsMismatch(t *testing.T) {
	// Wrong reference radius: assumed 1 737 400 m, raster declares 1 737 000 m.
	d := inspectSynthetic(t, 1_737_000.0, 20)
	defer d.Close()
	p := Product{NominalResolutionM: 20, Assumptions: lolaAssumptions()}
	byField := checkByField(t, ValidateAssumptions(p, d))
	if c := byField["elevation_reference_radius_m"]; c.Confirmed {
		t.Fatalf("reference radius mismatch should not confirm, got %+v", c)
	}

	// Wrong nominal resolution: assumed 20 m, raster has 40 m pixels.
	d = inspectSynthetic(t, 1_737_400.0, 40)
	defer d.Close()
	p = Product{NominalResolutionM: 20, Assumptions: lolaAssumptions()}
	byField = checkByField(t, ValidateAssumptions(p, d))
	if c := byField["nominal_resolution_m"]; c.Confirmed {
		t.Fatalf("nominal resolution mismatch should not confirm, got %+v", c)
	}
}

// Vertical-uncertainty companion (LDEM_*_ERR) ingestion tests.

func TestErrURLFromDerivesCompanionURL(t *testing.T) {
	cases := []struct {
		in, want string
	}{
		{"https://pgda.gsfc.nasa.gov/data/LOLA_20mpp/LDEM_80S_20MPP_ADJ.TIF",
			"https://pgda.gsfc.nasa.gov/data/LOLA_20mpp/LDEM_80S_20MPP_ADJ_ERR.TIF"},
		{"https://pgda.gsfc.nasa.gov/data/LOLA_20mpp/LDEM_80N_20MPP_ADJ.TIF",
			"https://pgda.gsfc.nasa.gov/data/LOLA_20mpp/LDEM_80N_20MPP_ADJ_ERR.TIF"},
		{"https://pgda.gsfc.nasa.gov/data/LOLA_20mpp/LDEM_80S_20MPP.TIF", ""},
		{"https://example.invalid/data/foo.tif", ""},
		{"", ""},
	}
	for _, c := range cases {
		if got := errURLFrom(c.in); got != c.want {
			t.Fatalf("errURLFrom(%q) = %q, want %q", c.in, got, c.want)
		}
	}
}

// errRangeServer serves a GeoTIFF file like a COG host (206 + Content-Range).
type errRangeServer struct {
	*rangeServer
}

func newErrRangeServer(t *testing.T, path string) *errRangeServer {
	return &errRangeServer{newRangeServer(t, path)}
}

// writeErrGeoTiff builds a small polar-stereographic GeoTIFF whose CRS and
// geotransform match the given radius/scale, with band Scale/Offset so raw
// samples convert to metres of height error.
func writeErrGeoTiff(t *testing.T, radiusM, scaleM float64, data []float64, scale, offset float64) []byte {
	t.Helper()
	crs := lunarcrs.Sphere(lunarcrs.PolarStereographic, radiusM, -90, 0, -90)
	var buf bytes.Buffer
	if err := geotiff.Write(&buf, geotiff.WriteOptions{
		Width:         32,
		Height:        32,
		BitsPerSample: 32,
		SampleFormat:  geotiff.SampleFloat,
		Data:          data,
		Geotransform:  [6]float64{-304000, scaleM, 0, 304000, 0, -scaleM},
		GeoKeys:       crs.GeoKeys(),
		Scale:         &scale,
		Offset:        &offset,
	}); err != nil {
		t.Fatal(err)
	}
	return buf.Bytes()
}

// demForErrValidation returns an opened DEM whose frame/radius match the
// companion grid, for legacy-check regression fixtures.
func demForErrValidation(t *testing.T, radiusM float64) *terrain.DEM {
	t.Helper()
	d := inspectSynthetic(t, radiusM, 20)
	return d
}

func TestValidateErrCompanionDoesNotCertifyUnverifiedSemantics(t *testing.T) {
	// Companion grid: constant raw samples -> scaled error values.
	data := make([]float64, 32*32)
	for i := range data {
		data[i] = 3.0 // raw -> 3*1 + 0 = 3 m error
	}
	errBytes := writeErrGeoTiff(t, 1_737_400.0, 20, data, 1.0, 0.0)
	srv := newErrRangeServer(t, writeTempFile(t, "ERR.tif", errBytes))

	d := demForErrValidation(t, 1_737_400.0)
	defer d.Close()
	o := Options{Product: Product{ErrURL: srv.URL + "/ERR.tif"}, AllowLoopback: true}

	certified, note := validateErrCompanion(context.Background(), o, d, srv.URL+"/ERR.tif")
	if certified {
		t.Fatalf("unverified companion must not be certified: %q", note)
	}
	if !strings.Contains(note, "certified") {
		t.Fatalf("note should mention certification: %q", note)
	}
}

func TestValidateErrCompanionRejectsNoCRS(t *testing.T) {
	// A companion grid with no CRS at all cannot pass Inspect, so validation
	// must refuse certification rather than treat a missing CRS as a match.
	data := make([]float64, 32*32)
	for i := range data {
		data[i] = 3.0
	}
	var buf bytes.Buffer
	if err := geotiff.Write(&buf, geotiff.WriteOptions{
		Width:         32,
		Height:        32,
		BitsPerSample: 32,
		SampleFormat:  geotiff.SampleFloat,
		Data:          data,
		Geotransform:  [6]float64{-304000, 20, 0, 304000, 0, -20},
		GeoKeys:       map[int]geotiff.GeoKey{},
		Scale:         ptr(1.0),
		Offset:        ptr(0.0),
	}); err != nil {
		t.Fatal(err)
	}
	srv := newErrRangeServer(t, writeTempFile(t, "ERR.tif", buf.Bytes()))

	d := demForErrValidation(t, 1_737_400.0)
	defer d.Close()
	o := Options{Product: Product{ErrURL: srv.URL + "/ERR.tif"}, AllowLoopback: true}

	certified, _ := validateErrCompanion(context.Background(), o, d, srv.URL+"/ERR.tif")
	if certified {
		t.Fatal("expected companion with no CRS to reject certification")
	}
}

// ptr returns a pointer to v, for optional Scale/Offset fields.
func ptr(v float64) *float64 { return &v }

func TestValidateErrCompanionRejectsNonAllowlistedHost(t *testing.T) {
	data := make([]float64, 32*32)
	errBytes := writeErrGeoTiff(t, 1_737_400.0, 20, data, 1.0, 0.0)
	writeTempFile(t, "ERR.tif", errBytes)

	d := demForErrValidation(t, 1_737_400.0)
	defer d.Close()
	o := Options{Product: Product{}, AllowLoopback: false}

	certified, _ := validateErrCompanion(context.Background(), o, d, "https://evil.example/ERR.tif")
	if certified {
		t.Fatal("expected non-allowlisted host to reject certification")
	}
}

func TestReadErrWindowReturnsMaxScaledError(t *testing.T) {
	// raw 0..9 -> scaled 0..9 m (scale 1, offset 0); max is 9.
	data := make([]float64, 32*32)
	for i := range data {
		data[i] = float64(i % 10)
	}
	errBytes := writeErrGeoTiff(t, 1_737_400.0, 20, data, 1.0, 0.0)
	srv := newErrRangeServer(t, writeTempFile(t, "ERR.tif", errBytes))

	// Window covering rows/cols 0..3 includes raw 0..9 -> max 9 m.
	plan := &Plan{Window: [4]int{0, 0, 4, 4}}
	maxErr, err := readErrWindow(demForErrValidation(t, 1_737_400.0), plan, srv.URL+"/ERR.tif")
	if err != nil {
		t.Fatalf("readErrWindow: %v", err)
	}
	if maxErr != 9.0 {
		t.Fatalf("expected max error 9 m, got %v", maxErr)
	}
}

// Fixtures prove invalid companion samples cannot become a zero-error summary.
func TestReadErrWindowRejectsMissingAndNegativeValues(t *testing.T) {
	for _, value := range []float64{-9999, -2, math.NaN()} {
		t.Run(fmt.Sprint(value), func(t *testing.T) {
			data := make([]float64, 32*32)
			data[0] = value
			crs := lunarcrs.Sphere(lunarcrs.PolarStereographic, 1_737_400, -90, 0, -90)
			var buf bytes.Buffer
			if err := geotiff.Write(&buf, geotiff.WriteOptions{
				Width: 32, Height: 32, BitsPerSample: 32, SampleFormat: geotiff.SampleFloat,
				Data: data, Geotransform: [6]float64{-304000, 20, 0, 304000, 0, -20},
				GeoKeys: crs.GeoKeys(), HasNoData: true, NoData: -9999,
			}); err != nil {
				t.Fatal(err)
			}
			srv := newErrRangeServer(t, writeTempFile(t, "ERR.tif", buf.Bytes()))
			if _, err := readErrWindow(demForErrValidation(t, 1_737_400), &Plan{Window: [4]int{0, 0, 4, 4}}, srv.URL+"/ERR.tif"); err == nil {
				t.Fatal("invalid companion sample accepted")
			}
		})
	}
}

// writeTempFile writes data to a temp file and returns its path.
func writeTempFile(t *testing.T, name string, data []byte) string {
	t.Helper()
	path := t.TempDir() + "/" + name
	if err := os.WriteFile(path, data, 0o600); err != nil {
		t.Fatal(err)
	}
	return path
}

func TestExtractDoesNotPropagateUnverifiedUncertainty(t *testing.T) {
	// An apparently matching fixture must not produce a certified uncertainty.
	// roughDEM is a properly georeferenced south-polar raster where (-89.5, 45)
	// is a valid landing point (used by the golden downloader tests).
	mainSrv := newRangeServer(t, roughDEM)

	// ERR grid: 512x512 (covers any roughDEM subset window), constant raw 2.5
	// with scale 1 / offset 0 -> 2.5 m max error, projected lunar CRS.
	errData := make([]float64, 512*512)
	for i := range errData {
		errData[i] = 2.5
	}
	crs := lunarcrs.Sphere(lunarcrs.PolarStereographic, 1_737_400.0, -90, 0, -90)
	var errBuf bytes.Buffer
	if err := geotiff.Write(&errBuf, geotiff.WriteOptions{
		Width:         512,
		Height:        512,
		BitsPerSample: 32,
		SampleFormat:  geotiff.SampleFloat,
		Data:          errData,
		Geotransform:  [6]float64{-304000, 20, 0, 304000, 0, -20},
		GeoKeys:       crs.GeoKeys(),
		Scale:         ptr(1.0),
		Offset:        ptr(0.0),
	}); err != nil {
		t.Fatal(err)
	}
	errSrv := newErrRangeServer(t, writeTempFile(t, "ERR.tif", errBuf.Bytes()))

	// OpenRemote the main DEM with a product whose ErrURL points at the ERR server.
	d, _, err := OpenRemote(context.Background(), Options{
		Product: Product{
			ID:          "test-err",
			URL:         mainSrv.URL + "/data/LDEM_TEST.TIF",
			ErrURL:      errSrv.URL + "/ERR.tif",
			Assumptions: lolaAssumptions(),
		},
		AllowLoopback: true,
	})
	if err != nil {
		t.Fatalf("OpenRemote: %v", err)
	}
	defer d.Close()

	if d.Info.Provenance["err_certified"] != false {
		t.Fatalf("companion unexpectedly certified during OpenRemote: %v", d.Info.Provenance)
	}

	plan, err := PlanSubset(d, -89.5, 45.0, 2.0)
	if err != nil {
		t.Fatalf("PlanSubset: %v", err)
	}
	fixed := time.Date(2026, 11, 14, 12, 0, 0, 0, time.UTC)
	sub, err := Extract(d, plan, Product{
		ID:          "test-err",
		URL:         mainSrv.URL + "/data/LDEM_TEST.TIF",
		ErrURL:      errSrv.URL + "/ERR.tif",
		Assumptions: lolaAssumptions(),
	}, fixed, map[string]any{})
	if err != nil {
		t.Fatalf("Extract: %v", err)
	}
	// Even forged legacy metadata or caller-supplied transfer data cannot turn
	// this unvalidated companion into a certified bound.
	d.Info.Provenance["err_certified"] = true
	assumptions := lolaAssumptions()
	assumptions["vertical_uncertainty_m"] = 3.0
	assumptions["vertical_uncertainty_certified"] = true
	sub, err = Extract(d, plan, Product{ID: "test-err", URL: mainSrv.URL + "/data/LDEM_TEST.TIF", ErrURL: errSrv.URL + "/ERR.tif", Assumptions: assumptions}, fixed, map[string]any{"err_certified": true, "vertical_uncertainty_m": 5.0, "vertical_uncertainty_certified": true})
	if err != nil {
		t.Fatal(err)
	}
	prov := sub.Config["subset_provenance"].(map[string]any)
	if prov["err_certified"] != false {
		t.Fatalf("legacy certification accepted: %v", prov)
	}
	if _, ok := sub.Config["vertical_uncertainty_m"]; ok {
		t.Fatalf("unverified bound in config: %v", sub.Config)
	}
	if _, ok := prov["vertical_uncertainty_certified"]; ok {
		t.Fatalf("unverified certification in provenance: %v", prov)
	}
	if _, ok := prov["vertical_uncertainty_m"]; ok {
		t.Fatalf("unverified uncertainty propagated: %v", prov)
	}
	if _, ok := sub.Config["vertical_uncertainty_certified"]; ok {
		t.Fatalf("unverified uncertainty certified in config: %v", sub.Config)
	}
}

func TestLegacyUncertaintyCertificationIsNotTrusted(t *testing.T) {
	f, err := geotiff.Open(bytes.NewReader(syntheticLolaGeoTiff(t, 1_737_400, 20)), -1)
	if err != nil {
		t.Fatal(err)
	}
	opts := lolaAssumptions()
	opts["vertical_uncertainty_m"] = 2.5
	opts["vertical_uncertainty_certified"] = true
	d, err := terrain.Inspect(f, opts, "legacy.tif")
	if err != nil {
		t.Fatal(err)
	}
	defer d.Close()
	if d.Info.VerticalUncertaintyCertified {
		t.Fatal("legacy certification was accepted")
	}
	if d.Info.VerticalUncertaintyM != 2.5 {
		t.Fatal("legacy reported value was not preserved")
	}
}
