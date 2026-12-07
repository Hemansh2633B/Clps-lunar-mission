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
			if !demOK || !rmsOK || dem.Width != rms.Width || dem.Height != rms.Height || demGT != rmsGT || !reflect.DeepEqual(dem.GeoKeys, rms.GeoKeys) {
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
			t.Logf("%s %dx%d gt=%v valid_pairs=%d/81 surface_sha256=%s rms_sha256=%s (RMS is not a hard bound)", site, dem.Width, dem.Height, demGT, valid, demHash, rmsHash)
		})
	}
}
