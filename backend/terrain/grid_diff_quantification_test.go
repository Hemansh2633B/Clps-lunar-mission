package terrain

import (
	"math"
	"strings"
	"testing"
)

// quantGolden mirrors the subset of extractGolden we need: the v1.11 (Python
// default GDAL) grid and the v1.12 (GDAL-exact / native Go) grid.
type quantGolden struct {
	Request map[string]any `json:"request"`
	Terrain goldenTerrain  `json:"terrain"`
	Const   []*float64     `json:"gdal_exact_constscale_elevations_m"`
}

func loadQuantGolden(t *testing.T, name string) quantGolden {
	var g quantGolden
	loadGolden(t, "extract_"+name+".json.gz", &g)
	return g
}

// terrainWithElevations builds a Terrain copy of base carrying the given
// elevation slice, so we can ray-march the horizon on each grid variant.
func terrainWithElevations(base *Terrain, elevs []*float64) *Terrain {
	n := base.Grid.Size
	out := make([]*float64, n*n)
	for i := range elevs {
		out[i] = elevs[i]
	}
	return &Terrain{
		Mode:             base.Mode,
		Synthetic:        base.Synthetic,
		Latitude:         base.Latitude,
		Longitude:        base.Longitude,
		RadiusKm:         base.RadiusKm,
		Grid:             GridJSON{Size: base.Grid.Size, SpacingM: base.Grid.SpacingM, Order: base.Grid.Order, Elevations: out},
		LandingElevation: base.LandingElevation,
		Statistics:       base.Statistics,
		lunarRadiusM:     base.lunarRadiusM,
		datumRadiusM:     base.datumRadiusM,
	}
}

// horizonStats compares horizon elevations between two grids azimuth-by-azimuth.
func horizonStats(h1, h2 *Horizon) (maxDeg, rmsDeg float64, n int) {
	sum := 0.0
	for i := range h1.ElevationsDeg {
		d := math.Abs(h1.ElevationsDeg[i] - h2.ElevationsDeg[i])
		if d > maxDeg {
			maxDeg = d
		}
		sum += d * d
		n++
	}
	if n > 0 {
		rmsDeg = math.Sqrt(sum / float64(n))
	}
	return
}

// classOf classifies an extraction case as rough or smooth synthetic terrain.
func classOf(name string) string {
	switch {
	case strings.HasPrefix(name, "rough_"):
		return "rough"
	case strings.HasPrefix(name, "plane_"), strings.HasPrefix(name, "geo360_"):
		return "smooth"
	default:
		return "other"
	}
}

func TestV111V112GridDifferenceQuantification(t *testing.T) {
	// Synthetic extraction cases (always present, no real fixture needed).
	cases := []struct {
		name  string
		class string
	}{
		{"rough_r2_low", "rough"},
		{"rough_r4_low", "rough"},
		{"rough_r1_low_upsample", "rough"},
		{"rough_r0.5_low_upsample", "rough"},
		{"rough_gap_r2_low", "rough"},
		{"plane_center_low", "smooth"},
		{"plane_offset_low", "smooth"},
		{"geo360_seam_east_low", "smooth"},
		{"geo360_seam_west_low", "smooth"},
		{"geo360_mid_low", "smooth"},
	}

	type result struct {
		name, class                  string
		maxM, rmsM                   float64
		maxHorizonDeg, rmsHorizonDeg float64
		n, mask                      int
	}
	var results []result

	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			g := loadQuantGolden(t, c.name)
			base := g.Terrain.terrain()

			// v1.11 grid = Python default GDAL (Terrain.Grid.Elevations)
			// v1.12 grid = GDAL exact transformer (Const / gdal_exact_constscale)
			v111 := base.Grid.Elevations
			v112 := g.Const
			if len(v111) != len(v112) {
				t.Fatalf("grid length mismatch: v1.11=%d v1.12=%d", len(v111), len(v112))
			}

			d := gridDiff(v111, v112, nil)

			// Horizon on each grid variant (az_step=2, eye=2, matching the golden horizon_az2_eye2 inputs).
			hV111, err := HorizonFromGrid(terrainWithElevations(base, v111), 2.0, 2.0)
			if err != nil || hV111 == nil {
				t.Fatalf("v1.11 horizon: %v", err)
			}
			hV112, err := HorizonFromGrid(terrainWithElevations(base, v112), 2.0, 2.0)
			if err != nil || hV112 == nil {
				t.Fatalf("v1.12 horizon: %v", err)
			}
			maxH, rmsH, nH := horizonStats(hV111, hV112)

			results = append(results, result{
				name: c.name, class: c.class,
				maxM: d.max, rmsM: d.rms, n: d.n, mask: d.mask,
				maxHorizonDeg: maxH, rmsHorizonDeg: rmsH,
			})

			t.Logf("%s (%s): grid max=%.4f m rms=%.4f m cells=%d maskMismatch=%d | horizon max=%.5f deg rms=%.5f deg bins=%d",
				c.name, c.class, d.max, d.rms, d.n, d.mask, maxH, rmsH, nH)
		})
	}

	// Aggregate by class.
	for _, cls := range []string{"rough", "smooth"} {
		var maxM, rmsM, maxH, rmsH float64
		count := 0
		for _, r := range results {
			if r.class != cls {
				continue
			}
			count++
			if r.maxM > maxM {
				maxM = r.maxM
			}
			rmsM += r.rmsM
			if r.maxHorizonDeg > maxH {
				maxH = r.maxHorizonDeg
			}
			rmsH += r.rmsHorizonDeg
		}
		if count == 0 {
			continue
		}
		t.Logf("CLASS %s: n=%d grid max=%.4f m meanRMS=%.4f m | horizon max=%.5f deg meanRMS=%.5f deg",
			cls, count, maxM, rmsM/float64(count), maxH, rmsH/float64(count))
	}

	// Summary line for the record.
	t.Logf("V1.11<->V1.12 grid difference quantification complete: %d cases", len(results))
}
