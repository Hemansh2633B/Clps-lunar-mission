package terrain

import (
	"crypto/sha256"
	"fmt"
	"io"
	"math"
	"os"
	"path/filepath"
	"reflect"
	"strings"
	"testing"

	"chandra/backend/geotiff"
)

// GeoTIFF citation keys are descriptive text and may differ between otherwise
// equivalent rasters. Compare every numeric key exactly and report citation
// differences separately; this cannot establish that the stated datum is correct.
func comparableNumericGeoKeys(a, b map[int]geotiff.GeoKey) (bool, bool) {
	textDiff := false
	for k, left := range a {
		right, ok := b[k]
		if !ok || left.Kind != right.Kind {
			return false, textDiff
		}
		if left.Kind == 'a' {
			textDiff = textDiff || left.ASCII != right.ASCII
			continue
		}
		if !reflect.DeepEqual(left, right) {
			return false, textDiff
		}
	}
	return len(a) == len(b), textDiff
}

func TestComparableNumericGeoKeys(t *testing.T) {
	a := map[int]geotiff.GeoKey{1025: {ID: 1025, Kind: 's', Short: 1}, 1026: {ID: 1026, Kind: 'a', ASCII: "unknown"}}
	b := map[int]geotiff.GeoKey{1025: {ID: 1025, Kind: 's', Short: 1}, 1026: {ID: 1026, Kind: 'a', ASCII: "unnamed"}}
	if equal, textDiff := comparableNumericGeoKeys(a, b); !equal || !textDiff {
		t.Fatal("descriptive difference misclassified")
	}
	b[1025] = geotiff.GeoKey{ID: 1025, Kind: 's', Short: 2}
	if equal, _ := comparableNumericGeoKeys(a, b); equal {
		t.Fatal("pixel registration mismatch accepted")
	}
	delete(b, 1025)
	if equal, _ := comparableNumericGeoKeys(a, b); equal {
		t.Fatal("missing key accepted")
	}
}

// Opt-in repository-data audit. Registration and finite samples are not a
// validated statistical error model or evidence that an RMS value is a bound.
func TestRepositoryLOLAPairedRMS(t *testing.T) {
	root := os.Getenv("CHANDRA_REPOSITORY_LOLA")
	if root == "" {
		t.Skip("set CHANDRA_REPOSITORY_LOLA to audit real repository files")
	}
	sites := strings.Split(os.Getenv("CHANDRA_REPOSITORY_LOLA_SITES"), ",")
	if len(sites) == 1 && sites[0] == "" {
		t.Fatal("CHANDRA_REPOSITORY_LOLA_SITES is required")
	}
	for _, site := range sites {
		t.Run(site, func(t *testing.T) {
			if site != "Site01" && site != "Site04" && site != "Site07" && site != "Site11" && site != "Site20" && site != "Site23" {
				t.Fatal("unsupported site")
			}
			open := func(layer string) (*os.File, *geotiff.File, string) {
				path := filepath.Join(root, site, site+"_final_adj_5mpp_"+layer+".tif")
				f, err := os.Open(path)
				if err != nil {
					t.Fatal(err)
				}
				t.Cleanup(func() { _ = f.Close() })
				stat, err := f.Stat()
				if err != nil {
					t.Fatal(err)
				}
				h := sha256.New()
				if _, err = io.Copy(h, f); err != nil {
					t.Fatal(err)
				}
				tif, err := geotiff.Open(f, stat.Size())
				if err != nil {
					t.Fatalf("%s: %v (LFS pointer is not a raster)", layer, err)
				}
				return f, tif, fmt.Sprintf("%x", h.Sum(nil))
			}
			_, dem, demHash := open("surf")
			_, rms, rmsHash := open("toterr")
			demGT, demOK := dem.Geotransform()
			rmsGT, rmsOK := rms.Geotransform()
			sameNumericKeys, textDiff := comparableNumericGeoKeys(dem.GeoKeys, rms.GeoKeys)
			if !demOK || !rmsOK || dem.Width != rms.Width || dem.Height != rms.Height || demGT != rmsGT || !sameNumericKeys {
				t.Fatalf("surface and RMS georeferencing do not match: %v %v / %v %v", demGT, rmsGT, dem.GeoKeys, rms.GeoKeys)
			}
			if dem.Scale != rms.Scale || dem.Offset != rms.Offset || dem.SamplesPerPixel != 1 || rms.SamplesPerPixel != 1 {
				t.Fatal("inconsistent scale or band count")
			}
			valid := 0
			for y := 1; y < 10; y++ {
				for x := 1; x < 10; x++ {
					col, row := dem.Width*x/10, dem.Height*y/10
					z, _, err := dem.Pixel(col, row)
					if err != nil {
						t.Fatal(err)
					}
					e, _, err := rms.Pixel(col, row)
					if err != nil {
						t.Fatal(err)
					}
					if dem.IsNoData(z) || rms.IsNoData(e) || math.IsNaN(z) || math.IsNaN(e) {
						continue
					}
					if math.IsInf(z, 0) || math.IsInf(e, 0) || e*rms.Scale+rms.Offset < 0 {
						t.Fatalf("invalid pair at %d,%d: %v %v", col, row, z, e)
					}
					valid++
				}
			}
			if valid == 0 {
				t.Fatal("no valid paired samples")
			}
			t.Logf("%s %dx%d gt=%v valid_pairs=%d/81 descriptive_geokeys_differ=%t surface_sha256=%s rms_sha256=%s (RMS is not a hard bound)", site, dem.Width, dem.Height, demGT, valid, textDiff, demHash, rmsHash)
		})
	}
}
